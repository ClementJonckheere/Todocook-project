import { NextRequest, NextResponse } from "next/server";
import { outOfSeason } from "@/lib/season";
import { addDays, format, parseISO } from "date-fns";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { query } from "@/lib/db";
import { journalDate, type MealType } from "@/lib/food-journal";
import { EXPIRY_SOON_DAYS } from "@/lib/expiry";
import { todayInAppTimezone } from "@/lib/timezone";
import { isMissing, stockSql, type StockCheck } from "@/lib/recipe-stock";
import { dinnerSuggestionFor } from "@/lib/dinner-suggestion";
import {
  eatNowFoods, eatNowTarget, journalUnitOf, mealForHour, stockInJournalUnit, type EatNowCandidate, type EatNowTarget,
} from "@/lib/eat-now";

export const dynamic = "force-dynamic";

/** Recettes proposées pour un repas principal : faisables tout de suite, à la portion qui tient dans la part visée. */
const RECIPE_LIMIT = 3;
/** Aliments déjà mangés : saisies des 90 derniers jours */
const HISTORY_DAYS = 90;

interface CandidateRow {
  ingredient_id: number;
  name: string;
  brand: string | null;
  catalog_unit: string;
  barcode: string | null;
  package_unit: string | null;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  journal_unit: string;
  times: string;
  times_now: string;
  usual: number;
  stock_unit: string;
  usable: string | null;
  first_usable: string | null;
}

/**
 * « Que puis-je manger maintenant ? » : part visée pour le moment de la journée (selon ce qui est déjà noté),
 * aliments du garde-manger que l'utilisateur mange d'habitude, à une portion qui y tient, et, pour un repas,
 * quelques recettes faisables sans rien acheter.
 * `today` et `hour` : date et heure locales du client.
 */
export async function GET(request: NextRequest) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const { searchParams } = new URL(request.url);
  const rawToday = searchParams.get("today");
  if (rawToday !== null && !journalDate(rawToday)) return NextResponse.json({ error: "Date invalide." }, { status: 400 });
  const today = rawToday ?? todayInAppTimezone();
  const rawHour = searchParams.get("hour");
  const hour = rawHour === null ? 12 : Number(rawHour);
  if (!Number.isInteger(hour) || hour < 0 || hour > 23) return NextResponse.json({ error: "Heure invalide." }, { status: 400 });
  const soonLimit = format(addDays(parseISO(today), EXPIRY_SOON_DAYS), "yyyy-MM-dd");

  const [profile, totals, meals, snack] = await Promise.all([
    query<{ age: number | null; daily_calorie_goal: number | null; daily_protein_goal: number | null }>(
      "SELECT age, daily_calorie_goal, daily_protein_goal FROM users WHERE id = $1", [user.id]),
    query<{ calories: number | null; protein: number | null }>(
      "SELECT calories, protein FROM consumed_daily_totals WHERE user_id = $1 AND date = $2", [user.id, today]),
    query<{ meal_type: MealType }>(
      `SELECT meal_type FROM food_journal WHERE user_id = $1 AND date = $2
       UNION SELECT meal_type FROM meal_plans WHERE user_id = $1 AND date = $2 AND consumed_portions > 0`, [user.id, today]),
    // Déjà noté en collation aujourd'hui (journal et repas prévus mangés)
    query<{ calories: number | null; protein: number | null }>(
      `SELECT sum(calories) AS calories, sum(protein) AS protein FROM (
         SELECT calories_100g * grams / 100 AS calories, protein_100g * grams / 100 AS protein
         FROM food_journal WHERE user_id = $1 AND date = $2 AND meal_type = 'collation'
         UNION ALL
         SELECT consumed_portions * (nutrition_per_portion->>'calories')::float8, consumed_portions * (nutrition_per_portion->>'protein')::float8
         FROM meal_plans WHERE user_id = $1 AND date = $2 AND meal_type = 'collation' AND consumed_portions > 0
       ) eaten`, [user.id, today]),
  ]);
  const goals = profile.rows[0];
  const personalized = !!goals && Number(goals.age) >= 18 && Number(goals.daily_calorie_goal) > 0 && Number(goals.daily_protein_goal) > 0;
  const day = {
    calories: Number(totals.rows[0]?.calories ?? 0),
    protein: Number(totals.rows[0]?.protein ?? 0),
    meals: meals.rows.map((row) => row.meal_type),
    snack: { calories: Number(snack.rows[0]?.calories ?? 0), protein: Number(snack.rows[0]?.protein ?? 0) },
  };
  const target: EatNowTarget | null = personalized
    ? eatNowTarget({ calories: Number(goals.daily_calorie_goal), protein: Number(goals.daily_protein_goal) }, day, hour)
    : null;
  // Sans objectifs : le repas de l'heure, ou une collation s'il est déjà noté
  const moment: MealType = target?.moment
    ?? (mealForHour(hour) !== "collation" && day.meals.includes(mealForHour(hour)) ? "collation" : mealForHour(hour));

  // Aliments déjà mangés (saisies récentes) et en stock au frais, à une date encore bonne
  const { rows } = await query<CandidateRow>(
    `WITH history AS (
       SELECT ingredient_id, unit, count(*) AS times, count(*) FILTER (WHERE meal_type = $3) AS times_now,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY grams) AS usual
       FROM food_journal
       WHERE user_id = $1 AND ingredient_id IS NOT NULL AND date <= $2::date AND date > $2::date - $4::integer
       GROUP BY ingredient_id, unit
     )
     SELECT i.id AS ingredient_id, i.name, i.brand, i.unit AS catalog_unit, i.barcode, i.package_unit,
            i.calories, i.protein, i.carbs, i.fat, h.unit AS journal_unit, h.times, h.times_now, h.usual,
            pi.unit AS stock_unit, lots.usable, lots.first_usable
     FROM history h
     JOIN ingredients i ON i.id = h.ingredient_id
     JOIN pantry_items pi ON pi.ingredient_id = i.id AND pi.household_id = home_of($1) AND pi.storage = 'frais' AND pi.quantity > 0
     JOIN LATERAL (
       SELECT sum(l.quantity) FILTER (WHERE l.expires_at IS NULL OR l.expires_at >= $2::date OR l.date_type = 'ddm') AS usable,
              min(l.expires_at) FILTER (WHERE l.expires_at >= $2::date) AS first_usable
       FROM pantry_lots l WHERE l.pantry_item_id = pi.id
     ) lots ON true
     WHERE i.calories IS NOT NULL AND i.protein IS NOT NULL AND i.carbs IS NOT NULL AND i.fat IS NOT NULL
       AND lots.usable > 0`,
    [user.id, today, moment, HISTORY_DAYS]
  );
  const candidates: EatNowCandidate[] = rows.flatMap((row) => {
    const unit = journalUnitOf(row.package_unit);
    // Saisies dans une autre unité (avant les boissons en ml) : portion habituelle inconnue
    if (row.journal_unit !== unit) return [];
    const available = stockInJournalUnit({ name: row.name, unit: row.catalog_unit, barcode: row.barcode }, Number(row.usable), row.stock_unit, unit);
    if (available === null || !(available > 0)) return [];
    return [{
      ingredient_id: row.ingredient_id, name: row.name, brand: row.brand, unit, package_unit: row.package_unit,
      calories: Number(row.calories), protein: Number(row.protein), carbs: Number(row.carbs), fat: Number(row.fat),
      usual: Number(row.usual), times: Number(row.times), times_now: Number(row.times_now), available,
      expires_at: row.first_usable,
    }];
  });
  // Un même aliment en g et en ml (cas rare) : une seule proposition
  const seen = new Set<number>();
  const foods = eatNowFoods(candidates.filter((food) => !seen.has(food.ingredient_id) && seen.add(food.ingredient_id)), target, soonLimit);

  // Recettes faisables tout de suite, pour un déjeuner ou un dîner à préparer
  let recipes: { id: number; name: string; portions: number; kcal: number; protein: number; minutes: number | null }[] = [];
  if (target && target.calories > 0 && (moment === "dejeuner" || moment === "diner")) {
    const stock = stockSql("$1", "$2");
    const { rows: recipeRows } = await query<{ id: number; name: string; servings: number; calories: number; protein: number; prep_time: number | null; cook_time: number | null; ingredients: StockCheck[] }>(
      `SELECT r.id, r.name, r.servings, r.calories, r.protein, r.prep_time, r.cook_time, ${stock.column} AS ingredients
       FROM recipes r ${stock.joins}
       WHERE (r.is_public OR r.created_by = $1 OR r.shared_household_id = home_of($1)) AND r.calories > 0
       GROUP BY r.id`,
      [user.id, today]
    );
    recipes = recipeRows.flatMap((recipe) => {
      if (outOfSeason(recipe.ingredients.map(food => food.name), today).length) return [];
      const servings = Math.max(1, recipe.servings || 1);
      const perPortion = { calories: Number(recipe.calories) / servings, protein: Number(recipe.protein) / servings };
      const fit = dinnerSuggestionFor(perPortion.calories, perPortion.protein, target);
      if (!Number.isFinite(fit.distance) || perPortion.calories * fit.portions > target.calories * 1.3) return [];
      if (recipe.ingredients.some((food) => isMissing(food, fit.portions))) return [];
      const minutes = recipe.prep_time !== null && recipe.cook_time !== null && recipe.prep_time >= 0 && recipe.cook_time >= 0
        ? recipe.prep_time + recipe.cook_time : null;
      return [{
        id: recipe.id, name: recipe.name, portions: fit.portions, distance: fit.distance,
        kcal: Math.round(perPortion.calories * fit.portions), protein: Math.round(perPortion.protein * fit.portions), minutes,
      }];
    }).sort((a, b) => a.distance - b.distance).slice(0, RECIPE_LIMIT).map(({ distance: _distance, ...recipe }) => recipe);
  }

  return NextResponse.json({
    moment,
    target: target ? {
      calories: target.calories,
      protein: target.protein,
      protein_short: target.protein_short,
      upcoming: target.upcoming,
    } : null,
    day: personalized ? {
      calories: Math.round(day.calories),
      protein: Math.round(day.protein),
      goal_calories: Number(goals.daily_calorie_goal),
      goal_protein: Number(goals.daily_protein_goal),
      remaining_calories: Math.round(target!.remaining.calories),
      remaining_protein: Math.round(target!.remaining.protein),
    } : null,
    foods: foods.map((food) => ({
      ingredient_id: food.ingredient_id, name: food.name, brand: food.brand, unit: food.unit, package_unit: food.package_unit,
      calories: food.calories, protein: food.protein, carbs: food.carbs, fat: food.fat,
      amount: food.amount, kcal: food.kcal, protein_g: food.protein_g, usual: food.usual,
      available: Math.round(food.available * 10) / 10, expires_at: food.expires_at, expiring: food.expiring, reduced: food.reduced,
    })),
    recipes,
  });
}
