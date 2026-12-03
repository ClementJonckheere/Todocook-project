import { NextResponse } from "next/server";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * Aliments saisis récemment au journal (8 au plus, du plus récent au plus ancien), pour les rajouter
 * en un appui. Valeurs actuelles du catalogue ; ceux qui n'y ont plus de valeurs complètes sont écartés.
 */
export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const { rows } = await query(
    `SELECT i.id, i.name, i.brand, i.calories, i.protein, i.carbs, i.fat, i.package_unit
     FROM (
       SELECT ingredient_id, MAX(id) AS last_entry
       FROM food_journal
       WHERE user_id = $1 AND ingredient_id IS NOT NULL
       GROUP BY ingredient_id
       ORDER BY last_entry DESC
       LIMIT 8
     ) recent
     JOIN ingredients i ON i.id = recent.ingredient_id
     WHERE i.calories IS NOT NULL AND i.protein IS NOT NULL AND i.carbs IS NOT NULL AND i.fat IS NOT NULL
     ORDER BY recent.last_entry DESC`,
    [user.id]
  );
  return NextResponse.json(rows);
}
