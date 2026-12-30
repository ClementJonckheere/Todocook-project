import type { PoolClient } from "pg";
import { gramsPerUnit, type IngredientMeasure } from "./recipe-portions";
import { returnToLots, takeFromLots, type LotPart } from "./pantry-lots";
import type { DateType } from "./expiry";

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
 * `lots` détaille les parts retirées de chaque lot, avec leur date, pour les remettre telles quelles
 * (migration 015). Les anciennes déductions (migration 012) étaient un simple nombre, dans l'unité du
 * stock d'alors, ou n'avaient pas de détail par lot.
 */
export interface Deduction {
  amount: number;
  unit: string;
  lots?: LotPart[];
}
export type DeductionMap = Record<string, Deduction | number>;

/** Ingrédient d'une portion, tel que mangé (figé à la première consommation, migration 015). */
export interface PortionLine {
  ingredient_id: number;
  quantity: number;
  unit: string;
}

interface StockLine {
  ingredient_id: number;
  name: string;
  ingredient_unit: string | null;
  barcode: string | null;
  pantry_id: number;
  stock: number;
  stock_unit: string | null;
}

/** Article du frais de chaque ingrédient (verrouillé) : seul le frais est retiré, un congelé doit d'abord être décongelé. */
async function freshStock(client: PoolClient, userId: number, ingredientIds: number[]): Promise<Map<number, StockLine>> {
  const { rows } = await client.query<StockLine>(
    `SELECT i.id AS ingredient_id, i.name, i.unit AS ingredient_unit, i.barcode,
            pi.id AS pantry_id, pi.quantity AS stock, pi.unit AS stock_unit
     FROM ingredients i
     JOIN pantry_items pi ON pi.ingredient_id = i.id AND pi.household_id = home_of($1) AND pi.storage = 'frais'
     WHERE i.id = ANY($2)
     ORDER BY pi.id
     FOR UPDATE OF pi`,
    [userId, ingredientIds]
  );
  return new Map(rows.map((row) => [row.ingredient_id, { ...row, stock: Number(row.stock) }]));
}

/**
 * Retire du frais les quantités demandées (déjà converties dans l'unité du stock), lot par lot :
 * d'abord les lots encore utilisables le jour du repas, le plus proche de l'expiration en premier.
 */
async function deduct(client: PoolClient, wanted: Map<number, { line: StockLine; amount: number }>, day: string) {
  const deducted: Record<string, Deduction> = {};
  const changes: PantryChange[] = [];
  for (const { line, amount: needed } of wanted.values()) {
    const amount = round(Math.min(Math.max(line.stock, 0), needed));
    if (amount <= 0) continue;
    const parts = await takeFromLots(client, line.pantry_id, amount, day);
    const taken = round(parts.reduce((sum, part) => sum + part.amount, 0));
    if (taken <= 0) continue;
    const unit = line.stock_unit || "g";
    deducted[line.pantry_id] = { amount: taken, unit, lots: parts };
    changes.push({ name: line.name, amount: taken, unit });
  }
  return { deducted, changes };
}

/**
 * Retire du frais les ingrédients de `portions` portions (lignes d'UNE portion), convertis dans l'unité
 * du stock, jamais sous zéro (dans la transaction de l'appelant). Les ingrédients non convertibles sont
 * ajoutés à `notConverted`. Sert aux repas mangés et aux plats cuisinés en avance.
 */
export async function deductPortions(
  client: PoolClient, userId: number, lines: PortionLine[], portions: number, day: string, notConverted: string[]
) {
  const stock = await freshStock(client, userId, [...new Set(lines.map((line) => line.ingredient_id))]);
  const wanted = new Map<number, { line: StockLine; amount: number }>();
  for (const line of lines) {
    const item = stock.get(line.ingredient_id);
    if (!item) continue;
    const ingredient = { name: item.name, unit: item.ingredient_unit ?? "g", barcode: item.barcode };
    const needed = convertQuantity(ingredient, Number(line.quantity) * portions, line.unit || "g", item.stock_unit || "g");
    if (needed === null) {
      notConverted.push(item.name);
      continue;
    }
    const current = wanted.get(item.pantry_id);
    wanted.set(item.pantry_id, { line: item, amount: (current?.amount ?? 0) + needed });
  }
  return deduct(client, wanted, day);
}

/**
 * Aligne le garde-manger sur les portions consommées d'un repas planifié (dans la transaction
 * de l'appelant) : la déduction précédente de ce repas est d'abord remise en stock, puis la
 * nouvelle est appliquée. Les ingrédients sont ceux figés à la première consommation
 * (ingredients_per_portion) : changer la recette ensuite ne change pas ce qui a été mangé.
 * Un stock ne descend jamais sous zéro ; seul ce qui a réellement été retiré est mémorisé,
 * ce qui rend l'annulation exacte.
 */
export async function syncPantryWithMeal(
  client: PoolClient,
  mealPlanId: number,
  userId: number,
  portions: number
): Promise<PantrySyncResult> {
  const { rows: plans } = await client.query<{
    pantry_deducted: DeductionMap; servings: number; recipe_id: number; date: string; ingredients_per_portion: PortionLine[] | null;
  }>(
    `SELECT mp.pantry_deducted, mp.recipe_id, to_char(mp.date, 'YYYY-MM-DD') AS date, mp.ingredients_per_portion, r.servings
     FROM meal_plans mp JOIN recipes r ON r.id = mp.recipe_id
     WHERE mp.id = $1 AND mp.user_id = $2 AND mp.household_id=home_of($2)
     FOR UPDATE OF mp`,
    [mealPlanId, userId]
  );
  const plan = plans[0];
  if (!plan) return { deducted: [], not_converted: [] };

  // 1. Remise en stock de la déduction précédente
  const notRestored = await restorePantry(client, plan.pantry_deducted, userId);

  let deducted: Record<string, Deduction> = {};
  let changes: PantryChange[] = [];
  const notConverted: string[] = [];

  // 2. Nouvelle déduction, pour les ingrédients mangés présents dans le garde-manger
  if (portions > 0) {
    let lines = plan.ingredients_per_portion;
    if (!lines) {
      const servings = Math.max(plan.servings || 1, 1);
      const { rows } = await client.query<{ ingredient_id: number; quantity: number; unit: string | null }>(
        "SELECT ingredient_id, quantity, unit FROM recipe_ingredients WHERE recipe_id = $1 ORDER BY id",
        [plan.recipe_id]
      );
      lines = rows.map((row) => ({ ingredient_id: row.ingredient_id, quantity: Number(row.quantity) / servings, unit: row.unit || "g" }));
    }
    ({ deducted, changes } = await deductPortions(client, userId, lines, portions, plan.date, notConverted));
  }

  await client.query("UPDATE meal_plans SET pantry_deducted = $1 WHERE id = $2", [JSON.stringify(deducted), mealPlanId]);
  return { deducted: changes, not_converted: notConverted, ...(notRestored.length ? { not_restored: notRestored } : {}) };
}

/**
 * Remet en stock une déduction enregistrée, convertie dans l'unité ACTUELLE du stock (100 g rendus
 * à un stock passé en kg = 0,1 kg), chaque part dans un lot à sa date d'origine. Articles supprimés
 * entre-temps : ignorés. Renvoie les aliments qui n'ont pas pu être remis faute de conversion
 * possible (ex. g → ml pour un produit scanné).
 */
export async function restorePantry(client: PoolClient, deducted: DeductionMap | null | undefined, userId: number): Promise<string[]> {
  const notRestored: string[] = [];
  for (const [pantryItemId, value] of Object.entries(deducted ?? {})) {
    const { rows } = await client.query<{ unit: string | null; name: string; ingredient_unit: string | null; barcode: string | null; expires_at: string | null; date_type: DateType }>(
      `SELECT pi.unit, i.name, i.unit AS ingredient_unit, i.barcode, to_char(pi.expires_at, 'YYYY-MM-DD') AS expires_at, pi.date_type
       FROM pantry_items pi JOIN ingredients i ON i.id = pi.ingredient_id
       WHERE pi.id = $1 AND pi.household_id = home_of($2)
       FOR UPDATE OF pi`,
      [Number(pantryItemId), userId]
    );
    const item = rows[0];
    if (!item) continue;
    const stockUnit = item.unit || "g";
    // Ancien format (nombre seul) : exprimé dans l'unité du stock
    const { amount, unit, lots } = typeof value === "number" ? { amount: value, unit: stockUnit, lots: undefined } : value;
    const ingredient = { name: item.name, unit: item.ingredient_unit ?? "g", barcode: item.barcode };
    const factor = convertQuantity(ingredient, 1, unit || "g", stockUnit);
    if (factor === null) {
      notRestored.push(item.name);
      continue;
    }
    // Ancienne déduction sans détail par lot : remise avec la date actuelle de l'article
    const parts = lots?.length ? lots : [{ amount: Number(amount), expires_at: item.expires_at, date_type: item.date_type }];
    await returnToLots(client, Number(pantryItemId), parts, factor);
  }
  return notRestored;
}

/**
 * Même principe pour une saisie du journal alimentaire (dans la transaction de l'appelant) :
 * la déduction précédente est remise en stock, puis, si l'aliment est « pris dans le garde-manger »,
 * sa quantité (en g, ou en ml pour une boisson) est retirée, convertie dans l'unité du stock,
 * jamais sous zéro.
 */
export async function syncPantryWithJournalEntry(client: PoolClient, entryId: number, userId: number): Promise<PantrySyncResult> {
  const { rows: entries } = await client.query<{ grams: number; unit: string; date: string; ingredient_id: number | null; from_pantry: boolean; pantry_deducted: DeductionMap }>(
    `SELECT grams, unit, to_char(date, 'YYYY-MM-DD') AS date, ingredient_id, from_pantry, pantry_deducted
     FROM food_journal WHERE id = $1 AND user_id = $2 AND household_id=home_of($2) FOR UPDATE`,
    [entryId, userId]
  );
  const entry = entries[0];
  if (!entry) return { deducted: [], not_converted: [] };
  const notRestored = await restorePantry(client, entry.pantry_deducted, userId);

  let deducted: Record<string, Deduction> = {};
  let changes: PantryChange[] = [];
  const notConverted: string[] = [];
  if (entry.from_pantry && entry.ingredient_id !== null) {
    const item = (await freshStock(client, userId, [entry.ingredient_id])).get(entry.ingredient_id);
    if (item) {
      const needed = convertQuantity({ name: item.name, unit: item.ingredient_unit ?? "g", barcode: item.barcode }, Number(entry.grams), entry.unit || "g", item.stock_unit || "g");
      if (needed === null) {
        notConverted.push(item.name);
      } else {
        ({ deducted, changes } = await deduct(client, new Map([[item.pantry_id, { line: item, amount: needed }]]), entry.date));
      }
    }
  }
  await client.query("UPDATE food_journal SET pantry_deducted = $1 WHERE id = $2", [JSON.stringify(deducted), entryId]);
  return { deducted: changes, not_converted: notConverted, ...(notRestored.length ? { not_restored: notRestored } : {}) };
}
