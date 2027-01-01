import { NextResponse } from "next/server";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { query } from "@/lib/db";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { idQuerySchema, wasteCreateSchema, wasteQuerySchema } from "@/lib/schemas";
import { todayInAppTimezone } from "@/lib/timezone";
import { withTransaction } from "@/lib/pantry-lots";
import { analyzeWaste, wasteFetchStart, wastePeriodStart, wasteTips, type WasteResponse } from "@/lib/waste";
import { throwFromPantry, undoWaste, wasteEntries, WasteRefusal, wasteRisks } from "@/lib/waste-server";

export const dynamic = "force-dynamic";

const refusal = (error: unknown) =>
  error instanceof WasteRefusal ? NextResponse.json({ error: error.message }, { status: error.status }) : null;

/**
 * Analyse du gaspillage sur 4 à 26 semaines (4 par défaut) : par semaine, par produit, par motif,
 * part des calories jetées, conseils, aliments à sauver et derniers gestes (pour les annuler).
 */
export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, wasteQuerySchema);
  if (parsed.response) return parsed.response;
  const today = parsed.data.today ?? todayInAppTimezone();
  const weeks = parsed.data.weeks;
  const from = wastePeriodStart(today, weeks);

  try {
    const [entries, eaten, atRisk, cost, repeated] = await Promise.all([
      // Lu un peu plus tôt que la période si besoin : l'évolution compare deux fois 14 jours
      wasteEntries(user.id, wasteFetchStart(today, weeks), today),
      query<{ calories: number }>(
        "SELECT COALESCE(SUM(calories), 0)::float8 AS calories FROM consumed_daily_totals WHERE user_id = $1 AND date BETWEEN $2 AND $3",
        [user.id, from, today]
      ),
      wasteRisks(user.id, today),
      query<{cents:number; priced:number; missing:number}>(
        `SELECT ROUND(COALESCE(SUM(cost_cents),0))::float8 AS cents,
          COUNT(cost_cents)::int AS priced, COUNT(*) FILTER(WHERE cost_cents IS NULL)::int AS missing
         FROM waste_logs WHERE cost_home=home_of($1) AND date BETWEEN $2 AND $3`,[user.id,from,today]),
      query<NonNullable<WasteResponse["repeated_losses"]>[number]>(
        `SELECT ingredient_id AS id, MAX(name) AS name, COUNT(DISTINCT date)::int AS days,
                ROUND(SUM(cost_cents))::float8 AS cents, COUNT(*) FILTER(WHERE cost_cents IS NULL)::int AS missing
         FROM waste_logs WHERE cost_home=home_of($1) AND date BETWEEN $2 AND $3
           AND source='garde-manger' AND ingredient_id IS NOT NULL
         GROUP BY ingredient_id HAVING COUNT(DISTINCT date)>=2
         ORDER BY days DESC, cents DESC NULLS LAST, ingredient_id`,[user.id,from,today]),
    ]);
    const analysis = analyzeWaste(entries, today, weeks, Number(eaten.rows[0]?.calories ?? 0));
    const body: WasteResponse = {
      ...analysis,
      repeated_losses:repeated.rows,
      household_cost:cost.rows[0],
      today,
      weeks_count: weeks,
      tips: wasteTips(analysis, atRisk),
      at_risk: atRisk,
      recent: entries.filter((e) => e.date >= from).reverse().slice(0, 8),
    };
    return NextResponse.json(body);
  } catch (error) {
    console.error("GET /api/waste error:", error);
    return NextResponse.json({ error: "Analyse indisponible" }, { status: 500 });
  }
}

/** Jeter une quantité d'un aliment du garde-manger (motif facultatif). */
export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, wasteCreateSchema);
  if (parsed.response) return parsed.response;
  const { request_id, pantry_item_id, quantity, reason, lot_id } = parsed.data;
  const today = parsed.data.today ?? todayInAppTimezone();

  try {
    const result = await withTransaction((client) => throwFromPantry(client, user.id, {
      requestId: request_id, pantryItemId: pantry_item_id, quantity, reason, lotId: lot_id, today,
    }));
    return NextResponse.json({ entry: result.entry, replayed: result.replayed || undefined }, { status: result.replayed ? 200 : 201 });
  } catch (error) {
    const response = refusal(error);
    if (response) return response;
    console.error("POST /api/waste error:", error);
    return NextResponse.json({ error: "Enregistrement impossible" }, { status: 500 });
  }
}

/** Annuler un « Jeter » : l'aliment ou les portions reviennent, le geste sort de l'analyse. */
export async function DELETE(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, idQuerySchema);
  if (parsed.response) return parsed.response;

  try {
    const result = await withTransaction((client) => undoWaste(client, user.id, parsed.data.id));
    return NextResponse.json({ success: true, restored: result.restored });
  } catch (error) {
    const response = refusal(error);
    if (response) return response;
    console.error("DELETE /api/waste error:", error);
    return NextResponse.json({ error: "Annulation impossible" }, { status: 500 });
  }
}
