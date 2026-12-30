import { lockKitchen } from "@/lib/kitchen";
import { NextRequest, NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { getPool, query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { shoppingExtraCreateSchema, shoppingExtrasQuerySchema } from "@/lib/schemas";
import { EXTRA_COLUMNS, type ShoppingExtra } from "@/lib/shopping-extras";

export const dynamic = "force-dynamic";

// Articles ajoutés à la main à la liste de courses d'une semaine (?week=lundi)
export async function GET(request: NextRequest) {
  try {
    const authUser = await getAuthUser();
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const parsed = parseQuery(request, shoppingExtrasQuerySchema);
    if (parsed.response) return parsed.response;
    const { rows } = await query<ShoppingExtra>(
      `SELECT ${EXTRA_COLUMNS} FROM shopping_extras WHERE household_id = home_of($1) AND week_start = $2 ORDER BY created_at, id`,
      [authUser.id, parsed.data.week]
    );
    return NextResponse.json(rows);
  } catch (error) {
    console.error("GET /api/shopping-list/extras error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

// Ajoute un article. Le même article encore à acheter (même ingrédient ou même texte, même unité)
// n'est pas dupliqué : sa quantité est augmentée.
// Avec request_id, un ajout déjà enregistré (l'application réessaie après une coupure) n'est pas
// appliqué une seconde fois : la réponse redonne l'article tel qu'il est.
export async function POST(request: NextRequest) {
  let client: PoolClient | null = null;
  try {
    const authUser = await getAuthUser();
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const parsed = await parseJsonBody(request, shoppingExtraCreateSchema);
    if (parsed.response) return parsed.response;
    const { week, ingredient_id, quantity, request_id } = parsed.data;
    let { name, unit } = parsed.data;

    if (ingredient_id !== undefined) {
      const { rows } = await query<{ name: string; unit: string | null }>("SELECT name, unit FROM ingredients WHERE id = $1", [ingredient_id]);
      if (!rows[0]) return NextResponse.json({ error: "Ingrédient introuvable" }, { status: 400 });
      name = rows[0].name;
      unit = unit ?? rows[0].unit ?? "g";
    }
    // Sans quantité, une unité seule n'a pas de sens
    if (quantity === undefined) unit = undefined;

    client = await (await getPool()).connect();
    await client.query("BEGIN");
    await lockKitchen(client, authUser.id);
    if (request_id !== undefined) {
      // Un second envoi du même ajout attend ici la fin du premier, puis le retrouve
      const claimed = await client.query(
        "INSERT INTO shopping_extra_requests (user_id, request_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING request_id",
        [authUser.id, request_id]
      );
      if (claimed.rowCount === 0) {
        const { rows } = await client.query<ShoppingExtra>(
          `SELECT ${EXTRA_COLUMNS} FROM shopping_extras
           WHERE household_id = home_of($1) AND id = (SELECT extra_id FROM shopping_extra_requests WHERE user_id = $1 AND request_id = $2)`,
          [authUser.id, request_id]
        );
        await client.query("COMMIT");
        if (!rows[0]) return NextResponse.json({ error: "Cet ajout a déjà été enregistré, puis retiré de la liste." }, { status: 409 });
        return NextResponse.json(rows[0]);
      }
      // Les identifiants anciens ne servent plus
      await client.query("DELETE FROM shopping_extra_requests WHERE user_id = $1 AND created_at < NOW() - INTERVAL '30 days'", [authUser.id]);
    }

    let saved: ShoppingExtra;
    let status = 200;
    const { rows: same } = await client.query<ShoppingExtra>(
      `SELECT ${EXTRA_COLUMNS} FROM shopping_extras
       WHERE household_id = home_of($1) AND week_start = $2 AND NOT checked
         AND ${ingredient_id !== undefined ? "ingredient_id = $3" : "ingredient_id IS NULL AND lower(name) = lower($3)"}
         AND unit IS NOT DISTINCT FROM $4
       ORDER BY id LIMIT 1 FOR UPDATE`,
      [authUser.id, week, ingredient_id ?? name, unit ?? null]
    );
    if (same[0] && (quantity === undefined || same[0].quantity === null)) {
      saved = same[0];
    } else if (same[0]) {
      const { rows } = await client.query<ShoppingExtra>(
        `UPDATE shopping_extras SET quantity = LEAST(quantity + $2, 100000) WHERE id = $1 RETURNING ${EXTRA_COLUMNS}`,
        [same[0].id, quantity]
      );
      saved = rows[0];
    } else {
      const { rows } = await client.query<ShoppingExtra>(
        `INSERT INTO shopping_extras (user_id, week_start, ingredient_id, name, quantity, unit)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${EXTRA_COLUMNS}`,
        [authUser.id, week, ingredient_id ?? null, name, quantity ?? null, unit ?? null]
      );
      saved = rows[0];
      status = 201;
    }
    if (request_id !== undefined) {
      await client.query("UPDATE shopping_extra_requests SET extra_id = $3 WHERE user_id = $1 AND request_id = $2", [authUser.id, request_id, saved.id]);
    }
    await client.query("COMMIT");
    return NextResponse.json(saved, { status });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => undefined);
    console.error("POST /api/shopping-list/extras error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  } finally {
    client?.release();
  }
}
