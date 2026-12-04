import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { convertQuantity } from "@/lib/pantry-sync";
import { addToLots, lockLots, lotsByItem, takeFromLots, withTransaction } from "@/lib/pantry-lots";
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
 * Modifie la quantité, la date de péremption et/ou son type (null les efface) d'un aliment du garde-manger.
 * Avec `lot_id`, la modification porte sur ce lot. Sans lot : une baisse de quantité est retirée des lots
 * qui expirent le plus tôt, une hausse s'ajoute au lot qui expire le premier (la date la plus prudente),
 * le type de date s'applique à tous les lots s'ils ont le même (sinon : lot par lot), et la date n'est
 * modifiable que s'il n'y a qu'un lot. Avec `lots`, les dates et types de plusieurs lots et la quantité
 * sont enregistrés ensemble, dans la même transaction (tout ou rien).
 */
export async function PATCH(request: Request) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const parsed = await parseJsonBody(request, pantryUpdateSchema);
    if (parsed.response) return parsed.response;
    const { id, lot_id, quantity, expires_at, date_type, lots: lotChanges } = parsed.data;

    const result = await withTransaction(async (client) => {
      const { rows: items } = await client.query<{ id: number; quantity: number; expires_at: string | null; date_type: DateType }>(
        "SELECT id, quantity, to_char(expires_at, 'YYYY-MM-DD') AS expires_at, date_type FROM pantry_items WHERE id = $1 AND user_id = $2 FOR UPDATE",
        [id, authUser.id]
      );
      if (!items[0]) return { status: 404, error: "Article non trouvé" };
      const lots = await lockLots(client, id);

      if (lot_id !== undefined) {
        const lot = lots.find((candidate) => candidate.id === lot_id);
        if (!lot) return { status: 404, error: "Lot non trouvé" };
        if (quantity === 0) {
          await client.query("DELETE FROM pantry_lots WHERE id = $1", [lot.id]);
        } else {
          await client.query(
            `UPDATE pantry_lots SET quantity = COALESCE($2, quantity),
               expires_at = CASE WHEN $3::boolean THEN $4::date ELSE expires_at END,
               date_type = CASE WHEN $5::boolean THEN $6 ELSE date_type END
             WHERE id = $1`,
            [lot.id, quantity ?? null, expires_at !== undefined, expires_at ?? null, date_type !== undefined, date_type ?? null]
          );
        }
      } else {
        // Toutes les vérifications avant la première écriture : une erreur renvoyée valide la transaction
        if (lotChanges?.some((change) => !lots.some((lot) => lot.id === change.lot_id))) {
          return { status: 404, error: "Lot non trouvé" };
        }
        if (expires_at !== undefined && lots.length > 1) {
          return { status: 409, error: "Cet aliment a plusieurs lots : modifiez la date de l’un d’eux." };
        }
        // Lots de types différents : le type de la ligne n'est que celui du premier lot. L'ancienne fiche le
        // renvoyait inchangé avec la quantité ; il ne doit pas écraser le type des autres lots.
        let typeChange = date_type;
        if (date_type !== undefined && new Set(lots.map((lot) => lot.date_type)).size > 1) {
          if (date_type !== items[0].date_type) {
            return { status: 409, error: "Les lots de cet aliment n’ont pas le même type de date : modifiez celui de l’un d’eux." };
          }
          typeChange = undefined;
        }
        // Dates et types des lots d'abord : une baisse de quantité se fait ensuite sur les lots à jour
        for (const change of lotChanges ?? []) {
          await client.query(
            `UPDATE pantry_lots SET expires_at = CASE WHEN $2::boolean THEN $3::date ELSE expires_at END,
               date_type = CASE WHEN $4::boolean THEN $5 ELSE date_type END
             WHERE id = $1`,
            [change.lot_id, change.expires_at !== undefined, change.expires_at ?? null, change.date_type !== undefined, change.date_type ?? null]
          );
        }
        if (quantity !== undefined) {
          const updated = lotChanges ? await lockLots(client, id) : lots;
          const current = updated.reduce((sum, lot) => sum + lot.quantity, 0);
          if (quantity < current) {
            await takeFromLots(client, id, current - quantity);
          } else if (quantity > current) {
            const first = updated[0];
            await addToLots(client, id, quantity - current,
              first ? first.expires_at : expires_at !== undefined ? expires_at : items[0].expires_at,
              first ? first.date_type : date_type !== undefined ? date_type : items[0].date_type);
          }
        }
        const remaining = await lockLots(client, id);
        if (expires_at !== undefined || typeChange !== undefined) {
          if (remaining.length > 0) {
            await client.query(
              `UPDATE pantry_lots SET expires_at = CASE WHEN $2::boolean THEN $3::date ELSE expires_at END,
                 date_type = CASE WHEN $4::boolean THEN $5 ELSE date_type END
               WHERE pantry_item_id = $1`,
              [id, expires_at !== undefined, expires_at ?? null, typeChange !== undefined, typeChange ?? null]
            );
          } else {
            // Stock épuisé, sans lot : la date reste modifiable sur la ligne
            await client.query(
              `UPDATE pantry_items SET expires_at = CASE WHEN $2::boolean THEN $3::date ELSE expires_at END,
                 date_type = CASE WHEN $4::boolean THEN $5 ELSE date_type END
               WHERE id = $1`,
              [id, expires_at !== undefined, expires_at ?? null, typeChange !== undefined, typeChange ?? null]
            );
          }
        }
      }
      const { rows } = await client.query(
        "SELECT id, quantity, unit, to_char(expires_at, 'YYYY-MM-DD') AS expires_at, date_type, storage FROM pantry_items WHERE id = $1",
        [id]
      );
      return { item: { ...rows[0], lots: (await lotsByItem([id], client)).get(id) ?? [] } };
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
