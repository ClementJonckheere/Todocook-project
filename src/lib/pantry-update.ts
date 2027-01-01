import type { PoolClient } from "pg";
import type { DateType } from "./expiry";
import { addToLots, lockLots, takeFromLots } from "./pantry-lots";

/** Changement de date et/ou de type d'un lot précis. */
export interface LotChange {
  lot_id: number;
  expires_at?: string | null;
  date_type?: DateType;
}

/** Modification d'un aliment du garde-manger, telle que la fiche l'envoie (PATCH /api/pantry). */
export interface PantryUpdate {
  id: number;
  lot_id?: number;
  quantity?: number;
  expected_quantity?: number;
  expires_at?: string | null;
  date_type?: DateType;
  lots?: LotChange[];
}

/**
 * Applique une modification de la fiche dans la transaction de l'appelant (PATCH /api/pantry, et la
 * congélation qui enregistre d'abord les dates modifiées dans la fiche, dans la même transaction).
 * Renvoie une erreur sans rien avoir écrit, ou null une fois tout appliqué. Une erreur levée en cours
 * de route doit annuler la transaction.
 *
 * Avec `lot_id`, la modification porte sur ce lot. Sans lot : une baisse de quantité est retirée des lots
 * qui expirent le plus tôt, une hausse s'ajoute au lot qui expire le premier (la date la plus prudente),
 * le type de date s'applique à tous les lots s'ils ont le même (sinon : lot par lot), et la date n'est
 * modifiable que s'il n'y a qu'un lot. Avec `lots`, les dates et types de plusieurs lots et la quantité
 * sont enregistrés ensemble.
 */
export async function applyPantryUpdate(client: PoolClient, userId: number, update: PantryUpdate): Promise<{ status: number; error: string } | null> {
  const { id, lot_id, quantity, expires_at, date_type, lots: lotChanges } = update;
    const { rows: items } = await client.query<{ id: number; quantity: number; expires_at: string | null; date_type: DateType }>(
      "SELECT id, quantity, to_char(expires_at, 'YYYY-MM-DD') AS expires_at, date_type FROM pantry_items WHERE id = $1 AND household_id = home_of($2) FOR UPDATE",
      [id, userId]
    );
    if (!items[0]) return { status: 404, error: "Article non trouvé" };
    if (update.expected_quantity !== undefined && Math.abs(Number(items[0].quantity) - update.expected_quantity) > 1e-6) {
      return { status: 409, error: "Le stock a changé. Rouvrez la fiche pour vérifier la quantité." };
    }
    const lots = await lockLots(client, id);

    if (lot_id !== undefined) {
      const lot = lots.find((candidate) => candidate.id === lot_id);
      if (!lot) return { status: 404, error: "Lot non trouvé" };
      if (quantity === 0) {
        await client.query("DELETE FROM pantry_lots WHERE id = $1", [lot.id]);
      } else {
        await client.query(
          `UPDATE pantry_lots SET quantity = COALESCE($2, quantity),
             expires_at = CASE WHEN $3::boolean THEN $4::date ELSE expires_at END,
             date_type = CASE WHEN $5::boolean THEN $6 ELSE date_type END
           WHERE id = $1`,
          [lot.id, quantity ?? null, expires_at !== undefined, expires_at ?? null, date_type !== undefined, date_type ?? null]
        );
      }
    } else {
      // Toutes les vérifications avant la première écriture : une erreur renvoyée valide la transaction
      if (lotChanges?.some((change) => !lots.some((lot) => lot.id === change.lot_id))) {
        return { status: 404, error: "Lot non trouvé" };
      }
      if (expires_at !== undefined && lots.length > 1) {
        return { status: 409, error: "Cet aliment a plusieurs lots : modifiez la date de l’un d’eux." };
      }
      // Lots de types différents : le type de la ligne n'est que celui du premier lot. L'ancienne fiche le
      // renvoyait inchangé avec la quantité ; il ne doit pas écraser le type des autres lots.
      let typeChange = date_type;
      if (date_type !== undefined && new Set(lots.map((lot) => lot.date_type)).size > 1) {
        if (date_type !== items[0].date_type) {
          return { status: 409, error: "Les lots de cet aliment n’ont pas le même type de date : modifiez celui de l’un d’eux." };
        }
        typeChange = undefined;
      }
      // Dates et types des lots d'abord : une baisse de quantité se fait ensuite sur les lots à jour
      for (const change of lotChanges ?? []) {
        await client.query(
          `UPDATE pantry_lots SET expires_at = CASE WHEN $2::boolean THEN $3::date ELSE expires_at END,
             date_type = CASE WHEN $4::boolean THEN $5 ELSE date_type END
           WHERE id = $1`,
          [change.lot_id, change.expires_at !== undefined, change.expires_at ?? null, change.date_type !== undefined, change.date_type ?? null]
        );
      }
      if (quantity !== undefined) {
        const updated = lotChanges ? await lockLots(client, id) : lots;
        const current = updated.reduce((sum, lot) => sum + lot.quantity, 0);
        if (quantity < current) {
          await takeFromLots(client, id, current - quantity);
        } else if (quantity > current) {
          const first = updated[0];
          await addToLots(client, id, quantity - current,
            first ? first.expires_at : expires_at !== undefined ? expires_at : items[0].expires_at,
            first ? first.date_type : date_type !== undefined ? date_type : items[0].date_type);
        }
      }
      const remaining = await lockLots(client, id);
      if (expires_at !== undefined || typeChange !== undefined) {
        if (remaining.length > 0) {
          await client.query(
            `UPDATE pantry_lots SET expires_at = CASE WHEN $2::boolean THEN $3::date ELSE expires_at END,
               date_type = CASE WHEN $4::boolean THEN $5 ELSE date_type END
             WHERE pantry_item_id = $1`,
            [id, expires_at !== undefined, expires_at ?? null, typeChange !== undefined, typeChange ?? null]
          );
        } else {
          // Stock épuisé, sans lot : la date reste modifiable sur la ligne
          await client.query(
            `UPDATE pantry_items SET expires_at = CASE WHEN $2::boolean THEN $3::date ELSE expires_at END,
               date_type = CASE WHEN $4::boolean THEN $5 ELSE date_type END
             WHERE id = $1`,
            [id, expires_at !== undefined, expires_at ?? null, typeChange !== undefined, typeChange ?? null]
          );
        }
      }
    }
  return null;
}
