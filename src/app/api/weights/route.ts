import { NextResponse } from "next/server";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { query } from "@/lib/db";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { dateQuerySchema, weightLogSchema } from "@/lib/schemas";
import { todayInAppTimezone } from "@/lib/timezone";
import { addDaysTo } from "@/lib/progress";

export const dynamic = "force-dynamic";

/**
 * Pesée du jour : une par date, la nouvelle saisie remplace la précédente (renvoyer la même pesée après une
 * coupure ne crée donc pas de doublon). Poids arrondi à 0,1 kg.
 */
export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, weightLogSchema);
  if (parsed.response) return parsed.response;
  const { date, weight } = parsed.data;
  // Un jour de marge : le client peut être en avance sur le fuseau du serveur
  if (date > addDaysTo(todayInAppTimezone(), 1)) {
    return NextResponse.json({ error: "Une pesée ne peut pas être datée dans le futur." }, { status: 400 });
  }
  try {
    const { rows } = await query<{ date: string; weight: number }>(
      `INSERT INTO weight_logs (user_id, date, weight) VALUES ($1, $2, ROUND($3::numeric, 1))
       ON CONFLICT (user_id, date) DO UPDATE SET weight = EXCLUDED.weight, updated_at = NOW()
       RETURNING to_char(date, 'YYYY-MM-DD') AS date, weight`,
      [user.id, date, weight]
    );
    return NextResponse.json(rows[0]);
  } catch (error) {
    console.error("POST /api/weights error:", error);
    return NextResponse.json({ error: "Erreur lors de l’enregistrement de la pesée" }, { status: 500 });
  }
}

/** Supprime la pesée d'une date (sans effet si elle n'existe plus). */
export async function DELETE(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, dateQuerySchema);
  if (parsed.response) return parsed.response;
  try {
    await query("DELETE FROM weight_logs WHERE user_id = $1 AND date = $2", [user.id, parsed.data.date]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("DELETE /api/weights error:", error);
    return NextResponse.json({ error: "Erreur lors de la suppression de la pesée" }, { status: 500 });
  }
}
