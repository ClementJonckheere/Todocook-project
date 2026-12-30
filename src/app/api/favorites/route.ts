import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { canAccessRecipe, RECIPE_NOT_FOUND } from "@/lib/recipe-access";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { favoriteDeleteQuerySchema, favoriteSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const authUser = await getAuthUser();
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const userId = authUser.id;

    const { rows } = await query(
      `SELECT r.*, STRING_AGG(DISTINCT i.name, ', ') as ingredient_names,
       COALESCE(AVG(rr.rating), 0) as avg_rating,
       COUNT(DISTINCT rr.id) as rating_count
       FROM recipe_favorites rf
       JOIN recipes r ON rf.recipe_id = r.id
       LEFT JOIN recipe_ingredients ri ON r.id = ri.recipe_id
       LEFT JOIN ingredients i ON ri.ingredient_id = i.id
       LEFT JOIN recipe_ratings rr ON r.id = rr.recipe_id
       WHERE rf.user_id = $1 AND (r.is_public OR r.created_by = $1 OR r.shared_household_id = home_of($1))
       GROUP BY r.id, rf.created_at
       ORDER BY rf.created_at DESC`,
      [userId]
    );

    return NextResponse.json(rows);
  } catch (error) {
    console.error("GET /api/favorites error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const authUser = await getAuthUser();
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const userId = authUser.id;
    const parsed = await parseJsonBody(request, favoriteSchema);
    if (parsed.response) return parsed.response;
    const { recipe_id } = parsed.data;

    if (!(await canAccessRecipe(recipe_id, userId))) {
      return NextResponse.json(RECIPE_NOT_FOUND, { status: 404 });
    }

    await query(
      `INSERT INTO recipe_favorites (user_id, recipe_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [userId, recipe_id]
    );

    return NextResponse.json({ success: true }, { status: 201 });
  } catch (error) {
    console.error("POST /api/favorites error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const authUser = await getAuthUser();
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const userId = authUser.id;
    const parsed = parseQuery(request, favoriteDeleteQuerySchema);
    if (parsed.response) return parsed.response;
    const { recipeId } = parsed.data;

    await query(
      `DELETE FROM recipe_favorites WHERE user_id = $1 AND recipe_id = $2`,
      [userId, recipeId]
    );

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("DELETE /api/favorites error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
