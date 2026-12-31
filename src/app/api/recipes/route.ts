import { NextRequest, NextResponse } from "next/server";
import { PoolClient } from "pg";
import { nutritionFromInput } from "@/lib/recipe-input";
import { getPool, query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody } from "@/lib/api-validation";
import { recipeCreateSchema } from "@/lib/schemas";
import { escapeLike } from "@/lib/sql";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get("search")?.trim().slice(0, 100);
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const userId = authUser.id;
    const onlyUser = searchParams.get("onlyUser");

    // Index de recherche du sélecteur. La phrase et les prénoms restent sur l'appareil.
    if (searchParams.get("picker") === "1") {
      const { rows } = await query(
        `SELECT r.id, r.name, r.calories, r.servings,
          (r.is_public OR r.shared_household_id=home_of($1)) IS TRUE AS can_share,
          ARRAY(SELECT i.name FROM recipe_ingredients ri JOIN ingredients i ON i.id=ri.ingredient_id WHERE ri.recipe_id=r.id) AS foods,
          (SELECT string_agg(i.name, ' ') FROM recipe_ingredients ri
             JOIN ingredients i ON i.id=ri.ingredient_id WHERE ri.recipe_id=r.id) AS ingredient_names,
          COALESCE((SELECT AVG(rr.rating) FROM recipe_ratings rr WHERE rr.recipe_id=r.id), 0) AS avg_rating,
          EXISTS(SELECT 1 FROM recipe_favorites rf WHERE rf.recipe_id=r.id AND rf.user_id=$1) AS is_favorite
         FROM recipes r
         WHERE r.is_public OR r.created_by=$1 OR r.shared_household_id=home_of($1)
         ORDER BY r.name, r.id`, [userId]);
      return NextResponse.json(rows, { headers: { "Cache-Control": "private, no-store" } });
    }

    let result;
    if (search) {
      result = await query(
        `SELECT r.*, STRING_AGG(i.name, ', ') as ingredient_names,
         COALESCE(AVG(rr.rating), 0) as avg_rating,
         COUNT(DISTINCT rr.id) as rating_count,
         EXISTS(SELECT 1 FROM recipe_favorites rf WHERE rf.recipe_id = r.id AND rf.user_id = $1) as is_favorite
         FROM recipes r
         LEFT JOIN recipe_ingredients ri ON r.id = ri.recipe_id
         LEFT JOIN ingredients i ON ri.ingredient_id = i.id
         LEFT JOIN recipe_ratings rr ON r.id = rr.recipe_id
         WHERE (r.is_public OR r.created_by = $1 OR r.shared_household_id = home_of($1))
           AND (r.name ILIKE $2 OR i.name ILIKE $2)
         GROUP BY r.id
         ORDER BY r.name`,
        [userId, `%${escapeLike(search)}%`]
      );
    } else if (onlyUser === "true") {
      result = await query(
        `SELECT r.*, STRING_AGG(i.name, ', ') as ingredient_names,
         COALESCE(AVG(rr.rating), 0) as avg_rating,
         COUNT(DISTINCT rr.id) as rating_count,
         EXISTS(SELECT 1 FROM recipe_favorites rf WHERE rf.recipe_id = r.id AND rf.user_id = $1) as is_favorite
         FROM recipes r
         LEFT JOIN recipe_ingredients ri ON r.id = ri.recipe_id
         LEFT JOIN ingredients i ON ri.ingredient_id = i.id
         LEFT JOIN recipe_ratings rr ON r.id = rr.recipe_id
         LEFT JOIN user_recipes ur ON r.id = ur.recipe_id AND ur.user_id = $1
         WHERE r.created_by = $1 OR r.shared_household_id = home_of($1) OR (ur.user_id = $1 AND r.is_public)
         GROUP BY r.id
         ORDER BY r.name`,
        [userId]
      );
    } else {
      result = await query(
        `SELECT r.*, STRING_AGG(i.name, ', ') as ingredient_names,
         COALESCE(AVG(rr.rating), 0) as avg_rating,
         COUNT(DISTINCT rr.id) as rating_count,
         EXISTS(SELECT 1 FROM recipe_favorites rf WHERE rf.recipe_id = r.id AND rf.user_id = $1) as is_favorite
         FROM recipes r
         LEFT JOIN recipe_ingredients ri ON r.id = ri.recipe_id
         LEFT JOIN ingredients i ON ri.ingredient_id = i.id
         LEFT JOIN recipe_ratings rr ON r.id = rr.recipe_id
         WHERE r.is_public OR r.created_by = $1 OR r.shared_household_id = home_of($1)
         GROUP BY r.id
         ORDER BY r.name`,
        [userId]
      );
    }

    return NextResponse.json(result.rows);
  } catch (error) {
    console.error("GET /api/recipes error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  let client: PoolClient | undefined;
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const userId = authUser.id;
    const parsed = await parseJsonBody(request, recipeCreateSchema);
    if (parsed.response) return parsed.response;
    const {
      name, description, instructions, prep_time, cook_time,
      servings, image_url, is_public, ingredients,
    } = parsed.data;

    // Même calcul que pour le catalogue et la modification (src/lib/recipe-input.ts)
    const computed = await nutritionFromInput(ingredients);
    if (computed.response) return computed.response;
    const { nutrition } = computed;

    client = await (await getPool()).connect();
    await client.query("BEGIN");
    const { rows: recipeRows } = await client.query(
      `INSERT INTO recipes (name, description, instructions, prep_time, cook_time, servings, calories, protein, carbs, fat, image_url, is_public, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
      [
        name, description ?? null, instructions ?? null,
        prep_time ?? null, cook_time ?? null, servings ?? 1,
        nutrition.calories, nutrition.protein, nutrition.carbs, nutrition.fat,
        image_url ?? null, is_public === true, userId
      ]
    );
    const recipeId = recipeRows[0].id;

    if (ingredients.length > 0) {
      for (const ing of ingredients) {
        await client.query(
          `INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit) VALUES ($1, $2, $3, $4)`,
          [recipeId, ing.ingredient_id, ing.quantity, ing.unit || "g"]
        );
      }
    }

    await client.query(
      `INSERT INTO user_recipes (user_id, recipe_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [userId, recipeId]
    );

    const { rows } = await client.query("SELECT * FROM recipes WHERE id = $1", [recipeId]);
    await client.query("COMMIT");
    return NextResponse.json(rows[0], { status: 201 });
  } catch (error) {
    if (client) await client.query("ROLLBACK");
    console.error("POST /api/recipes error:", error);
    return NextResponse.json({ error: "Erreur lors de la création de la recette" }, { status: 500 });
  } finally {
    client?.release();
  }
}
