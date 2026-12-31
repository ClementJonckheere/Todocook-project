import type { PoolClient } from "pg";
import { query } from "@/lib/db";
import { EPSILON, isReserving, prepPortions, type MealPrep, type PrepStorage } from "@/lib/meal-prep";
import type { DeductionMap, PortionLine } from "@/lib/pantry-sync";

interface PrepRow {
  id: number;
  recipe_id: number;
  recipe_name: string;
  cooked_on: string;
  storage: PrepStorage;
  use_by: string;
  portions: number;
  discarded_portions: number;
  calories: number | null;
  protein: number | null;
  plans: { mine: boolean; id: number; date: string; meal_type: string; planned_portions: number; consumed_portions: number }[];
}

const PREP_SELECT = `
  SELECT p.id, p.recipe_id, r.name AS recipe_name, to_char(p.cooked_on, 'YYYY-MM-DD') AS cooked_on, p.storage,
         to_char(p.use_by, 'YYYY-MM-DD') AS use_by, p.portions, p.discarded_portions + p.departed_portions AS discarded_portions,
         (p.nutrition_per_portion->>'calories')::float8 AS calories, (p.nutrition_per_portion->>'protein')::float8 AS protein,
         COALESCE(json_agg(json_build_object('mine',mp.user_id=$1,'id', mp.id, 'date', to_char(mp.date, 'YYYY-MM-DD'), 'meal_type', mp.meal_type,
                    'planned_portions', mp.planned_portions, 'consumed_portions', mp.consumed_portions) ORDER BY mp.date, mp.id)
                  FILTER (WHERE mp.id IS NOT NULL), '[]')::jsonb ||
         COALESCE((SELECT jsonb_agg(to_jsonb(u)) FROM family_prep_usage u WHERE u.prep_id=p.id),'[]') AS plans
  FROM meal_preps p
  JOIN recipes r ON r.id = p.recipe_id
  LEFT JOIN meal_plans mp ON mp.prep_id = p.id AND (mp.consumed_portions>0 OR mp.household_id=p.household_id)
  WHERE p.household_id=home_of($1) AND (p.user_id=$1 OR r.is_public OR r.shared_household_id=p.household_id
    -- Plat d'un repas du foyer servi : commun à tous les membres, même si sa recette n'est plus partagée
    OR EXISTS (SELECT 1 FROM family_meals f WHERE f.prep_id=p.id OR f.source_prep_id=p.id))`;

function toPrep(row: PrepRow, today: string): MealPrep {
  const counts = prepPortions(Number(row.portions), Number(row.discarded_portions), row.plans, today);
  return {
    id: row.id,
    recipe_id: row.recipe_id,
    recipe_name: row.recipe_name,
    cooked_on: row.cooked_on,
    storage: row.storage,
    use_by: row.use_by,
    portions: Number(row.portions),
    ...counts,
    calories: Math.round(Number(row.calories ?? 0)),
    protein: Math.round(Number(row.protein ?? 0)),
    plans: row.plans
      .filter((plan) => plan.mine && isReserving(plan, today))
      .map((plan) => ({ id: plan.id, date: plan.date, meal_type: plan.meal_type, planned_portions: Number(plan.planned_portions) })),
  };
}

/** Plats préparés dont il reste des portions, le plus urgent d'abord (portions prévues à partir de `today`). */
export async function activePreps(userId: number, today: string): Promise<MealPrep[]> {
  const { rows } = await query<PrepRow>(`${PREP_SELECT} GROUP BY p.id, r.name ORDER BY p.use_by, p.id`, [userId]);
  return rows.map((row) => toPrep(row, today)).filter((prep) => prep.remaining > EPSILON);
}

/** Un plat préparé, dans la transaction de l'appelant (lu après ses verrous). */
export async function prepById(client: PoolClient, userId: number, prepId: number, today: string): Promise<MealPrep | null> {
  const { rows } = await client.query<PrepRow>(`${PREP_SELECT} AND p.id = $2 GROUP BY p.id, r.name`, [userId, prepId]);
  return rows[0] ? toPrep(rows[0], today) : null;
}

export interface LockedPrep {
  id: number;
  recipe_id: number;
  cooked_on: string;
  use_by: string;
  storage: PrepStorage;
  nutrition_per_portion: Record<string, number>;
  ingredients_per_portion: PortionLine[];
  pantry_deducted: DeductionMap;
  remaining: number;
  reserved: number;
  available: number;
}

/**
 * Verrouille un plat préparé et ses repas rattachés (deux ajouts simultanés ne servent pas la même
 * dernière portion), puis calcule ses portions restantes, prévues (repas à partir de `today`) et libres.
 */
export async function lockPrep(client: PoolClient, userId: number, prepId: number, today: string, exceptMeal?: number): Promise<LockedPrep | null> {
  const { rows } = await client.query<Omit<LockedPrep, "remaining" | "reserved" | "available"> & { portions: number; discarded_portions: number }>(
    `SELECT id, recipe_id, to_char(cooked_on, 'YYYY-MM-DD') AS cooked_on, to_char(use_by, 'YYYY-MM-DD') AS use_by, storage,
            nutrition_per_portion, ingredients_per_portion, pantry_deducted, portions, discarded_portions + departed_portions AS discarded_portions
     FROM meal_preps p WHERE id = $1 AND household_id=home_of($2)
       AND (user_id=$2 OR EXISTS (SELECT 1 FROM recipes r WHERE r.id=p.recipe_id
            AND (r.is_public OR r.shared_household_id=p.household_id))
            OR EXISTS (SELECT 1 FROM family_meals f WHERE f.prep_id=p.id OR f.source_prep_id=p.id)) FOR UPDATE`,
    [prepId, userId]
  );
  const prep = rows[0];
  if (!prep) return null;
  const plans = await client.query<{ planned_portions: number; consumed_portions: number; date: string }>(
    "SELECT planned_portions, consumed_portions, to_char(date, 'YYYY-MM-DD') AS date FROM meal_plans WHERE prep_id = $1 AND (consumed_portions>0 OR household_id=home_of($2)) FOR UPDATE", [prepId, userId]
  );
  const family = await client.query<{planned_portions:number; consumed_portions:number; date:string}>(
    "SELECT planned_portions, consumed_portions, date FROM family_prep_usage WHERE prep_id=$1 AND id IS DISTINCT FROM $2",
    [prepId,exceptMeal ?? null]);
  const { portions, discarded_portions, ...rest } = prep;
  return { ...rest, ...prepPortions(Number(portions), Number(discarded_portions), [...plans.rows,...family.rows], today) };
}
