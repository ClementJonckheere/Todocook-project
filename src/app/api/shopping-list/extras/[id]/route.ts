import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseWith } from "@/lib/api-validation";
import { listParamsSchema, shoppingExtraUpdateSchema } from "@/lib/schemas";
import { EXTRA_COLUMNS, type ShoppingExtra } from "@/lib/shopping-extras";

export const dynamic = "force-dynamic";

const NOT_FOUND = { error: "Article non trouvé" };

// Coche ou décoche un article ajouté à la main, ou change sa quantité
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const authUser = await getAuthUser();
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const routeParams = parseWith(listParamsSchema, await params);
    if (routeParams.response) return routeParams.response;
    const parsed = await parseJsonBody(request, shoppingExtraUpdateSchema);
    if (parsed.response) return parsed.response;
    const { checked, quantity, unit } = parsed.data;

    // Sans quantité (nouvelle ou conservée), pas d'unité
    const { rows } = await query<ShoppingExtra>(
      `UPDATE shopping_extras
       SET checked = COALESCE($3, checked),
           quantity = CASE WHEN $4 THEN $5::double precision ELSE quantity END,
           unit = CASE
             WHEN (CASE WHEN $4 THEN $5::double precision ELSE quantity END) IS NULL THEN NULL
             WHEN $6 THEN $7::text
             ELSE unit END
       WHERE id = $1 AND household_id = home_of($2)
       RETURNING ${EXTRA_COLUMNS}`,
      [routeParams.data.id, authUser.id, checked ?? null, quantity !== undefined, quantity ?? null, unit !== undefined, unit ?? null]
    );
    if (!rows[0]) return NextResponse.json(NOT_FOUND, { status: 404 });
    return NextResponse.json(rows[0]);
  } catch (error) {
    console.error("PATCH /api/shopping-list/extras/[id] error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const authUser = await getAuthUser();
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const routeParams = parseWith(listParamsSchema, await params);
    if (routeParams.response) return routeParams.response;
    const result = await query("DELETE FROM shopping_extras WHERE id = $1 AND household_id = home_of($2)", [routeParams.data.id, authUser.id]);
    if (result.rowCount === 0) return NextResponse.json(NOT_FOUND, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("DELETE /api/shopping-list/extras/[id] error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
