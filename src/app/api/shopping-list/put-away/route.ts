import { lockKitchen } from "@/lib/kitchen";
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

interface PutAwayResult {
  stored: { name: string; quantity: number; unit: string; storage: string }[];
  skipped: number;
}

/**
 * « Ranger mes courses » : les articles cochés entrent au garde-manger avec la quantité réellement
 * achetée, leur date et leur rangement. Tout est rangé ou rien.
 * - Ingrédient calculé : sa coche est supprimée. La liste, recalculée avec le nouveau stock, montre
 *   ce qui reste à acheter (achat partiel), et un achat suivant peut être coché puis rangé.
 * - Article ajouté à la main : marqué rangé (il n'est plus proposé).
 * La même demande renvoyée (même request_id) redonne le résultat enregistré sans rien ranger deux fois ;
 * sans identifiant, un renvoi est refusé (coche disparue) ou ignoré (article déjà rangé).
 */
export async function POST(request: Request) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const parsed = await parseJsonBody(request, putAwaySchema);
    if (parsed.response) return parsed.response;
    const { week, items, request_id } = parsed.data;
    const userId = authUser.id;

    const result = await withTransaction(async (client): Promise<PutAwayResult & { replayed?: boolean }> => {
      await lockKitchen(client, userId);
      if (request_id !== undefined) {
        // Un second envoi de la même demande attend ici la fin du premier, puis retrouve son résultat
        const claimed = await client.query(
          "INSERT INTO shopping_put_away_requests (user_id, request_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING request_id",
          [userId, request_id]
        );
        if (claimed.rowCount === 0) {
          const { rows } = await client.query<{ result: PutAwayResult | null }>(
            "SELECT result FROM shopping_put_away_requests WHERE user_id = $1 AND request_id = $2",
            [userId, request_id]
          );
          return { ...(rows[0]?.result ?? { stored: [], skipped: 0 }), replayed: true };
        }
        await client.query("DELETE FROM shopping_put_away_requests WHERE user_id = $1 AND created_at < NOW() - INTERVAL '30 days'", [userId]);
      }
      const stored: PutAwayResult["stored"] = [];
      let skipped = 0;
      for (const item of items) {
        let ingredientId: number | null;
        let alreadyStored: boolean;
        let mark: () => Promise<unknown>;
        if (item.source === "check") {
          const { rows } = await client.query(
            "SELECT 1 FROM shopping_checks WHERE household_id = home_of($1) AND week_start = $2 AND ingredient_id = $3 AND unit = $4 FOR UPDATE",
            [userId, week, item.ingredient_id, item.list_unit]
          );
          if (!rows[0]) throw new PutAwayError(409, "Un article n’est plus coché dans la liste : rechargez-la, puis réessayez.");
          ingredientId = item.ingredient_id;
          alreadyStored = false;
          // Rangé : la coche disparaît, ce qui reste à acheter réapparaît décoché
          mark = () => client.query(
            "DELETE FROM shopping_checks WHERE household_id = home_of($1) AND week_start = $2 AND ingredient_id = $3 AND unit = $4",
            [userId, week, item.ingredient_id, item.list_unit]
          );
        } else {
          const { rows } = await client.query<{ ingredient_id: number | null; name: string; checked: boolean; stored: boolean }>(
            `SELECT ingredient_id, name, checked, stored_at IS NOT NULL AS stored FROM shopping_extras
             WHERE id = $1 AND household_id = home_of($2) AND week_start = $3 FOR UPDATE`,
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
        await client.query(
          `INSERT INTO list_storage(household_id,week_start,ingredient_id,quantity,unit)
           VALUES(home_of($1),$2,$3,$4,$5)
           ON CONFLICT(household_id,week_start,ingredient_id) DO UPDATE
           SET version=EXCLUDED.version, quantity=EXCLUDED.quantity, unit=EXCLUDED.unit`,
          [userId,week,ingredientId,item.quantity,item.unit]
        );
        stored.push({ name: ingredient.name, quantity: item.quantity, unit: item.unit, storage: item.storage });
      }
      const outcome: PutAwayResult = { stored, skipped };
      if (request_id !== undefined) {
        await client.query("UPDATE shopping_put_away_requests SET result = $3 WHERE user_id = $1 AND request_id = $2", [userId, request_id, JSON.stringify(outcome)]);
      }
      return outcome;
    });
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof PutAwayError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("POST /api/shopping-list/put-away error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
