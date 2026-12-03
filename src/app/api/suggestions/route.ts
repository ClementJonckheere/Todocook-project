import { NextRequest, NextResponse } from "next/server";
import { addDays, format, parseISO } from "date-fns";
import { gramsPerUnit } from "@/lib/recipe-portions";
import { dinnerSuggestion } from "@/lib/dinner-suggestion";
import { query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { journalDate } from "@/lib/food-journal";
import { EXPIRY_SOON_DAYS } from "@/lib/expiry";
import { todayInAppTimezone } from "@/lib/timezone";

interface StockCheck {
  id: number;
  name: string;
  unit: string;
  barcode: string | null;
  recipeUnit: string;
  stockUnit: string;
  required: number;
  available: number | null;
  expiresAt: string | null;
  /** Quantité des lots à date dépassée de type inconnu */
  unverified: number | null;
}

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
    const { rows } = await query(
      `SELECT r.*, jsonb_agg(jsonb_build_object(
          'id', i.id, 'name', i.name, 'unit', i.unit, 'barcode', i.barcode,
          'required', ri.quantity / GREATEST(r.servings, 1), 'recipeUnit', ri.unit,
          'available', lots.usable, 'stockUnit', pi.unit, 'expiresAt', lots.first_usable, 'unverified', lots.unverified) ORDER BY i.name) AS ingredients
       FROM recipes r
       JOIN recipe_ingredients ri ON ri.recipe_id = r.id
       JOIN ingredients i ON i.id = ri.ingredient_id
       -- Suggestions « avec ce que vous avez » : le frais seulement (le congelé demande d'être décongelé)
       LEFT JOIN pantry_items pi ON pi.ingredient_id = i.id AND pi.user_id = $1 AND pi.storage = 'frais'
       -- Lots encore utilisables aujourd'hui (pas de date, date non dépassée, ou DDM : encore consommable) ;
       -- une DLC dépassée ne compte plus ; une date dépassée de type inconnu est signalée « à vérifier »
       LEFT JOIN LATERAL (
         SELECT sum(l.quantity) FILTER (WHERE l.expires_at IS NULL OR l.expires_at >= $5::date OR l.date_type = 'ddm') AS usable,
                min(l.expires_at) FILTER (WHERE l.expires_at >= $5::date) AS first_usable,
                sum(l.quantity) FILTER (WHERE l.expires_at < $5::date AND l.date_type IS NULL) AS unverified
         FROM pantry_lots l WHERE l.pantry_item_id = pi.id
       ) lots ON true
       WHERE (r.is_public OR r.created_by = $1)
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
    const filtered = rows.map(({ ingredients: lines, ...recipe }) => {
      // Seuls les lots utilisables comptent (voir la requête) ; un lot à date dépassée de type inconnu
      // est signalé à part (« date à vérifier »)
      const ingredients = lines as StockCheck[];
      const servings = Math.max(1, recipe.servings || 1);
      const suggestion = personalized
        ? dinnerSuggestion(recipe.calories / servings, recipe.protein / servings, profile.daily_calorie_goal, profile.daily_protein_goal)
        : { portions: 1, distance: 0 };
      const missing = ingredients.filter((food: StockCheck) => {
        const needed = food.required * suggestion.portions;
        if (food.available === null) return true;
        if (food.recipeUnit === food.stockUnit) return food.available < needed;
        const stockFactor = gramsPerUnit(food, food.stockUnit);
        const requiredFactor = gramsPerUnit(food, food.recipeUnit);
        return !stockFactor || !requiredFactor || food.available * stockFactor < needed * requiredFactor;
      }) as StockCheck[];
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
      .sort((a, b) => (personalized ? a.distance - b.distance : 0) || a.missing_count - b.missing_count || b.expiring_count - a.expiring_count);
    const total = filtered.length;
    const ingredient = ingredientId === null ? null
      : (await query<{ id: number; name: string }>("SELECT id, name FROM ingredients WHERE id = $1", [ingredientId])).rows[0] ?? null;
    return NextResponse.json({
      ingredient,
      recipes: filtered.slice(offset, offset + limit).map(({ distance, ...recipe }) => recipe),
      dinner_target: personalized ? { goal: profile.nutrition_goal, calories: Math.round(profile.daily_calorie_goal / 3),
        protein: Math.round(profile.daily_protein_goal / 3) } : null,
      total,
      hasMore: offset + limit < total,
    });
  } catch (error) {
    console.error("GET /api/suggestions error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
