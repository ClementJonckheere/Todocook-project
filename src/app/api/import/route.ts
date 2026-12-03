import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { getPool } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody } from "@/lib/api-validation";
import { IMPORT_MAX_BYTES, importSchema } from "@/lib/schemas";
import { checkRateLimit, tooManyRequests } from "@/lib/rate-limit";
import { computeRecipeNutrition } from "@/lib/recipe-nutrition";

export const dynamic = "force-dynamic";

/**
 * Importe les recettes d'un fichier d'export TodoCook (les autres sections sont ignorées).
 * - validation complète et limites (2 Mo, 200 recettes, 100 ingrédients par recette) ;
 * - tout ou rien : une seule transaction ;
 * - les ingrédients sont rapprochés du catalogue par nom exact (sans tenir compte de la casse) ;
 *   ceux qui n'existent pas sont listés dans la réponse ;
 * - une recette déjà IMPORTÉE sous le même nom n'est pas recréée (réimporter le même fichier ne crée
 *   pas de doublons) ; elle est COMPLÉTÉE avec les ingrédients du fichier devenus disponibles dans le
 *   catalogue depuis, si tous ses ingrédients actuels figurent aussi dans le fichier, puis ses valeurs
 *   nutritionnelles sont recalculées ;
 * - une recette PERSONNELLE homonyme (créée à la main) n'est jamais modifiée : elle est listée dans
 *   `homonyms`, et l'utilisateur peut réimporter avec `homonyms: "copy"` pour obtenir une copie
 *   « Nom (importée) ».
 */
export async function POST(request: Request) {
  const authUser = await getAuthUser();
  if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const userId = authUser.id;

  const limit = checkRateLimit(`import:user:${userId}`, 10, 60 * 60 * 1000);
  if (!limit.allowed) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = await parseJsonBody(request, importSchema, IMPORT_MAX_BYTES);
  if (parsed.response) return parsed.response;
  const { recipes, homonyms: homonymChoice = "skip" } = parsed.data;

  let client: PoolClient | undefined;
  try {
    client = await (await getPool()).connect();
    await client.query("BEGIN");

    const { rows: existingRows } = await client.query<{ name: string; id: number; imported: boolean; ingredient_ids: number[] }>(
      `SELECT DISTINCT ON (lower(r.name)) lower(r.name) AS name, r.id, r.imported,
         COALESCE(array_agg(ri.ingredient_id) FILTER (WHERE ri.ingredient_id IS NOT NULL), '{}') AS ingredient_ids
       FROM recipes r LEFT JOIN recipe_ingredients ri ON ri.recipe_id = r.id
       WHERE r.created_by = $1
       GROUP BY r.id
       ORDER BY lower(r.name), r.id`,
      [userId]
    );
    const existing = new Map(existingRows.map((row) => [row.name, { id: row.id, imported: row.imported, ingredientIds: new Set(row.ingredient_ids) }]));
    const homonyms = new Set<string>();
    const unmatched = new Set<string>();
    const ingredientIds = new Map<string, number | null>();
    let imported = 0;
    let skipped = 0;
    let completed = 0;

    const resolveIngredient = async (name: string): Promise<number | null> => {
      const nameKey = name.toLowerCase();
      if (!ingredientIds.has(nameKey)) {
        // Nom exact (et non ILIKE : « % » ou « _ » dans un nom ne doivent pas servir de jokers),
        // en privilégiant l'ingrédient générique plutôt qu'un produit de marque scanné
        const { rows } = await client!.query<{ id: number }>(
          "SELECT id FROM ingredients WHERE lower(name) = $1 ORDER BY (barcode IS NULL) DESC, id LIMIT 1",
          [nameKey]
        );
        ingredientIds.set(nameKey, rows[0]?.id ?? null);
      }
      const ingredientId = ingredientIds.get(nameKey) ?? null;
      if (!ingredientId) unmatched.add(name);
      return ingredientId;
    };

    const addIngredient = (recipeId: number, ingredientId: number, quantity?: number, unit?: string) =>
      client!.query(
        `INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit)
         VALUES ($1, $2, $3, $4) ON CONFLICT (recipe_id, ingredient_id) DO NOTHING`,
        [recipeId, ingredientId, quantity ?? 100, unit ?? "g"]
      );

    // Valeurs nutritionnelles recalculées depuis le catalogue, comme pour une recette créée dans l'app
    // (inchangées si un ingrédient a des valeurs inconnues ou une quantité non convertible)
    const recomputeNutrition = async (recipeId: number) => {
      const { rows } = await client!.query(
        `SELECT i.name, i.unit AS catalog_unit, i.barcode, i.calories, i.protein, i.carbs, i.fat, ri.quantity, ri.unit
         FROM recipe_ingredients ri JOIN ingredients i ON i.id = ri.ingredient_id WHERE ri.recipe_id = $1`,
        [recipeId]
      );
      const nutrition = computeRecipeNutrition(rows.map((row) => ({
        ingredient: { name: row.name, unit: row.catalog_unit, barcode: row.barcode, calories: row.calories, protein: row.protein, carbs: row.carbs, fat: row.fat },
        quantity: Number(row.quantity),
        unit: row.unit || "g",
      })));
      if (nutrition) {
        await client!.query("UPDATE recipes SET calories = $1, protein = $2, carbs = $3, fat = $4 WHERE id = $5",
          [nutrition.calories, nutrition.protein, nutrition.carbs, nutrition.fat, recipeId]);
      }
    };

    for (const recipe of recipes) {
      let name = recipe.name;
      let current = existing.get(name.toLowerCase());
      if (current && !current.imported) {
        // Recette personnelle du même nom : jamais modifiée ; copie seulement si l'utilisateur l'a demandé
        if (homonymChoice !== "copy") {
          homonyms.add(recipe.name);
          continue;
        }
        name = `${recipe.name} (importée)`;
        current = existing.get(name.toLowerCase());
        if (current && !current.imported) {
          homonyms.add(recipe.name);
          continue;
        }
      }
      const key = name.toLowerCase();
      if (current) {
        // Recette déjà présente : la compléter avec les ingrédients désormais connus du catalogue
        const resolved = new Map<number, { quantity?: number; unit?: string }>();
        for (const ingredient of recipe.ingredients) {
          const ingredientId = await resolveIngredient(ingredient.name);
          if (ingredientId && !resolved.has(ingredientId)) resolved.set(ingredientId, ingredient);
        }
        const sameRecipe = [...current.ingredientIds].every((ingredientId) => resolved.has(ingredientId));
        const missing = [...resolved.keys()].filter((ingredientId) => !current.ingredientIds.has(ingredientId));
        if (sameRecipe && missing.length > 0) {
          for (const ingredientId of missing) {
            const line = resolved.get(ingredientId)!;
            await addIngredient(current.id, ingredientId, line.quantity, line.unit);
            current.ingredientIds.add(ingredientId);
          }
          await recomputeNutrition(current.id);
          completed++;
        } else {
          skipped++;
        }
        continue;
      }

      const { rows: recipeRows } = await client.query<{ id: number }>(
        `INSERT INTO recipes (name, description, instructions, prep_time, cook_time, servings,
           calories, protein, carbs, fat, is_public, created_by, imported)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, false, $11, true) RETURNING id`,
        [
          name,
          recipe.description ?? null,
          recipe.instructions ?? null,
          recipe.prep_time ?? null,
          recipe.cook_time ?? null,
          recipe.servings ?? 1,
          recipe.calories ?? 0,
          recipe.protein ?? 0,
          recipe.carbs ?? 0,
          recipe.fat ?? 0,
          userId,
        ]
      );
      const recipeId = recipeRows[0].id;

      const added = new Set<number>();
      let allResolved = true;
      for (const ingredient of recipe.ingredients) {
        const ingredientId = await resolveIngredient(ingredient.name);
        // Quantité absente du fichier : 100 g par défaut, trop incertain pour calculer les totaux
        if (!ingredientId || ingredient.quantity === undefined || ingredient.quantity === null) allResolved = false;
        if (!ingredientId) continue;
        if (added.has(ingredientId)) continue;
        await addIngredient(recipeId, ingredientId, ingredient.quantity, ingredient.unit);
        added.add(ingredientId);
      }
      // Totaux calculés depuis les ingrédients (règle commune) quand tous sont reconnus et que leurs
      // valeurs et quantités sont connues ; sinon les totaux du fichier sont conservés
      if (allResolved && added.size > 0) await recomputeNutrition(recipeId);
      existing.set(key, { id: recipeId, imported: true, ingredientIds: added });

      await client.query(
        "INSERT INTO user_recipes (user_id, recipe_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [userId, recipeId]
      );
      imported++;
    }

    await client.query("COMMIT");
    return NextResponse.json({
      success: true,
      imported,
      completed,
      skipped,
      homonyms: [...homonyms].sort((a, b) => a.localeCompare(b, "fr")),
      unmatched_ingredients: [...unmatched].sort((a, b) => a.localeCompare(b, "fr")),
    });
  } catch (error) {
    await client?.query("ROLLBACK").catch(() => undefined);
    console.error("POST /api/import error:", error);
    return NextResponse.json({ error: "Erreur lors de l'import : aucune recette n'a été importée." }, { status: 500 });
  } finally {
    client?.release();
  }
}
