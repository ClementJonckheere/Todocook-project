import { query } from "./db";
import { gramsPerUnit } from "./recipe-portions";

/**
 * Ingrédients d'une recette face au garde-manger : même calcul pour les Suggestions et les
 * recommandations IA. Seul le frais compte (le congelé demande d'être décongelé), et seuls les lots
 * encore utilisables à la date du jour : pas de date, date non dépassée, ou DDM. Une DLC dépassée ne
 * compte plus ; une date dépassée de type inconnu est signalée à part (« date à vérifier »).
 */
export interface StockCheck {
  id: number;
  name: string;
  unit: string;
  barcode: string | null;
  recipeUnit: string;
  stockUnit: string;
  /** Quantité pour UNE portion, dans l'unité de la recette */
  required: number;
  /** Quantité utilisable, dans l'unité du garde-manger (null : pas en stock) */
  available: number | null;
  expiresAt: string | null;
  /** Quantité des lots à date dépassée de type inconnu */
  unverified: number | null;
}

/**
 * Colonne JSON des ingrédients d'une recette (à grouper par recette) et jointures nécessaires.
 * `user` et `today` : numéros des paramètres de la requête qui les portent (ex. "$1", "$5").
 */
export function stockSql(user: string, today: string) {
  return {
    column: `jsonb_agg(jsonb_build_object(
        'id', i.id, 'name', i.name, 'unit', i.unit, 'barcode', i.barcode,
        'required', ri.quantity / GREATEST(r.servings, 1), 'recipeUnit', ri.unit,
        'available', lots.usable, 'stockUnit', pi.unit, 'expiresAt', lots.first_usable, 'unverified', lots.unverified) ORDER BY i.name)`,
    joins: `JOIN recipe_ingredients ri ON ri.recipe_id = r.id
       JOIN ingredients i ON i.id = ri.ingredient_id
       LEFT JOIN pantry_items pi ON pi.ingredient_id = i.id AND pi.household_id = home_of(${user}) AND pi.storage = 'frais'
       LEFT JOIN LATERAL (
         SELECT sum(l.quantity) FILTER (WHERE l.expires_at IS NULL OR l.expires_at >= ${today}::date OR l.date_type = 'ddm') AS usable,
                min(l.expires_at) FILTER (WHERE l.expires_at >= ${today}::date) AS first_usable,
                sum(l.quantity) FILTER (WHERE l.expires_at < ${today}::date AND l.date_type IS NULL) AS unverified
         FROM pantry_lots l WHERE l.pantry_item_id = pi.id
       ) lots ON true`,
  };
}

/** Manquant pour `portions` portions : pas en stock, pas assez, ou unités impossibles à comparer. */
export function isMissing(food: StockCheck, portions = 1): boolean {
  const needed = food.required * portions;
  if (food.available === null) return true;
  if (food.recipeUnit === food.stockUnit) return food.available < needed;
  const stockFactor = gramsPerUnit(food, food.stockUnit);
  const requiredFactor = gramsPerUnit(food, food.recipeUnit);
  return !stockFactor || !requiredFactor || food.available * stockFactor < needed * requiredFactor;
}

/** Ingrédients de chaque recette visible par l'utilisateur, face à son garde-manger à `today`. */
export async function stockByRecipe(userId: number, today: string): Promise<Map<number, StockCheck[]>> {
  const sql = stockSql("$1", "$2");
  const { rows } = await query<{ id: number; ingredients: StockCheck[] }>(
    `SELECT r.id, ${sql.column} AS ingredients
     FROM recipes r
     ${sql.joins}
     WHERE r.is_public OR r.created_by = $1 OR r.shared_household_id = home_of($1)
     GROUP BY r.id`,
    [userId, today]
  );
  return new Map(rows.map((row) => [row.id, row.ingredients]));
}
