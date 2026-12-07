import { NextResponse } from "next/server";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody } from "@/lib/api-validation";
import { withTransaction } from "@/lib/pantry-lots";
import { addPurchase, type PurchaseIngredient } from "@/lib/pantry-add";
import { putAwaySchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

class PutAwayError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

/**
 * « Ranger mes courses » : les articles cochés entrent au garde-manger avec la quantité réellement
 * achetée, leur date et leur rangement, et sont marqués rangés. Tout est rangé ou rien.
 * Un article déjà rangé est ignoré : renvoyer la même demande après une coupure ne range rien deux fois.
 */
export async function POST(request: Request) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const parsed = await parseJsonBody(request, putAwaySchema);
    if (parsed.response) return parsed.response;
    const { week, items } = parsed.data;
    const userId = authUser.id;

    const result = await withTransaction(async (client) => {
      const stored: { name: string; quantity: number; unit: string; storage: string }[] = [];
      let skipped = 0;
      for (const item of items) {
        let ingredientId: number | null;
        let alreadyStored: boolean;
        let mark: () => Promise<unknown>;
        if (item.source === "check") {
          const { rows } = await client.query<{ stored: boolean }>(
            `SELECT stored_at IS NOT NULL AS stored FROM shopping_checks
             WHERE user_id = $1 AND week_start = $2 AND ingredient_id = $3 AND unit = $4 FOR UPDATE`,
            [userId, week, item.ingredient_id, item.list_unit]
          );
          if (!rows[0]) throw new PutAwayError(409, "Un article n’est plus coché dans la liste : rechargez-la, puis réessayez.");
          ingredientId = item.ingredient_id;
          alreadyStored = rows[0].stored;
          mark = () => client.query(
            "UPDATE shopping_checks SET stored_at = NOW() WHERE user_id = $1 AND week_start = $2 AND ingredient_id = $3 AND unit = $4",
            [userId, week, item.ingredient_id, item.list_unit]
          );
        } else {
          const { rows } = await client.query<{ ingredient_id: number | null; name: string; checked: boolean; stored: boolean }>(
            `SELECT ingredient_id, name, checked, stored_at IS NOT NULL AS stored FROM shopping_extras
             WHERE id = $1 AND user_id = $2 AND week_start = $3 FOR UPDATE`,
            [item.extra_id, userId, week]
          );
          const extra = rows[0];
          if (!extra) throw new PutAwayError(404, "Un article a été retiré de la liste : rechargez-la, puis réessayez.");
          if (extra.ingredient_id === null) throw new PutAwayError(400, `« ${extra.name} » n’est pas un aliment du catalogue : il ne se range pas au garde-manger.`);
          if (!extra.checked && !extra.stored) throw new PutAwayError(409, `« ${extra.name} » n’est plus coché dans la liste.`);
          ingredientId = extra.ingredient_id;
          alreadyStored = extra.stored;
          mark = () => client.query("UPDATE shopping_extras SET stored_at = NOW(), checked = true WHERE id = $1", [item.extra_id]);
        }
        if (alreadyStored) { skipped++; continue; }

        const { rows: found } = await client.query<{ name: string; unit: string | null; barcode: string | null }>(
          "SELECT name, unit, barcode FROM ingredients WHERE id = $1",
          [ingredientId]
        );
        if (!found[0]) throw new PutAwayError(404, "Ingrédient introuvable");
        const ingredient: PurchaseIngredient = { id: ingredientId, ...found[0], unit: found[0].unit ?? "g" };
        const added = await addPurchase(client, userId, ingredient, item.quantity, item.unit, item.expires_at ?? null, null, item.storage);
        if ("conflict" in added) {
          const place = item.storage === "congelateur" ? "au congélateur" : "au frais";
          throw new PutAwayError(409, `${ingredient.name} est déjà ${place} en « ${added.conflict} » : indiquez la quantité achetée dans cette unité.`);
        }
        await mark();
        stored.push({ name: ingredient.name, quantity: item.quantity, unit: item.unit, storage: item.storage });
      }
      return { stored, skipped };
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof PutAwayError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("POST /api/shopping-list/put-away error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
