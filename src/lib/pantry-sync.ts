import type { PoolClient } from "pg";
import { gramsPerUnit, type IngredientMeasure } from "./recipe-portions";

/**
 * Quantité exprimée dans `fromUnit` convertie dans `toUnit` pour un ingrédient donné,
 * ou null si la conversion est impossible (ex. « pièce » d'un produit sans poids connu).
 */
export function convertQuantity(ingredient: IngredientMeasure, amount: number, fromUnit: string, toUnit: string): number | null {
  if (fromUnit === toUnit) return amount;
  const from = gramsPerUnit(ingredient, fromUnit);
  const to = gramsPerUnit(ingredient, toUnit);
  return from && to ? (amount * from) / to : null;
}

export interface PantryChange {
  name: string;
  amount: number;
  unit: string;
}

export interface PantrySyncResult {
  /** Retiré du garde-manger pour ce repas (après la synchronisation) */
  deducted: PantryChange[];
  /** Ingrédients en stock dont la quantité n'a pas pu être convertie dans l'unité du garde-manger */
  not_converted: string[];
  /** Retrait précédent qui n'a pas pu être remis (le stock a changé d'unité, sans conversion possible) */
  not_restored?: string[];
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/**
 * Ce qui a été retiré d'un article du garde-manger, AVEC son unité : le stock peut changer d'unité
 * entre le retrait et sa restitution (stock épuisé puis réapprovisionné en kg, par exemple).
 * Les anciennes déductions (migration 012) étaient un simple nombre, dans l'unité du stock d'alors.
 */
export interface Deduction {
  amount: number;
  unit: string;
}
export type DeductionMap = Record<string, Deduction | number>;

/**
 * Aligne le garde-manger sur les portions consommées d'un repas planifié (dans la transaction
 * de l'appelant) : la déduction précédente de ce repas est d'abord remise en stock, puis la
 * nouvelle est appliquée. Un stock ne descend jamais sous zéro ; seul ce qui a réellement été
 * retiré est mémorisé, ce qui rend l'annulation exacte.
 */
export async function syncPantryWithMeal(
  client: PoolClient,
  mealPlanId: number,
  userId: number,
  portions: number
): Promise<PantrySyncResult> {
  const { rows: plans } = await client.query<{ pantry_deducted: DeductionMap; servings: number }>(
    `SELECT mp.pantry_deducted, r.servings
     FROM meal_plans mp JOIN recipes r ON r.id = mp.recipe_id
     WHERE mp.id = $1 AND mp.user_id = $2
     FOR UPDATE OF mp`,
    [mealPlanId, userId]
  );
  if (!plans[0]) return { deducted: [], not_converted: [] };

  // 1. Remise en stock de la déduction précédente
  const notRestored = await restorePantry(client, plans[0].pantry_deducted, userId);

  const deducted: Record<string, Deduction> = {};
  const changes: PantryChange[] = [];
  const notConverted: string[] = [];

  // 2. Nouvelle déduction, pour les ingrédients de la recette présents dans le garde-manger
  if (portions > 0) {
    const servings = Math.max(plans[0].servings || 1, 1);
    const { rows: lines } = await client.query<{
      quantity: number; unit: string; name: string; ingredient_unit: string; barcode: string | null;
      pantry_id: number; stock: number; stock_unit: string;
    }>(
      `SELECT ri.quantity, ri.unit, i.name, i.unit AS ingredient_unit, i.barcode,
              pi.id AS pantry_id, pi.quantity AS stock, pi.unit AS stock_unit
       FROM meal_plans mp
       JOIN recipe_ingredients ri ON ri.recipe_id = mp.recipe_id
       JOIN ingredients i ON i.id = ri.ingredient_id
       -- Seul le frais est retiré : un produit congelé doit d'abord être décongelé
       JOIN pantry_items pi ON pi.ingredient_id = i.id AND pi.user_id = mp.user_id AND pi.storage = 'frais'
       WHERE mp.id = $1
       ORDER BY ri.id
       FOR UPDATE OF pi`,
      [mealPlanId]
    );
    for (const line of lines) {
      const ingredient = { name: line.name, unit: line.ingredient_unit, barcode: line.barcode };
      const needed = convertQuantity(ingredient, (line.quantity * portions) / servings, line.unit || "g", line.stock_unit || "g");
      if (needed === null) {
        notConverted.push(line.name);
        continue;
      }
      const alreadyTaken = deducted[line.pantry_id]?.amount ?? 0;
      const amount = round(Math.min(Math.max(line.stock - alreadyTaken, 0), needed));
      if (amount <= 0) continue;
      deducted[line.pantry_id] = { amount: round(alreadyTaken + amount), unit: line.stock_unit || "g" };
      changes.push({ name: line.name, amount, unit: line.stock_unit });
    }
    for (const [pantryItemId, { amount }] of Object.entries(deducted)) {
      await client.query("UPDATE pantry_items SET quantity = round((quantity - $1)::numeric, 3)::float8 WHERE id = $2", [amount, Number(pantryItemId)]);
    }
  }

  await client.query("UPDATE meal_plans SET pantry_deducted = $1 WHERE id = $2", [JSON.stringify(deducted), mealPlanId]);
  return { deducted: changes, not_converted: notConverted, ...(notRestored.length ? { not_restored: notRestored } : {}) };
}

/**
 * Remet en stock une déduction enregistrée, convertie dans l'unité ACTUELLE du stock (100 g rendus
 * à un stock passé en kg = 0,1 kg). Articles supprimés entre-temps : ignorés. Renvoie les aliments
 * qui n'ont pas pu être remis faute de conversion possible (ex. g → ml pour un produit scanné).
 */
export async function restorePantry(client: PoolClient, deducted: DeductionMap | null | undefined, userId: number): Promise<string[]> {
  const notRestored: string[] = [];
  for (const [pantryItemId, value] of Object.entries(deducted ?? {})) {
    const { rows } = await client.query<{ unit: string | null; name: string; ingredient_unit: string | null; barcode: string | null }>(
      `SELECT pi.unit, i.name, i.unit AS ingredient_unit, i.barcode
       FROM pantry_items pi JOIN ingredients i ON i.id = pi.ingredient_id
       WHERE pi.id = $1 AND pi.user_id = $2
       FOR UPDATE OF pi`,
      [Number(pantryItemId), userId]
    );
    const item = rows[0];
    if (!item) continue;
    const stockUnit = item.unit || "g";
    // Ancien format (nombre seul) : exprimé dans l'unité du stock
    const { amount, unit } = typeof value === "number" ? { amount: value, unit: stockUnit } : value;
    const ingredient = { name: item.name, unit: item.ingredient_unit ?? "g", barcode: item.barcode };
    const converted = convertQuantity(ingredient, amount, unit || "g", stockUnit);
    if (converted === null) {
      notRestored.push(item.name);
      continue;
    }
    await client.query("UPDATE pantry_items SET quantity = round((quantity + $1)::numeric, 3)::float8 WHERE id = $2", [round(converted), Number(pantryItemId)]);
  }
  return notRestored;
}

/**
 * Même principe pour une saisie du journal alimentaire (dans la transaction de l'appelant) :
 * la déduction précédente est remise en stock, puis, si l'aliment est « pris dans le garde-manger »,
 * ses grammes sont retirés (convertis dans l'unité du stock, jamais sous zéro).
 */
export async function syncPantryWithJournalEntry(client: PoolClient, entryId: number, userId: number): Promise<PantrySyncResult> {
  const { rows: entries } = await client.query<{ grams: number; ingredient_id: number | null; from_pantry: boolean; pantry_deducted: DeductionMap }>(
    "SELECT grams, ingredient_id, from_pantry, pantry_deducted FROM food_journal WHERE id = $1 AND user_id = $2 FOR UPDATE",
    [entryId, userId]
  );
  const entry = entries[0];
  if (!entry) return { deducted: [], not_converted: [] };
  const notRestored = await restorePantry(client, entry.pantry_deducted, userId);

  const deducted: Record<string, Deduction> = {};
  const changes: PantryChange[] = [];
  const notConverted: string[] = [];
  if (entry.from_pantry && entry.ingredient_id !== null) {
    const { rows } = await client.query<{ pantry_id: number; stock: number; stock_unit: string | null; name: string; unit: string | null; barcode: string | null }>(
      `SELECT pi.id AS pantry_id, pi.quantity AS stock, pi.unit AS stock_unit, i.name, i.unit, i.barcode
       FROM pantry_items pi JOIN ingredients i ON i.id = pi.ingredient_id
       WHERE pi.user_id = $1 AND pi.ingredient_id = $2 AND pi.storage = 'frais'
       FOR UPDATE OF pi`,
      [userId, entry.ingredient_id]
    );
    const item = rows[0];
    if (item) {
      const stockUnit = item.stock_unit || "g";
      const needed = convertQuantity({ name: item.name, unit: item.unit ?? "g", barcode: item.barcode }, entry.grams, "g", stockUnit);
      if (needed === null) {
        notConverted.push(item.name);
      } else {
        const amount = round(Math.min(Math.max(item.stock, 0), needed));
        if (amount > 0) {
          await client.query("UPDATE pantry_items SET quantity = round((quantity - $1)::numeric, 3)::float8 WHERE id = $2", [amount, item.pantry_id]);
          deducted[item.pantry_id] = { amount, unit: stockUnit };
          changes.push({ name: item.name, amount, unit: stockUnit });
        }
      }
    }
  }
  await client.query("UPDATE food_journal SET pantry_deducted = $1 WHERE id = $2", [JSON.stringify(deducted), entryId]);
  return { deducted: changes, not_converted: notConverted, ...(notRestored.length ? { not_restored: notRestored } : {}) };
}
