import type { PoolClient } from "pg";
import { convertQuantity } from "./pantry-sync";
import { addToLots } from "./pantry-lots";
import type { DateType } from "./expiry";

export interface PurchaseIngredient {
  id: number;
  name: string;
  /** Unité du catalogue (g par défaut) */
  unit: string;
  barcode: string | null;
}

/**
 * Ajoute un achat au garde-manger (frais ou congélateur), dans la transaction de l'appelant.
 * Un même aliment est regroupé en une seule ligne par rangement, dans l'unité du stock existant ;
 * chaque achat garde sa date (lot). Renvoie l'unité du stock si la conversion est impossible.
 */
export async function addPurchase(
  client: PoolClient,
  userId: number,
  ingredient: PurchaseIngredient,
  quantity: number,
  unit: string,
  expiresAt: string | null,
  dateType: DateType,
  storage: "frais" | "congelateur" = "frais"
): Promise<{ itemId: number } | { conflict: string }> {
  const { rows: existing } = await client.query<{ id: number; quantity: number; unit: string | null }>(
    "SELECT id, quantity, unit FROM pantry_items WHERE household_id = home_of($1) AND ingredient_id = $2 AND storage = $3 FOR UPDATE",
    [userId, ingredient.id, storage]
  );
  let itemId: number;
  let amount = quantity;
  if (existing.length > 0 && Number(existing[0].quantity) > 0) {
    // Ajouter « 1 unité » à 500 g donnait 501 unités : conversion dans l'unité du stock, ou refus
    const stockUnit = existing[0].unit ?? "g";
    const converted = convertQuantity(ingredient, quantity, unit, stockUnit);
    if (converted === null) return { conflict: stockUnit };
    itemId = existing[0].id;
    amount = converted;
  } else if (existing.length > 0) {
    // Stock épuisé : la ligne repart de zéro, dans l'unité du nouvel achat
    itemId = existing[0].id;
    await client.query("DELETE FROM pantry_lots WHERE pantry_item_id = $1", [itemId]);
    await client.query("UPDATE pantry_items SET unit = $1 WHERE id = $2", [unit, itemId]);
  } else {
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit, expires_at, date_type, storage)
       VALUES ($1, $2, 0, $3, $4, $5, $6) RETURNING id`,
      [userId, ingredient.id, unit, expiresAt, dateType, storage]
    );
    itemId = rows[0].id;
  }
  await addToLots(client, itemId, amount, expiresAt, dateType);
  return { itemId };
}
