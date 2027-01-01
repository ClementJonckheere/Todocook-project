import { lockKitchen } from "@/lib/kitchen";
import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { addPurchase } from "@/lib/pantry-add";
import { lotsByItem, withTransaction } from "@/lib/pantry-lots";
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
       WHERE pi.household_id = home_of($1)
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
    const { ingredient_id, quantity, unit, expires_at, date_type, request_id } = parsed.data;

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
      await lockKitchen(client, userId);
      const current = async (itemId: number) => {
        const { rows } = await client.query(
          "SELECT id, quantity, unit, to_char(expires_at, 'YYYY-MM-DD') AS expires_at, date_type, storage FROM pantry_items WHERE id = $1",
          [itemId]
        );
        return { ...rows[0], lots: (await lotsByItem([itemId], client)).get(itemId) ?? [] };
      };
      if (request_id !== undefined) {
        // Le même ajout renvoyé (coupure) attend ici la fin du premier, puis retrouve l'aliment sans rien ajouter
        const claimed = await client.query(
          "INSERT INTO pantry_add_requests (user_id, request_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING request_id",
          [userId, request_id]
        );
        if (claimed.rowCount === 0) {
          const { rows } = await client.query<{ pantry_item_id: number | null }>(
            "SELECT pantry_item_id FROM pantry_add_requests WHERE user_id = $1 AND request_id = $2 AND pantry_item_id IN (SELECT id FROM pantry_items WHERE household_id=home_of($1))",
            [userId, request_id]
          );
          const itemId = rows[0]?.pantry_item_id;
          return itemId ? { item: await current(itemId), replayed: true } : { gone: true as const };
        }
        await client.query("DELETE FROM pantry_add_requests WHERE user_id = $1 AND created_at < NOW() - INTERVAL '30 days'", [userId]);
      }
      // Un ajout va toujours au frais ; le congélateur se remplit avec « Congeler une partie »
      const added = await addPurchase(client, userId, { id: ingredient_id, ...ingredient }, addedQuantity, addedUnit, expires_at ?? null, date_type ?? null);
      if ("conflict" in added) {
        // Rien n'est ajouté : l'identifiant reste libre pour un nouvel essai corrigé
        if (request_id !== undefined) await client.query("DELETE FROM pantry_add_requests WHERE user_id = $1 AND request_id = $2", [userId, request_id]);
        return added;
      }
      if (request_id !== undefined) {
        await client.query("UPDATE pantry_add_requests SET pantry_item_id = $3 WHERE user_id = $1 AND request_id = $2", [userId, request_id, added.itemId]);
      }
      return { item: await current(added.itemId) };
    });
    if ("gone" in item) {
      return NextResponse.json({ error: "Cet ajout a déjà été enregistré, puis l'aliment a été retiré du garde-manger." }, { status: 409 });
    }
    if ("conflict" in item) {
      return NextResponse.json({
        error: `${ingredient.name} est déjà dans le garde-manger en « ${item.conflict} » : impossible d'y ajouter des « ${addedUnit} ». ` +
          "Indiquez la quantité dans la même unité, ou retirez l'aliment du garde-manger avant de l'ajouter à nouveau.",
      }, { status: 409 });
    }

    if ("replayed" in item) return NextResponse.json({ success: true, item: item.item, replayed: true });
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
      await lockKitchen(client, authUser.id);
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

    const result = await query("DELETE FROM pantry_items WHERE id = $1 AND household_id = home_of($2)", [id, authUser.id]);
    if (result.rowCount === 0) {
      return NextResponse.json({ error: "Article non trouvé" }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("DELETE /api/pantry error:", error);
    return NextResponse.json({ error: "Erreur lors de la suppression" }, { status: 500 });
  }
}
