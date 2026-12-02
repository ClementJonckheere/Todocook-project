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
}

const round = (value: number) => Math.round(value * 1000) / 1000;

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
  const { rows: plans } = await client.query<{ pantry_deducted: Record<string, number>; servings: number }>(
    `SELECT mp.pantry_deducted, r.servings
     FROM meal_plans mp JOIN recipes r ON r.id = mp.recipe_id
     WHERE mp.id = $1 AND mp.user_id = $2
     FOR UPDATE OF mp`,
    [mealPlanId, userId]
  );
  if (!plans[0]) return { deducted: [], not_converted: [] };

  // 1. Remise en stock de la déduction précédente (articles supprimés entre-temps : ignorés)
  for (const [pantryItemId, amount] of Object.entries(plans[0].pantry_deducted ?? {})) {
    await client.query("UPDATE pantry_items SET quantity = quantity + $1 WHERE id = $2 AND user_id = $3", [amount, Number(pantryItemId), userId]);
  }

  const deducted: Record<string, number> = {};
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
       JOIN pantry_items pi ON pi.ingredient_id = i.id AND pi.user_id = mp.user_id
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
      const alreadyTaken = deducted[line.pantry_id] ?? 0;
      const amount = round(Math.min(Math.max(line.stock - alreadyTaken, 0), needed));
      if (amount <= 0) continue;
      deducted[line.pantry_id] = round(alreadyTaken + amount);
      changes.push({ name: line.name, amount, unit: line.stock_unit });
    }
    for (const [pantryItemId, amount] of Object.entries(deducted)) {
      await client.query("UPDATE pantry_items SET quantity = quantity - $1 WHERE id = $2", [amount, Number(pantryItemId)]);
    }
  }

  await client.query("UPDATE meal_plans SET pantry_deducted = $1 WHERE id = $2", [JSON.stringify(deducted), mealPlanId]);
  return { deducted: changes, not_converted: notConverted };
}
