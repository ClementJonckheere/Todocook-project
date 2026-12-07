import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { shoppingCheckSchema, shoppingChecksQuerySchema } from "@/lib/schemas";
import type { ShoppingCheck } from "@/lib/shopping-checks";

export const dynamic = "force-dynamic";

// Coches enregistrées des ingrédients calculés de la liste d'une semaine (?week=lundi)
export async function GET(request: NextRequest) {
  try {
    const authUser = await getAuthUser();
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const parsed = parseQuery(request, shoppingChecksQuerySchema);
    if (parsed.response) return parsed.response;
    const { rows } = await query<ShoppingCheck>(
      "SELECT ingredient_id, unit, quantity, stored_at IS NOT NULL AS stored FROM shopping_checks WHERE user_id = $1 AND week_start = $2 ORDER BY checked_at",
      [authUser.id, parsed.data.week]
    );
    return NextResponse.json(rows);
  } catch (error) {
    console.error("GET /api/shopping-list/checks error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

// Coche (avec la quantité à acheter du moment) ou décoche un ingrédient de la liste
export async function PUT(request: NextRequest) {
  try {
    const authUser = await getAuthUser();
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const parsed = await parseJsonBody(request, shoppingCheckSchema);
    if (parsed.response) return parsed.response;
    const { week, ingredient_id, unit, quantity, checked } = parsed.data;

    if (!checked) {
      await query(
        "DELETE FROM shopping_checks WHERE user_id = $1 AND week_start = $2 AND ingredient_id = $3 AND unit = $4",
        [authUser.id, week, ingredient_id, unit]
      );
      return NextResponse.json({ ingredient_id, unit, quantity, checked: false });
    }
    const { rows: ingredient } = await query("SELECT 1 FROM ingredients WHERE id = $1", [ingredient_id]);
    if (!ingredient[0]) return NextResponse.json({ error: "Ingrédient introuvable" }, { status: 400 });
    await query(
      `INSERT INTO shopping_checks (user_id, week_start, ingredient_id, unit, quantity)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, week_start, ingredient_id, unit)
       DO UPDATE SET quantity = EXCLUDED.quantity, checked_at = NOW()`,
      [authUser.id, week, ingredient_id, unit, quantity]
    );
    return NextResponse.json({ ingredient_id, unit, quantity, checked: true });
  } catch (error) {
    console.error("PUT /api/shopping-list/checks error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
