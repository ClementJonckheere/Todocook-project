import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseQuery } from "@/lib/api-validation";
import { dailyLogsQuerySchema } from "@/lib/schemas";
import { todayInAppTimezone } from "@/lib/timezone";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const parsed = parseQuery(request, dailyLogsQuerySchema);
    if (parsed.response) return parsed.response;
    const { date, end, days } = parsed.data;

    if (date) {
      const result = await query("SELECT * FROM consumed_daily_totals WHERE user_id = $1 AND date = $2", [authUser.id, date]);
      return NextResponse.json(result.rows);
    }

    // Jamais CURRENT_DATE : il dépend du fuseau du serveur Postgres (souvent UTC), et non de l'utilisateur
    const { rows } = await query(
      `SELECT * FROM consumed_daily_totals
       WHERE user_id = $1 AND date BETWEEN $2::date - ($3::integer - 1) AND $2::date
       ORDER BY date DESC`,
      [authUser.id, end ?? todayInAppTimezone(), days]
    );
    return NextResponse.json(rows);
  } catch (error) {
    console.error("GET /api/daily-logs error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
