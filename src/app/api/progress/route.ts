import { NextResponse } from "next/server";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { query } from "@/lib/db";
import { parseQuery } from "@/lib/api-validation";
import { progressQuerySchema } from "@/lib/schemas";
import { todayInAppTimezone } from "@/lib/timezone";
import { goalIssue, isNutritionGoal } from "@/lib/nutrition";
import { addDaysTo, ANALYSIS_DAYS, analyzeProgress, periodStart, progressWeeks, type ProgressGoal } from "@/lib/progress";

export const dynamic = "force-dynamic";

/**
 * Progression sur plusieurs semaines : apports moyens et poids par semaine, pesées de la période,
 * et analyse des 4 dernières semaines (tendance, maintien estimé, objectif proposé).
 * `today` : date locale du client ; `weeks` : 4 à 26 (8 par défaut).
 */
export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, progressQuerySchema);
  if (parsed.response) return parsed.response;
  const today = parsed.data.today ?? todayInAppTimezone();
  const weeks = parsed.data.weeks;
  const start = periodStart(today, weeks);
  // L'analyse porte sur les 4 dernières semaines, même si la période affichée est plus courte
  const from = [start, addDaysTo(today, -(ANALYSIS_DAYS - 1))].sort()[0];

  try {
    const [profile, totals, weights, latest] = await Promise.all([
      query<{ nutrition_goal: string | null; daily_calorie_goal: number | null; daily_protein_goal: number | null; weight: number | null; height: number | null; age: number | null }>(
        "SELECT nutrition_goal, daily_calorie_goal, daily_protein_goal, weight, height, age FROM users WHERE id = $1", [user.id]
      ),
      query<{ date: string; calories: number; protein: number }>(
        `SELECT to_char(date, 'YYYY-MM-DD') AS date, COALESCE(calories, 0)::float8 AS calories, COALESCE(protein, 0)::float8 AS protein
         FROM consumed_daily_totals WHERE user_id = $1 AND date BETWEEN $2 AND $3 ORDER BY date`,
        [user.id, from, today]
      ),
      query<{ date: string; weight: number }>(
        `SELECT to_char(date, 'YYYY-MM-DD') AS date, weight FROM weight_logs
         WHERE user_id = $1 AND date BETWEEN $2 AND $3 ORDER BY date`,
        [user.id, from, today]
      ),
      query<{ date: string; weight: number }>(
        `SELECT to_char(date, 'YYYY-MM-DD') AS date, weight FROM weight_logs
         WHERE user_id = $1 AND date <= $2 ORDER BY date DESC LIMIT 1`,
        [user.id, today]
      ),
    ]);
    const me = profile.rows[0];
    const goal: ProgressGoal = isNutritionGoal(me?.nutrition_goal) ? me.nutrition_goal : "maintien";
    const goalCalories = Number(me?.daily_calorie_goal) > 0 ? Number(me.daily_calorie_goal) : null;
    const goalProtein = Number(me?.daily_protein_goal) > 0 ? Number(me.daily_protein_goal) : null;
    const days = totals.rows.map((row) => ({ date: row.date, calories: Number(row.calories), protein: Number(row.protein) }));
    const weighIns = weights.rows.map((row) => ({ date: row.date, weight: Number(row.weight) }));
    const last = latest.rows[0] ? { date: latest.rows[0].date, weight: Number(latest.rows[0].weight) } : null;
    // Pas de déficit proposé quand le profil ne le permet pas (IMC bas, profil incomplet), avec le dernier poids connu
    const canLose = !goalIssue("perte_poids", Number(me?.age), last?.weight ?? Number(me?.weight), Number(me?.height));

    return NextResponse.json({
      today,
      goal,
      goals: { calories: goalCalories, protein: goalProtein },
      profile_weight: me?.weight == null ? null : Number(me.weight),
      latest_weight: last,
      weeks: progressWeeks(today, weeks, days, weighIns, goalCalories),
      weigh_ins: weighIns.filter((w) => w.date >= start),
      analysis: analyzeProgress({ today, goal, goalCalories, days, weighIns, canLose }),
    });
  } catch (error) {
    console.error("GET /api/progress error:", error);
    return NextResponse.json({ error: "Erreur lors du calcul de la progression" }, { status: 500 });
  }
}
