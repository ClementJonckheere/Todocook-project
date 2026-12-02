import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { convertQuantity } from "@/lib/pantry-sync";
import { idQuerySchema, pantryAddSchema, pantryUpdateSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const userId = authUser.id;

    const { rows } = await query(
      `SELECT pi.*, i.name, i.calories, i.protein, i.carbs, i.fat, i.category, i.image_url, i.barcode
       FROM pantry_items pi
       JOIN ingredients i ON pi.ingredient_id = i.id
       WHERE pi.user_id = $1
       ORDER BY i.category, i.name, pi.storage DESC`,
      [userId]
    );

    return NextResponse.json(rows);
  } catch (error) {
    console.error("GET /api/pantry error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const userId = authUser.id;
    const parsed = await parseJsonBody(request, pantryAddSchema);
    if (parsed.response) return parsed.response;
    const { ingredient_id, quantity, unit, expires_at, date_type } = parsed.data;

    const { rows: ingredients } = await query<{ name: string; unit: string | null; barcode: string | null }>(
      "SELECT name, unit, barcode FROM ingredients WHERE id = $1",
      [ingredient_id]
    );
    if (ingredients.length === 0) {
      return NextResponse.json({ error: "Ingrédient introuvable" }, { status: 404 });
    }
    const ingredient = { ...ingredients[0], unit: ingredients[0].unit ?? "g" };
    // Sans unité précisée : celle du catalogue (g pour les produits scannés), jamais « 1 unité » arbitraire
    const addedUnit = unit ?? ingredient.unit;
    const addedQuantity = quantity ?? 1;

    const { rows: existing } = await query<{ id: number; quantity: number; unit: string | null }>(
      // Un ajout va toujours au frais ; le congélateur se remplit avec « Congeler une partie »
      "SELECT id, quantity, unit FROM pantry_items WHERE user_id = $1 AND ingredient_id = $2 AND storage = 'frais'",
      [userId, ingredient_id]
    );

    let item;
    if (existing.length > 0 && Number(existing[0].quantity) > 0) {
      // Un même aliment est regroupé en une seule ligne, dans l'unité du stock existant :
      // ajouter « 1 unité » à 500 g donnait 501 unités. Si la conversion est impossible, on refuse.
      const stockUnit = existing[0].unit ?? "g";
      const converted = convertQuantity(ingredient, addedQuantity, addedUnit, stockUnit);
      if (converted === null) {
        return NextResponse.json({
          error: `${ingredient.name} est déjà dans le garde-manger en « ${stockUnit} » : impossible d'y ajouter des « ${addedUnit} ». ` +
            "Indiquez la quantité dans la même unité, ou retirez l'aliment du garde-manger avant de l'ajouter à nouveau.",
        }, { status: 409 });
      }
      // On garde la date la plus proche, celle du produit à consommer en premier, avec son type
      const { rows } = await query(
        `UPDATE pantry_items SET quantity = round((quantity + $1)::numeric, 3)::float8,
           date_type = CASE WHEN $2::date IS NOT NULL AND (expires_at IS NULL OR $2::date < expires_at) THEN $4
             WHEN $2::date IS NULL THEN COALESCE(date_type, $4) ELSE date_type END,
           expires_at = CASE WHEN $2::date IS NULL THEN expires_at ELSE LEAST(expires_at, $2::date) END
         WHERE id = $3 RETURNING id, quantity, unit, expires_at, date_type, storage`,
        [Math.round(converted * 1000) / 1000, expires_at ?? null, existing[0].id, date_type ?? null]
      );
      item = rows[0];
    } else {
      // Nouvel aliment, ou stock épuisé : la ligne repart de zéro (unité et date comprises)
      const { rows } = await query(
        `INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit, expires_at, date_type, storage)
         VALUES ($1, $2, $3, $4, $5, $6, 'frais')
         ON CONFLICT (user_id, ingredient_id, storage) DO UPDATE SET quantity = EXCLUDED.quantity, unit = EXCLUDED.unit,
           expires_at = EXCLUDED.expires_at, date_type = EXCLUDED.date_type
         RETURNING id, quantity, unit, expires_at, date_type, storage`,
        [userId, ingredient_id, addedQuantity, addedUnit, expires_at ?? null, date_type ?? null]
      );
      item = rows[0];
    }

    return NextResponse.json({ success: true, item }, { status: 201 });
  } catch (error) {
    console.error("POST /api/pantry error:", error);
    return NextResponse.json({ error: "Erreur lors de l'ajout au garde-manger" }, { status: 500 });
  }
}

/** Modifie la quantité, la date de péremption et/ou son type (null les efface) d'un aliment du garde-manger. */
export async function PATCH(request: Request) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const parsed = await parseJsonBody(request, pantryUpdateSchema);
    if (parsed.response) return parsed.response;
    const { id, quantity, expires_at, date_type } = parsed.data;

    const { rows } = await query(
      `UPDATE pantry_items SET
         quantity = COALESCE($1, quantity),
         expires_at = CASE WHEN $2::boolean THEN $3::date ELSE expires_at END,
         date_type = CASE WHEN $6::boolean THEN $7 ELSE date_type END
       WHERE id = $4 AND user_id = $5
       RETURNING id, quantity, unit, expires_at, date_type, storage`,
      [quantity ?? null, expires_at !== undefined, expires_at ?? null, id, authUser.id, date_type !== undefined, date_type ?? null]
    );
    if (rows.length === 0) return NextResponse.json({ error: "Article non trouvé" }, { status: 404 });
    return NextResponse.json(rows[0]);
  } catch (error) {
    console.error("PATCH /api/pantry error:", error);
    return NextResponse.json({ error: "Erreur lors de la modification" }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });

    const parsed = parseQuery(request, idQuerySchema);
    if (parsed.response) return parsed.response;
    const { id } = parsed.data;

    const result = await query("DELETE FROM pantry_items WHERE id = $1 AND user_id = $2", [id, authUser.id]);
    if (result.rowCount === 0) {
      return NextResponse.json({ error: "Article non trouvé" }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("DELETE /api/pantry error:", error);
    return NextResponse.json({ error: "Erreur lors de la suppression" }, { status: 500 });
  }
}
