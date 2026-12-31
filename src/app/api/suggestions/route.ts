import { outOfSeason } from "@/lib/season";
import { NextRequest, NextResponse } from "next/server";
import { addDays, format, parseISO } from "date-fns";
import { isMissing, stockSql, type StockCheck } from "@/lib/recipe-stock";
import { adaptedDinnerTarget, canAdaptToDay, dinnerSuggestionFor, type DaySoFar } from "@/lib/dinner-suggestion";
import type { MealType } from "@/lib/food-journal";
import { query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { journalDate } from "@/lib/food-journal";
import { EXPIRY_SOON_DAYS } from "@/lib/expiry";
import { todayInAppTimezone } from "@/lib/timezone";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const userId = authUser.id;
    const maxMissing = searchParams.get("maxMissing") === "all" ? Infinity : Math.min(Math.max(parseInt(searchParams.get("maxMissing") || "0") || 0, 0), 20);
    const offset = Math.max(parseInt(searchParams.get("offset") || "0") || 0, 0);
    const limit = 10;

    const dinner = searchParams.get("personalize") === "dinner";
    // « Une recette avec… » depuis le garde-manger : seulement les recettes qui utilisent cet aliment
    const rawIngredient = searchParams.get("ingredient");
    const ingredientId = rawIngredient === null ? null : Number(rawIngredient);
    if (ingredientId !== null && (!Number.isSafeInteger(ingredientId) || ingredientId < 1)) {
      return NextResponse.json({ error: "Aliment invalide." }, { status: 400 });
    }
    const rawMinutes = searchParams.get("maxMinutes");
    const minutes = rawMinutes === null ? null : Number(rawMinutes);
    if (minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440)) {
      return NextResponse.json({ error: "Durée invalide." }, { status: 400 });
    }
    // Date locale du client (son fuseau), pour repérer les aliments qui expirent bientôt
    const rawToday = searchParams.get("today");
    if (rawToday !== null && !journalDate(rawToday)) return NextResponse.json({ error: "Date invalide." }, { status: 400 });
    const today = rawToday ?? todayInAppTimezone();
    const soonLimit = format(addDays(parseISO(today), EXPIRY_SOON_DAYS), "yyyy-MM-dd");
    const profile = dinner
      ? (await query("SELECT age, nutrition_goal, daily_calorie_goal, daily_protein_goal FROM users WHERE id = $1", [userId])).rows[0]
      : null;
    const personalized = profile?.age >= 18 && profile.daily_calorie_goal > 0 && profile.daily_protein_goal > 0;
    // « Adapter à ma journée » : le dîner part de ce qui reste après les repas déjà notés aujourd'hui
    const adapt = searchParams.get("adapt") === "day";
    const rawHour = searchParams.get("hour");
    const hour = rawHour === null ? null : Number(rawHour);
    if (hour !== null && (!Number.isInteger(hour) || hour < 0 || hour > 23)) {
      return NextResponse.json({ error: "Heure invalide." }, { status: 400 });
    }
    let daySoFar: DaySoFar | null = null;
    if (personalized) {
      const [totals, meals] = await Promise.all([
        query<{ calories: number | null; protein: number | null }>("SELECT calories, protein FROM consumed_daily_totals WHERE user_id = $1 AND date = $2", [userId, today]),
        query<{ meal_type: MealType }>(
          `SELECT meal_type FROM food_journal WHERE user_id = $1 AND date = $2
           UNION SELECT meal_type FROM meal_plans WHERE user_id = $1 AND date = $2 AND consumed_portions > 0`, [userId, today]
        ),
      ]);
      daySoFar = {
        calories: Number(totals.rows[0]?.calories ?? 0),
        protein: Number(totals.rows[0]?.protein ?? 0),
        meals: meals.rows.map((row) => row.meal_type),
      };
    }
    const canAdapt = daySoFar !== null && canAdaptToDay(daySoFar);
    const adapted = personalized && adapt && canAdapt && daySoFar
      ? adaptedDinnerTarget(profile.daily_calorie_goal, profile.daily_protein_goal, daySoFar, hour)
      : null;
    const target = personalized
      ? adapted ?? { calories: profile.daily_calorie_goal / 3, protein: profile.daily_protein_goal / 3 }
      : null;
    // Lots du frais encore utilisables aujourd'hui : même calcul que les recommandations IA
    const stock = stockSql("$1", "$5");
    const { rows } = await query(
      `SELECT r.*, ${stock.column} AS ingredients
       FROM recipes r
       ${stock.joins}
       WHERE (r.is_public OR r.created_by = $1 OR r.shared_household_id = home_of($1))
         AND ($2::integer IS NULL OR (r.prep_time >= 0 AND r.cook_time >= 0 AND r.prep_time + r.cook_time <= $2))
         AND (NOT $3::boolean OR NOT EXISTS (
           SELECT 1 FROM recipe_ingredients line
           JOIN dinner_exclusions x ON x.ingredient_id = line.ingredient_id AND x.user_id = $1
           WHERE line.recipe_id = r.id
         ))
         AND ($4::integer IS NULL OR EXISTS (
           SELECT 1 FROM recipe_ingredients line WHERE line.recipe_id = r.id AND line.ingredient_id = $4
         ))
       GROUP BY r.id ORDER BY r.id`,
      [userId, minutes, dinner, ingredientId, today]
    );
    const rescue = searchParams.get("antiGaspi")==="1";
    const filtered = rows.filter(row => (ingredientId !== null && !rescue) ||
      !outOfSeason((row.ingredients as StockCheck[]).map(food => food.name), today).length).map(({ ingredients: lines, ...recipe }) => {
      // Seuls les lots utilisables comptent (voir la requête) ; un lot à date dépassée de type inconnu
      // est signalé à part (« date à vérifier »)
      const ingredients = lines as StockCheck[];
      const servings = Math.max(1, recipe.servings || 1);
      const suggestion = target
        ? dinnerSuggestionFor(recipe.calories / servings, recipe.protein / servings, target)
        : { portions: 1, distance: 0 };
      const missing = ingredients.filter((food) => isMissing(food, suggestion.portions));
      // Aliments en stock à consommer bientôt (pas ceux déjà périmés : on ne pousse pas à les cuisiner)
      const expiring = (ingredients as StockCheck[]).filter((food) =>
        food.available !== null && food.available > 0 && food.expiresAt !== null && food.expiresAt >= today && food.expiresAt <= soonLimit);
      const dinnerIngredients = dinner ? ingredients.map((food: StockCheck) => ({
        id: food.id, name: food.name, quantity: food.required * suggestion.portions, unit: food.recipeUnit,
      })) : undefined;
      return { ...recipe, dinner_ingredients: dinnerIngredients, suggested_portions: suggestion.portions, distance: suggestion.distance, total_ingredients: ingredients.length, missing_count: missing.length,
        missing_ingredient_ids: missing.map(food => food.id),
        missing_ingredient_names: missing.map(food => food.name),
        expiring_count: expiring.length,
        // « Date à vérifier » : aliment manquant alors qu'un lot à date dépassée, de type inconnu, est en stock
        unverified_ingredient_names: missing.filter((food) => Number(food.unverified) > 0).map((food) => food.name),
        expiring_ingredient_names: expiring.map(food => food.name) };
    }).filter(recipe => recipe.missing_count <= maxMissing)
      .sort((a, b) => (rescue ? a.missing_count-b.missing_count || b.expiring_count-a.expiring_count : 0) || (personalized ? a.distance - b.distance : 0) || a.missing_count - b.missing_count || b.expiring_count - a.expiring_count);
    const total = filtered.length;
    const ingredient = ingredientId === null ? null
      : (await query<{ id: number; name: string }>("SELECT id, name FROM ingredients WHERE id = $1", [ingredientId])).rows[0] ?? null;
    return NextResponse.json({
      ingredient,
      recipes: filtered.slice(offset, offset + limit).map(({ distance, ...recipe }) => recipe),
      dinner_target: target && daySoFar ? {
        goal: profile.nutrition_goal,
        calories: Math.round(target.calories),
        protein: Math.round(target.protein),
        /** « third » : un tiers des cibles du jour ; « day » : adapté aux repas déjà notés */
        mode: adapted ? "day" : "third",
        can_adapt: canAdapt,
        day: { calories: Math.round(daySoFar.calories), protein: Math.round(daySoFar.protein), remaining: Math.round(profile.daily_calorie_goal - daySoFar.calories) },
        ...(adapted ? { reserved_lunch: adapted.reserved_lunch, bounded: adapted.bounded } : {}),
      } : null,
      total,
      hasMore: offset + limit < total,
    });
  } catch (error) {
    console.error("GET /api/suggestions error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
