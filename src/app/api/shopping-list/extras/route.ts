import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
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
      `SELECT ${EXTRA_COLUMNS} FROM shopping_extras WHERE user_id = $1 AND week_start = $2 ORDER BY created_at, id`,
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
export async function POST(request: NextRequest) {
  try {
    const authUser = await getAuthUser();
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const parsed = await parseJsonBody(request, shoppingExtraCreateSchema);
    if (parsed.response) return parsed.response;
    const { week, ingredient_id, quantity } = parsed.data;
    let { name, unit } = parsed.data;

    if (ingredient_id !== undefined) {
      const { rows } = await query<{ name: string; unit: string | null }>("SELECT name, unit FROM ingredients WHERE id = $1", [ingredient_id]);
      if (!rows[0]) return NextResponse.json({ error: "Ingrédient introuvable" }, { status: 400 });
      name = rows[0].name;
      unit = unit ?? rows[0].unit ?? "g";
    }
    // Sans quantité, une unité seule n'a pas de sens
    if (quantity === undefined) unit = undefined;

    const { rows: same } = await query<ShoppingExtra>(
      `SELECT ${EXTRA_COLUMNS} FROM shopping_extras
       WHERE user_id = $1 AND week_start = $2 AND NOT checked
         AND ${ingredient_id !== undefined ? "ingredient_id = $3" : "ingredient_id IS NULL AND lower(name) = lower($3)"}
         AND unit IS NOT DISTINCT FROM $4
       ORDER BY id LIMIT 1`,
      [authUser.id, week, ingredient_id ?? name, unit ?? null]
    );
    if (same[0]) {
      const existing = same[0];
      if (quantity === undefined || existing.quantity === null) return NextResponse.json(existing);
      const { rows } = await query<ShoppingExtra>(
        `UPDATE shopping_extras SET quantity = LEAST(quantity + $2, 100000) WHERE id = $1 RETURNING ${EXTRA_COLUMNS}`,
        [existing.id, quantity]
      );
      return NextResponse.json(rows[0]);
    }

    const { rows } = await query<ShoppingExtra>(
      `INSERT INTO shopping_extras (user_id, week_start, ingredient_id, name, quantity, unit)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${EXTRA_COLUMNS}`,
      [authUser.id, week, ingredient_id ?? null, name, quantity ?? null, unit ?? null]
    );
    return NextResponse.json(rows[0], { status: 201 });
  } catch (error) {
    console.error("POST /api/shopping-list/extras error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
