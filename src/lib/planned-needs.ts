import type { PoolClient } from "pg";
import { getPool } from "./db";

/** Besoins communs au calcul des courses et aux suggestions de la semaine. */
export async function plannedNeeds(userId: number, startDate: string, endDate: string, today: string, client?: PoolClient) {
  return (client ?? await getPool()).query<{
    id: number; name: string; category: string; unit: string; barcode: string | null;
    package_quantity: number | null; package_unit: string | null;
    recipe_unit: string; date: string; needed: number;
  }>(
    `WITH portions AS (
       SELECT mp.recipe_id, mp.date, GREATEST(mp.planned_portions - mp.consumed_portions, 0) AS portions
       FROM meal_plans mp
       WHERE mp.household_id = home_of($1) AND mp.date BETWEEN $2 AND $3
         AND mp.planned_portions > mp.consumed_portions
         -- Portion d'un plat déjà cuisiné : rien à acheter
         AND mp.prep_id IS NULL AND NOT EXISTS (SELECT 1 FROM family_meals fm WHERE fm.id=mp.family_meal_id AND fm.source_prep_id IS NOT NULL)
       UNION ALL
       SELECT f.recipe_id, f.date, f.guests + COALESCE((SELECT SUM(fp.portions) FROM family_meal_profiles fp WHERE fp.family_meal_id = f.id), 0)
       FROM family_meals f
       WHERE f.household_id = home_of($1) AND f.date BETWEEN $2 AND $3 AND f.prep_id IS NULL AND f.source_prep_id IS NULL
     )
     SELECT i.id, i.name, i.category, i.unit, i.barcode, i.package_quantity, i.package_unit, COALESCE(ri.unit, 'g') AS recipe_unit,
            to_char(p.date, 'YYYY-MM-DD') AS date,
            SUM(ri.quantity * p.portions / GREATEST(r.servings, 1)) AS needed
     FROM portions p
     JOIN recipes r ON p.recipe_id = r.id
     JOIN recipe_ingredients ri ON r.id = ri.recipe_id
     JOIN ingredients i ON ri.ingredient_id = i.id
     WHERE p.portions > 0
     GROUP BY i.id, COALESCE(ri.unit, 'g'), p.date
     ORDER BY i.category, i.name, p.date`,
    // Les repas à venir avant la période réservent les lots en premier.
    [userId, today < startDate ? today : startDate, endDate]
  );
}
