import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseWith } from "@/lib/api-validation";
import { listParamsSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

// POST uncheck all items in a shopping list
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const userId = authUser.id;
    const routeParams = parseWith(listParamsSchema, await params);
    if (routeParams.response) return routeParams.response;
    const { id } = routeParams.data;

    // Verify ownership
    const { rows: lists } = await query(
      `SELECT id FROM shopping_lists WHERE id = $1 AND household_id = home_of($2)`,
      [id, userId]
    );
    if (lists.length === 0) {
      return NextResponse.json({ error: "Liste non trouvée" }, { status: 404 });
    }

    await query(
      `UPDATE shopping_list_items SET checked = false WHERE list_id = $1`,
      [id]
    );

    await query(`UPDATE shopping_lists SET updated_at = NOW() WHERE id = $1`, [id]);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("POST /api/shopping-lists/[id]/uncheck-all error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
