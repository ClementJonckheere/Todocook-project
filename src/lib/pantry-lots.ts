import type { PoolClient } from "pg";
import { getPool } from "./db";
import { stockUsability, type DateType } from "./expiry";

/**
 * Lots du garde-manger (migration 015) : chaque achat garde sa quantité, sa date et son type.
 * La ligne pantry_items (quantité totale, date et type du lot qui expire le premier) est tenue à
 * jour par trigger : on ne modifie JAMAIS sa quantité directement, seulement ses lots.
 * Toutes les fonctions s'exécutent dans la transaction de l'appelant ; les quantités sont dans
 * l'unité de la ligne pantry_items.
 */

export interface PantryLot {
  id: number;
  quantity: number;
  expires_at: string | null;
  date_type: DateType;
}

/** Part d'un lot retirée du stock, mémorisée pour pouvoir la remettre avec sa date. */
export interface LotPart {
  amount: number;
  expires_at: string | null;
  date_type: DateType;
}

const round = (value: number) => Math.round(value * 1000) / 1000;
const EPSILON = 0.0005;

/** Lots d'un article, verrouillés, le plus proche de l'expiration d'abord (sans date : à la fin). */
export async function lockLots(client: PoolClient, itemId: number): Promise<PantryLot[]> {
  const { rows } = await client.query<PantryLot>(
    `SELECT id, quantity, to_char(expires_at, 'YYYY-MM-DD') AS expires_at, date_type
     FROM pantry_lots WHERE pantry_item_id = $1 ORDER BY expires_at ASC NULLS LAST, id FOR UPDATE`,
    [itemId]
  );
  return rows.map((lot) => ({ ...lot, quantity: Number(lot.quantity) }));
}

/** Ajoute une quantité : regroupée avec un lot de même date et même type, sinon nouveau lot. */
export async function addToLots(client: PoolClient, itemId: number, amount: number, expiresAt: string | null, dateType: DateType) {
  const quantity = round(amount);
  if (quantity <= 0) return;
  const updated = await client.query(
    `UPDATE pantry_lots SET quantity = round((quantity + $2)::numeric, 3)::float8
     WHERE id = (SELECT id FROM pantry_lots WHERE pantry_item_id = $1 AND expires_at IS NOT DISTINCT FROM $3::date
                 AND date_type IS NOT DISTINCT FROM $4 ORDER BY id LIMIT 1)`,
    [itemId, quantity, expiresAt, dateType]
  );
  if (!updated.rowCount) {
    await client.query(
      "INSERT INTO pantry_lots (pantry_item_id, quantity, expires_at, date_type) VALUES ($1, $2, $3, $4)",
      [itemId, quantity, expiresAt, dateType]
    );
  }
}

/** Retire `amount` d'un lot précis (jamais sous zéro) ; le lot vidé est supprimé. */
async function takeFromLot(client: PoolClient, lot: PantryLot, amount: number): Promise<LotPart | null> {
  const taken = round(Math.min(lot.quantity, amount));
  if (taken <= 0) return null;
  if (lot.quantity - taken <= EPSILON) {
    await client.query("DELETE FROM pantry_lots WHERE id = $1", [lot.id]);
  } else {
    await client.query("UPDATE pantry_lots SET quantity = round((quantity - $2)::numeric, 3)::float8 WHERE id = $1", [lot.id, taken]);
  }
  lot.quantity = round(lot.quantity - taken);
  return { amount: taken, expires_at: lot.expires_at, date_type: lot.date_type };
}

/**
 * Retire jusqu'à `amount` d'un article : d'abord les lots encore utilisables à `day` (le plus proche
 * de l'expiration en premier), puis les autres. Renvoie les parts retirées, avec leur date.
 */
export async function takeFromLots(client: PoolClient, itemId: number, amount: number, day?: string): Promise<LotPart[]> {
  const lots = await lockLots(client, itemId);
  const ordered = day
    ? [...lots.filter((lot) => stockUsability(lot.expires_at, day, lot.date_type) === "usable"),
      ...lots.filter((lot) => stockUsability(lot.expires_at, day, lot.date_type) !== "usable")]
    : lots;
  const parts: LotPart[] = [];
  let missing = round(amount);
  for (const lot of ordered) {
    if (missing <= 0) break;
    const part = await takeFromLot(client, lot, missing);
    if (!part) continue;
    parts.push(part);
    missing = round(missing - part.amount);
  }
  return parts;
}

/** Retire une quantité d'un lot désigné par son identifiant (fiche de l'aliment). */
export async function takeFromLotById(client: PoolClient, itemId: number, lotId: number, amount: number): Promise<LotPart | null> {
  const lot = (await lockLots(client, itemId)).find((candidate) => candidate.id === lotId);
  return lot ? takeFromLot(client, lot, amount) : null;
}

/** Remet des parts retirées, chacune avec sa date d'origine (`factor` : conversion d'unité). */
export async function returnToLots(client: PoolClient, itemId: number, parts: LotPart[], factor = 1) {
  for (const part of parts) await addToLots(client, itemId, part.amount * factor, part.expires_at, part.date_type);
}

/** Lots de plusieurs articles (lecture seule), pour l'affichage et les calculs. */
export async function lotsByItem(itemIds: number[], client?: PoolClient): Promise<Map<number, PantryLot[]>> {
  const runner = client ?? (await getPool());
  const { rows } = await runner.query<PantryLot & { pantry_item_id: number }>(
    `SELECT id, pantry_item_id, quantity, to_char(expires_at, 'YYYY-MM-DD') AS expires_at, date_type
     FROM pantry_lots WHERE pantry_item_id = ANY($1) ORDER BY expires_at ASC NULLS LAST, id`,
    [itemIds]
  );
  const lots = new Map<number, PantryLot[]>();
  for (const { pantry_item_id: itemId, ...lot } of rows) {
    const list = lots.get(itemId) ?? [];
    list.push({ ...lot, quantity: Number(lot.quantity) });
    lots.set(itemId, list);
  }
  return lots;
}

/** Exécute `work` dans une transaction (ROLLBACK si une erreur est levée). */
export async function withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await (await getPool()).connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
