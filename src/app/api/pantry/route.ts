import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { convertQuantity } from "@/lib/pantry-sync";
import { addToLots, lotsByItem, withTransaction } from "@/lib/pantry-lots";
import { applyPantryUpdate } from "@/lib/pantry-update";
import type { DateType } from "@/lib/expiry";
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

    // Lots de chaque aliment (plusieurs achats, chacun avec sa date), du plus proche de l'expiration au plus lointain
    const lots = await lotsByItem(rows.map((row) => row.id));
    return NextResponse.json(rows.map((row) => ({ ...row, lots: lots.get(row.id) ?? [] })));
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

    const item = await withTransaction(async (client) => {
      const { rows: existing } = await client.query<{ id: number; quantity: number; unit: string | null }>(
        // Un ajout va toujours au frais ; le congélateur se remplit avec « Congeler une partie »
        "SELECT id, quantity, unit FROM pantry_items WHERE user_id = $1 AND ingredient_id = $2 AND storage = 'frais' FOR UPDATE",
        [userId, ingredient_id]
      );
      let itemId: number;
      let amount = addedQuantity;
      if (existing.length > 0 && Number(existing[0].quantity) > 0) {
        // Un même aliment est regroupé en une seule ligne, dans l'unité du stock existant :
        // ajouter « 1 unité » à 500 g donnait 501 unités. Si la conversion est impossible, on refuse.
        const stockUnit = existing[0].unit ?? "g";
        const converted = convertQuantity(ingredient, addedQuantity, addedUnit, stockUnit);
        if (converted === null) return { conflict: stockUnit };
        itemId = existing[0].id;
        amount = converted;
      } else if (existing.length > 0) {
        // Stock épuisé : la ligne repart de zéro, dans l'unité du nouvel achat
        itemId = existing[0].id;
        await client.query("DELETE FROM pantry_lots WHERE pantry_item_id = $1", [itemId]);
        await client.query("UPDATE pantry_items SET unit = $1 WHERE id = $2", [addedUnit, itemId]);
      } else {
        const { rows } = await client.query<{ id: number }>(
          `INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit, expires_at, date_type, storage)
           VALUES ($1, $2, 0, $3, $4, $5, 'frais') RETURNING id`,
          [userId, ingredient_id, addedUnit, expires_at ?? null, date_type ?? null]
        );
        itemId = rows[0].id;
      }
      // Chaque achat garde sa date : nouveau lot, ou regroupé avec un lot de même date et même type
      await addToLots(client, itemId, amount, expires_at ?? null, date_type ?? null);
      const { rows } = await client.query(
        "SELECT id, quantity, unit, to_char(expires_at, 'YYYY-MM-DD') AS expires_at, date_type, storage FROM pantry_items WHERE id = $1",
        [itemId]
      );
      return { item: { ...rows[0], lots: (await lotsByItem([itemId], client)).get(itemId) ?? [] } };
    });
    if ("conflict" in item) {
      return NextResponse.json({
        error: `${ingredient.name} est déjà dans le garde-manger en « ${item.conflict} » : impossible d'y ajouter des « ${addedUnit} ». ` +
          "Indiquez la quantité dans la même unité, ou retirez l'aliment du garde-manger avant de l'ajouter à nouveau.",
      }, { status: 409 });
    }

    return NextResponse.json({ success: true, item: item.item }, { status: 201 });
  } catch (error) {
    console.error("POST /api/pantry error:", error);
    return NextResponse.json({ error: "Erreur lors de l'ajout au garde-manger" }, { status: 500 });
  }
}

/**
 * Modifie la quantité, la date de péremption et/ou son type (null les efface) d'un aliment du garde-manger,
 * dans une transaction : tout est appliqué ou rien (règles détaillées dans applyPantryUpdate).
 */
export async function PATCH(request: Request) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const parsed = await parseJsonBody(request, pantryUpdateSchema);
    if (parsed.response) return parsed.response;
    const result = await withTransaction(async (client) => {
      const failure = await applyPantryUpdate(client, authUser.id, parsed.data);
      if (failure) return failure;
      const { rows } = await client.query(
        "SELECT id, quantity, unit, to_char(expires_at, 'YYYY-MM-DD') AS expires_at, date_type, storage FROM pantry_items WHERE id = $1",
        [parsed.data.id]
      );
      return { item: { ...rows[0], lots: (await lotsByItem([parsed.data.id], client)).get(parsed.data.id) ?? [] } };
    });
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    return NextResponse.json(result.item);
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
