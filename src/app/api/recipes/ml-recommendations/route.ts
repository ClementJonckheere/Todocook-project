import { NextRequest, NextResponse } from "next/server";
import { getPool, query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody } from "@/lib/api-validation";
import { similarRecipesSchema } from "@/lib/schemas";
import { buildRecommenderForUser } from "@/lib/ml-recommender";
import { canAccessRecipe, RECIPE_NOT_FOUND } from "@/lib/recipe-access";
import { isMissing, stockByRecipe } from "@/lib/recipe-stock";
import { journalDate } from "@/lib/food-journal";
import { todayInAppTimezone } from "@/lib/timezone";

export const dynamic = "force-dynamic";

interface Recipe {
  id: number;
  name: string;
  description: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  prep_time: number;
  cook_time: number;
  servings: number;
  image_url: string;
  ingredient_ids: number[];
}

interface Ingredient {
  id: number;
  name: string;
  category: string;
}

/**
 * ML-Powered Recipe Recommendations API
 *
 * Uses TF-IDF and cosine similarity for ingredient matching,
 * combined with learned user preferences.
 *
 * Query params:
 * - maxMissing: max missing ingredients (default: 3)
 * - limit: number of results (default: 10)
 * - mealType: 'light' | 'balanced' | 'hearty'
 * - highProtein: prioritize protein-rich recipes
 * - includeSuggestions: include ingredient purchase suggestions
 */
export async function GET(request: NextRequest) {
  try {
    const authUser = await getAuthUser();
    if (!authUser) {
      return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    }
    const userId = authUser.id;

    const { searchParams } = new URL(request.url);
    const maxMissing = Math.min(
      Math.max(parseInt(searchParams.get("maxMissing") || "3") || 0, 0),
      10
    );
    const limit = Math.min(
      Math.max(parseInt(searchParams.get("limit") || "10") || 10, 1),
      50
    );
    const mealType = searchParams.get("mealType") as
      | "light"
      | "balanced"
      | "hearty"
      | null;
    const highProtein = searchParams.get("highProtein") === "true";
    const includeSuggestions = searchParams.get("includeSuggestions") === "true";

    // Modèle construit pour cet utilisateur uniquement (recettes publiques + les siennes)
    const recommender = await buildRecommenderForUser(await getPool(), userId);

    // Date locale du client (son fuseau) : un lot dont la DLC est dépassée ne compte plus
    const rawToday = searchParams.get("today");
    if (rawToday !== null && !journalDate(rawToday)) {
      return NextResponse.json({ error: "Date invalide." }, { status: 400 });
    }
    const today = rawToday ?? todayInAppTimezone();

    // Même calcul que les Suggestions : quantités, unités et lots utilisables du frais.
    // Un ingrédient en quantité insuffisante ou dont le seul lot est périmé est manquant.
    const stock = await stockByRecipe(userId, today);
    const missingByRecipe = new Map<number, number[]>();
    for (const [recipeId, lines] of stock) {
      missingByRecipe.set(recipeId, Array.from(new Set(lines.filter((food) => isMissing(food)).map((food) => food.id))));
    }
    // Disponibles pour le rapprochement des recettes : en stock et utilisables aujourd'hui
    const availableIngredients = Array.from(new Set(
      Array.from(stock.values()).flat().filter((food) => Number(food.available) > 0).map((food) => food.id)
    ));

    // Get user's nutritional goals
    const { rows: userRows } = await query(
      `SELECT daily_calorie_goal, daily_protein_goal, daily_carbs_goal, daily_fat_goal
       FROM users WHERE id = $1`,
      [userId]
    );
    const user = userRows[0] || {
      daily_calorie_goal: 2000,
      daily_protein_goal: 50,
      daily_carbs_goal: 250,
      daily_fat_goal: 70,
    };

    // Learn user preferences from history
    const { rows: ratings } = await query(
      "SELECT recipe_id, rating FROM recipe_ratings WHERE user_id = $1",
      [userId]
    );
    const { rows: favorites } = await query(
      "SELECT recipe_id FROM recipe_favorites WHERE user_id = $1",
      [userId]
    );
    const { rows: mealPlans } = await query(
      "SELECT recipe_id FROM meal_plans WHERE user_id = $1 ORDER BY date DESC LIMIT 50",
      [userId]
    );

    const userPreferences = recommender.learnUserPreferences(
      ratings,
      favorites,
      mealPlans
    );

    // Get recommendations
    const recommendations = recommender.recommend(
      availableIngredients,
      userPreferences,
      {
        calories: user.daily_calorie_goal,
        protein: user.daily_protein_goal,
        carbs: user.daily_carbs_goal,
        fat: user.daily_fat_goal,
      },
      {
        maxMissing,
        limit,
        mealType: mealType || undefined,
        highProtein,
        missingByRecipe,
      }
    );

    // Fetch missing ingredient names
    const allMissingIds = Array.from(
      new Set(recommendations.flatMap((r) => r.missingIngredients))
    );
    const ingredientNameMap = new Map<number, string>();

    if (allMissingIds.length > 0) {
      const { rows: ingredientRows } = await query(
        "SELECT id, name FROM ingredients WHERE id = ANY($1)",
        [allMissingIds]
      );
      for (const row of ingredientRows) {
        ingredientNameMap.set(row.id, row.name);
      }
    }

    // Format response
    const formattedRecommendations = recommendations.map((rec) => ({
      id: rec.recipe.id,
      name: rec.recipe.name,
      description: rec.recipe.description,
      calories: Math.round(rec.recipe.calories / rec.recipe.servings),
      protein: Math.round((rec.recipe.protein / rec.recipe.servings) * 10) / 10,
      carbs: Math.round((rec.recipe.carbs / rec.recipe.servings) * 10) / 10,
      fat: Math.round((rec.recipe.fat / rec.recipe.servings) * 10) / 10,
      prep_time: rec.recipe.prep_time,
      cook_time: rec.recipe.cook_time,
      servings: rec.recipe.servings,
      scores: {
        total: rec.totalScore,
        ingredientMatch: rec.ingredientMatchScore,
        preference: rec.preferenceScore,
        nutrition: rec.nutritionScore,
        confidence: rec.confidence,
      },
      missingIngredients: rec.missingIngredients.map((id) => ({
        id,
        name: ingredientNameMap.get(id) || "Inconnu",
      })),
      missingCount: rec.missingIngredients.length,
    }));

    // Get ingredient suggestions if requested
    let ingredientSuggestions: any[] = [];
    if (includeSuggestions) {
      const suggestions = recommender.suggestIngredientsToBuy(
        availableIngredients,
        2,
        missingByRecipe
      );
      ingredientSuggestions = suggestions.slice(0, 10).map((s) => ({
        id: s.ingredient.id,
        name: s.ingredient.name,
        category: s.ingredient.category,
        enablesRecipes: s.enablesRecipes,
      }));
    }

    // Calculate stats
    const stats = {
      totalRecommendations: recommendations.length,
      averageScore:
        recommendations.length > 0
          ? Math.round(
              recommendations.reduce((sum, r) => sum + r.totalScore, 0) /
                recommendations.length
            )
          : 0,
      perfectMatches: recommendations.filter(
        (r) => r.missingIngredients.length === 0
      ).length,
      averageConfidence:
        recommendations.length > 0
          ? Math.round(
              (recommendations.reduce((sum, r) => sum + r.confidence, 0) /
                recommendations.length) *
                100
            )
          : 0,
      userGoals: {
        daily_calories: user.daily_calorie_goal,
        daily_protein: user.daily_protein_goal,
        per_meal_calories: Math.round(user.daily_calorie_goal / 3),
        per_meal_protein: Math.round(user.daily_protein_goal / 3),
      },
      preferencesLearned: {
        hasRatings: ratings.length > 0,
        hasFavorites: favorites.length > 0,
        hasMealHistory: mealPlans.length > 0,
        totalDataPoints: ratings.length + favorites.length + mealPlans.length,
      },
    };

    return NextResponse.json({
      recipes: formattedRecommendations,
      stats,
      ingredientSuggestions: includeSuggestions ? ingredientSuggestions : undefined,
      filters: {
        maxMissing,
        mealType,
        highProtein,
      },
    });
  } catch (error) {
    console.error("GET /api/recipes/ml-recommendations error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

/**
 * Find similar recipes to a given recipe
 */
export async function POST(request: NextRequest) {
  try {
    const authUser = await getAuthUser();
    if (!authUser) {
      return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    }
    const userId = authUser.id;

    const parsed = await parseJsonBody(request, similarRecipesSchema);
    if (parsed.response) return parsed.response;
    const { recipeId } = parsed.data;
    const limit = parsed.data.limit ?? 5;

    // Recette de départ invisible pour cet utilisateur : 404, sans révéler son existence
    if (!(await canAccessRecipe(recipeId, userId))) {
      return NextResponse.json(RECIPE_NOT_FOUND, { status: 404 });
    }

    const recommender = await buildRecommenderForUser(await getPool(), userId);

    const similarRecipes = recommender.findSimilarRecipes(
      recipeId,
      Math.min(limit, 20)
    );

    const formattedRecipes = similarRecipes.map((recipe) => ({
      id: recipe.id,
      name: recipe.name,
      description: recipe.description,
      calories: Math.round(recipe.calories / recipe.servings),
      protein: Math.round((recipe.protein / recipe.servings) * 10) / 10,
      prep_time: recipe.prep_time,
      cook_time: recipe.cook_time,
    }));

    return NextResponse.json({
      similarRecipes: formattedRecipes,
      baseRecipeId: recipeId,
    });
  } catch (error) {
    console.error("POST /api/recipes/ml-recommendations error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
