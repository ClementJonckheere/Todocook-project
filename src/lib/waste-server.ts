import { householdPrices } from "./budget-prices";
import type { PoolClient } from "pg";
import { query } from "./db";
import { gramsPerUnit } from "./recipe-portions";
import { returnToLots, takeFromLotById, takeFromLots, type LotPart } from "./pantry-lots";
import { EXPIRY_SOON_DAYS } from "./expiry";
import { convertQuantity, type PortionLine } from "./pantry-sync";
import { addDaysTo, type WasteEntry, type WasteReason, type WasteRisk } from "./waste";

/** Refus métier levé dans une transaction (elle est annulée), renvoyé tel quel au client */
export class WasteRefusal extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const round = (value: number, decimals = 3) => Math.round(value * 10 ** decimals) / 10 ** decimals;
const fmt = (value: number) => value.toLocaleString("fr-FR", { maximumFractionDigits: 3 });

const ENTRY_COLUMNS = `id, to_char(date, 'YYYY-MM-DD') AS date, source, reason, ingredient_id, recipe_id, name,
  quantity, unit, grams, calories`;

const toEntry = (row: WasteEntry): WasteEntry => ({
  ...row,
  quantity: Number(row.quantity),
  grams: row.grams === null ? null : Number(row.grams),
  calories: row.calories === null ? null : Number(row.calories),
});

/** Geste déjà enregistré sous cet identifiant, avec ce qu'il visait (aliment ou plat) */
async function entryByRequest(client: PoolClient, userId: number, requestId: string) {
  const { rows } = await client.query<WasteEntry & { pantry_item_id: number | null; prep_id: number | null }>(
    `SELECT ${ENTRY_COLUMNS}, pantry_item_id, prep_id FROM waste_logs WHERE user_id = $1 AND request_id = $2`, [userId, requestId]
  );
  if (!rows[0]) return null;
  const { pantry_item_id, prep_id, ...entry } = rows[0];
  return { entry: toEntry(entry), pantryItemId: pantry_item_id, prepId: prep_id };
}

/** Identifiant déjà utilisé pour un autre aliment ou un autre plat : ce n'est pas un renvoi */
const OTHER_TARGET = "Cette demande a déjà servi pour un autre geste : réessayez.";

interface WasteInsert {
  requestId: string;
  date: string;
  source: "garde-manger" | "plat";
  reason: WasteReason;
  ingredientId?: number | null;
  pantryItemId?: number | null;
  prepId?: number | null;
  recipeId?: number | null;
  name: string;
  quantity: number;
  unit: string;
  grams: number | null;
  calories: number | null;
  lots?: LotPart[];
  cost: number | null;
}

async function insertEntry(client: PoolClient, userId: number, w: WasteInsert): Promise<WasteEntry | null> {
  const { rows } = await client.query<WasteEntry>(
    `INSERT INTO waste_logs (user_id, request_id, date, source, reason, ingredient_id, pantry_item_id, prep_id, recipe_id,
       name, quantity, unit, grams, calories, lots, cost_home, cost_cents)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, home_of($1), $16)
     ON CONFLICT (user_id, request_id) DO NOTHING
     RETURNING ${ENTRY_COLUMNS}`,
    [userId, w.requestId, w.date, w.source, w.reason, w.ingredientId ?? null, w.pantryItemId ?? null, w.prepId ?? null,
      w.recipeId ?? null, w.name, round(w.quantity), w.unit, w.grams === null ? null : round(w.grams, 1),
      w.calories === null ? null : round(w.calories, 1), JSON.stringify(w.lots ?? []), w.cost]
  );
  return rows[0] ? toEntry(rows[0]) : null;
}

/**
 * Jette une quantité d'un aliment du garde-manger : retirée d'un lot précis, ou des lots qui expirent
 * le plus tôt (les dates dépassées d'abord). Le motif par défaut est « Date dépassée » si une part
 * retirée l'était. Renvoyer la même demande (même request_id) rend le premier résultat.
 */
export async function throwFromPantry(client: PoolClient, userId: number, input: {
  requestId: string; pantryItemId: number; quantity: number; reason?: WasteReason; lotId?: number; today: string;
}): Promise<{ entry: WasteEntry; replayed: boolean }> {
  // Verrou de l'article d'abord : un renvoi simultané attend, puis trouve la première demande
  const { rows: items } = await client.query<{
    id: number; quantity: number; unit: string; ingredient_id: number; name: string; ingredient_unit: string;
    barcode: string | null; calories: number | null;
  }>(
    `SELECT pi.id, pi.quantity, pi.unit, pi.ingredient_id, i.name, i.unit AS ingredient_unit, i.barcode, i.calories
     FROM pantry_items pi JOIN ingredients i ON i.id = pi.ingredient_id
     WHERE pi.id = $1 AND pi.household_id = home_of($2) FOR UPDATE OF pi`,
    [input.pantryItemId, userId]
  );
  const replay = await entryByRequest(client, userId, input.requestId);
  if (replay) {
    // Le geste rejoué doit viser le même aliment (NULL : aliment retiré depuis, rien à vérifier)
    if (replay.prepId !== null || (replay.pantryItemId !== null && replay.pantryItemId !== input.pantryItemId)) {
      throw new WasteRefusal(409, OTHER_TARGET);
    }
    return { entry: replay.entry, replayed: true };
  }
  const item = items[0];
  if (!item) throw new WasteRefusal(404, "Aliment introuvable dans le garde-manger.");

  const stock = Number(item.quantity);
  if (stock <= 0) throw new WasteRefusal(409, `Il ne reste plus de ${item.name.toLowerCase()} dans le garde-manger.`);
  if (input.quantity > stock + 0.0005) throw new WasteRefusal(409, `Il ne reste que ${fmt(stock)} ${item.unit} de ${item.name.toLowerCase()}.`);

  let parts: LotPart[];
  if (input.lotId !== undefined) {
    const part = await takeFromLotById(client, item.id, input.lotId, input.quantity);
    if (!part || part.amount + 0.0005 < input.quantity) throw new WasteRefusal(409, "Ce lot ne contient pas autant : choisissez une quantité plus petite.");
    parts = [part];
  } else {
    parts = await takeFromLots(client, item.id, input.quantity);
  }
  const amount = round(parts.reduce((sum, p) => sum + p.amount, 0));
  // Date dépassée, quel que soit son type (DLC, DDM ou inconnu) : motif proposé par défaut
  const expired = parts.some((p) => p.expires_at !== null && p.expires_at < input.today);
  const perUnit = gramsPerUnit({ name: item.name, unit: item.ingredient_unit, barcode: item.barcode }, item.unit);
  const grams = perUnit ? amount * perUnit : null;
  const calories = grams !== null && item.calories !== null ? (Number(item.calories) * grams) / 100 : null;

  const {prices} = await householdPrices(userId,client,input.today);
  const price = prices[item.ingredient_id+":"+item.ingredient_unit];
  const units = convertQuantity({ ...item,unit:item.ingredient_unit },amount,item.unit,item.ingredient_unit);
  const entry = await insertEntry(client, userId, {
    requestId: input.requestId, date: input.today, source: "garde-manger", reason: input.reason ?? (expired ? "perime" : "autre"),
    ingredientId: item.ingredient_id, pantryItemId: item.id, name: item.name, quantity: amount, unit: item.unit,
    grams, calories, lots: parts, cost:price && units !== null ? price * units : null,
  });
  if (!entry) throw new Error("waste_logs: insertion concurrente");
  return { entry, replayed: false };
}

/** Portions d'un plat préparé jetées : poids estimé à partir de ses ingrédients, calories de sa portion. */
export async function recordPrepWaste(client: PoolClient, userId: number, input: {
  requestId: string; prepId: number; recipeId: number; portions: number; today: string; expired: boolean;
  caloriesPerPortion: number | null; ingredients: PortionLine[];
}): Promise<void> {
  const { rows: recipe } = await client.query<{ name: string }>("SELECT name FROM recipes WHERE id = $1", [input.recipeId]);
  let cost:number|null = null;
  let gramsPerPortion: number | null = null;
  if (input.ingredients.length > 0) {
    const { rows: measures } = await client.query<{ id: number; name: string; unit: string; barcode: string | null }>(
      "SELECT id, name, unit, barcode FROM ingredients WHERE id = ANY($1)", [input.ingredients.map((line) => line.ingredient_id)]
    );
    const {prices} = await householdPrices(userId,client,input.today);
    cost = 0;
    gramsPerPortion = 0;
    for (const line of input.ingredients) {
      const measure = measures.find((m) => m.id === line.ingredient_id);
      const perUnit = measure ? gramsPerUnit(measure, line.unit || "g") : null;
      if (!perUnit) gramsPerPortion = null;
      else if (gramsPerPortion !== null) gramsPerPortion += line.quantity * perUnit;
      const price = measure && prices[measure.id+":"+measure.unit];
      const amount = measure && convertQuantity(measure,line.quantity,line.unit || "g",measure.unit);
      if (!price || amount == null) cost = null;
      else if (cost !== null) cost += amount * price * input.portions;
    }
  }
  await insertEntry(client, userId, {
    requestId: input.requestId, date: input.today, source: "plat", reason: input.expired ? "perime" : "reste",
    prepId: input.prepId, recipeId: input.recipeId, name: recipe[0]?.name ?? "Plat préparé",
    quantity: input.portions, unit: "portion", cost,
    grams: gramsPerPortion === null ? null : gramsPerPortion * input.portions,
    calories: input.caloriesPerPortion === null ? null : input.caloriesPerPortion * input.portions,
  });
}

/**
 * Le geste a-t-il déjà été enregistré (renvoi d'un « Jeter » de plat après une coupure) ? « other » :
 * l'identifiant a servi à jeter autre chose (un autre plat, un aliment) — à refuser, pas à ignorer.
 */
export async function wasteRequestDone(client: PoolClient, userId: number, requestId: string, prepId: number): Promise<"done" | "other" | null> {
  const replay = await entryByRequest(client, userId, requestId);
  if (!replay) return null;
  return replay.prepId === prepId ? "done" : "other";
}

/**
 * Annule un « Jeter » : les parts retirées reviennent dans leurs lots (avec leur date), ou les
 * portions redeviennent disponibles dans le plat, converties si l'article a changé d'unité. Renvoie
 * false si l'aliment n'a pas pu être remis (retiré du garde-manger entre-temps, ou unité sans
 * conversion possible) — le geste est tout de même effacé de l'analyse.
 */
export async function undoWaste(client: PoolClient, userId: number, id: number): Promise<{ restored: boolean }> {
  const { rows } = await client.query<{ source: string; pantry_item_id: number | null; prep_id: number | null; quantity: number; unit: string; lots: LotPart[] }>(
    "SELECT source, pantry_item_id, prep_id, quantity, unit, lots FROM waste_logs WHERE id = $1 AND user_id = $2 FOR UPDATE", [id, userId]
  );
  const log = rows[0];
  if (!log) throw new WasteRefusal(404, "Geste introuvable.");
  let restored = false;
  if (log.source === "garde-manger" && log.pantry_item_id !== null) {
    const { rows: items } = await client.query<{ unit: string | null; name: string; ingredient_unit: string | null; barcode: string | null }>(
      `SELECT pi.unit, i.name, i.unit AS ingredient_unit, i.barcode
       FROM pantry_items pi JOIN ingredients i ON i.id = pi.ingredient_id
       WHERE pi.id = $1 AND pi.household_id = home_of($2) FOR UPDATE OF pi`, [log.pantry_item_id, userId]
    );
    const item = items[0];
    // Unité de l'article changée depuis le geste : quantités converties, sinon rien n'est remis
    const factor = item
      ? convertQuantity({ name: item.name, unit: item.ingredient_unit ?? "g", barcode: item.barcode }, 1, log.unit || "g", item.unit || "g")
      : null;
    if (factor !== null) { await returnToLots(client, log.pantry_item_id, log.lots ?? [], factor); restored = true; }
  } else if (log.source === "plat" && log.prep_id !== null) {
    const { rowCount } = await client.query(
      `UPDATE meal_preps SET discarded_portions = GREATEST(0, discarded_portions - $3), updated_at = NOW()
       WHERE id = $1 AND household_id = home_of($2)`, [log.prep_id, userId, Number(log.quantity)]
    );
    restored = (rowCount ?? 0) > 0;
  }
  await client.query("DELETE FROM waste_logs WHERE id = $1", [id]);
  return { restored };
}

export async function wasteEntries(userId: number, from: string, to: string): Promise<WasteEntry[]> {
  const { rows } = await query<WasteEntry>(
    `SELECT ${ENTRY_COLUMNS} FROM waste_logs WHERE user_id = $1 AND date BETWEEN $2 AND $3 ORDER BY date, id`, [userId, from, to]
  );
  return rows.map(toEntry);
}

/**
 * Aliments hors congélateur dont un lot arrive à sa date dans les 3 jours, ou l'a dépassée sans que
 * ce soit une date limite (DDM, type inconnu : encore à vérifier) — le plus urgent d'abord. Lu lot
 * par lot : un lot à DLC dépassée (à jeter) ne cache pas les autres lots du même aliment, et la
 * quantité affichée est celle des seuls lots à sauver.
 */
export async function wasteRisks(userId: number, today: string): Promise<WasteRisk[]> {
  const { rows } = await query<Omit<WasteRisk, "expired">>(
    `SELECT pi.id, pi.ingredient_id, i.name, SUM(pl.quantity)::float8 AS quantity, pi.unit,
            to_char(MIN(pl.expires_at), 'YYYY-MM-DD') AS expires_at, pi.storage
     FROM pantry_items pi
     JOIN ingredients i ON i.id = pi.ingredient_id
     JOIN pantry_lots pl ON pl.pantry_item_id = pi.id
     WHERE pi.household_id = home_of($1) AND pl.expires_at IS NOT NULL AND pl.expires_at <= $2
       AND COALESCE(pi.storage, '') <> 'congelateur'
       -- Lot à date limite (DLC) dépassée : plus rien à sauver, il est à jeter
       AND NOT (pl.expires_at < $3 AND pl.date_type = 'dlc')
     GROUP BY pi.id, pi.ingredient_id, i.name, pi.unit, pi.storage
     ORDER BY MIN(pl.expires_at), i.name`,
    [userId, addDaysTo(today, EXPIRY_SOON_DAYS), today]
  );
  return rows.map((row) => ({ ...row, quantity: Number(row.quantity), expired: row.expires_at < today }));
}
