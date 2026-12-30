import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const authUser = await getAuthUser();
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const userId = authUser.id;
    const type = searchParams.get("type") || "all";

    const exportData: Record<string, unknown> = {};

    if (type === "all" || type === "recipes") {
      const { rows: recipes } = await query(
        `SELECT r.*, json_agg(
           json_build_object(
             'name', i.name,
             'quantity', ri.quantity,
             'unit', ri.unit,
             'calories', i.calories,
             'protein', i.protein,
             'carbs', i.carbs,
             'fat', i.fat
           )
         ) as ingredients
         FROM recipes r
         LEFT JOIN recipe_ingredients ri ON r.id = ri.recipe_id
         LEFT JOIN ingredients i ON ri.ingredient_id = i.id
         WHERE r.created_by = $1 OR r.id IN (SELECT recipe_id FROM user_recipes WHERE user_id = $1)
         GROUP BY r.id`,
        [userId]
      );
      exportData.recipes = recipes;
    }

    if (type === "all" || type === "pantry") {
      // Une ligne par lot (achat), avec sa quantité, sa date et son type ; un aliment épuisé garde sa ligne à 0
      const { rows: pantry } = await query(
        `SELECT i.name, COALESCE(l.quantity, pi.quantity) AS quantity, pi.unit,
                to_char(CASE WHEN l.id IS NULL THEN pi.expires_at ELSE l.expires_at END, 'YYYY-MM-DD') AS expires_at,
                CASE WHEN l.id IS NULL THEN pi.date_type ELSE l.date_type END AS date_type, pi.storage, i.category
         FROM pantry_items pi
         JOIN ingredients i ON pi.ingredient_id = i.id
         LEFT JOIN pantry_lots l ON l.pantry_item_id = pi.id
         WHERE pi.household_id = home_of($1)
         ORDER BY i.name, pi.storage, l.expires_at ASC NULLS LAST, l.id`,
        [userId]
      );
      exportData.pantry = pantry;
    }

    if (type === "all" || type === "meal-plans") {
      const { rows: mealPlans } = await query(
        `SELECT mp.date, mp.meal_type, mp.planned_portions, mp.consumed_portions, mp.nutrition_per_portion, r.name as recipe_name, r.calories, mp.prep_id IS NOT NULL AS from_prep
         FROM meal_plans mp
         JOIN recipes r ON mp.recipe_id = r.id
         WHERE mp.user_id = $1
         ORDER BY mp.date`,
        [userId]
      );
      exportData.meal_plans = mealPlans;
      const preps = await query(
        `SELECT to_char(p.cooked_on, 'YYYY-MM-DD') AS cooked_on, r.name AS recipe_name, p.portions, p.discarded_portions,
                p.storage, to_char(p.use_by, 'YYYY-MM-DD') AS use_by, p.nutrition_per_portion
         FROM meal_preps p JOIN recipes r ON r.id = p.recipe_id WHERE p.household_id = home_of($1) AND (p.user_id=$1 OR r.is_public OR r.shared_household_id=p.household_id) ORDER BY p.cooked_on, p.id`,
        [userId]
      );
      exportData.meal_preps = preps.rows;
    }

    if (type === "all" || type === "logs") {
      const { rows: logs } = await query(
        `SELECT * FROM legacy_daily_logs WHERE user_id = $1 ORDER BY date`,
        [userId]
      );
      exportData.legacy_daily_logs = logs;
      const confirmed = await query(
        "SELECT * FROM consumed_daily_totals WHERE user_id = $1 ORDER BY date", [userId]
      );
      exportData.daily_logs = confirmed.rows;
      const foods = await query(
        `SELECT date, meal_type, ingredient_id, name, brand, grams, unit, calories_100g, protein_100g,
          carbs_100g, fat_100g FROM food_journal WHERE user_id = $1 ORDER BY date, id`, [userId]
      );
      exportData.food_journal = foods.rows;
      const weights = await query(
        "SELECT to_char(date, 'YYYY-MM-DD') AS date, weight FROM weight_logs WHERE user_id = $1 ORDER BY date", [userId]
      );
      exportData.weight_logs = weights.rows;
      const waste = await query(
        `SELECT to_char(date, 'YYYY-MM-DD') AS date, source, reason, name, quantity, unit, grams, calories
         FROM waste_logs WHERE user_id = $1 ORDER BY date, id`, [userId]
      );
      exportData.waste_logs = waste.rows;
    }

    exportData.exported_at = new Date().toISOString();
    exportData.version = "1.5";

    return NextResponse.json(exportData);
  } catch (error) {
    console.error("GET /api/export error:", error);
    return NextResponse.json({ error: "Erreur lors de l'export" }, { status: 500 });
  }
}
