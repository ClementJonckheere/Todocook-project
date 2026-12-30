import { NextRequest, NextResponse } from "next/server";
import { convertQuantity } from "@/lib/pantry-sync";
import { query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseQuery } from "@/lib/api-validation";
import { dateRangeQuerySchema } from "@/lib/schemas";
import { journalDate } from "@/lib/food-journal";
import { stockUsability, type DateType } from "@/lib/expiry";
import { todayInAppTimezone } from "@/lib/timezone";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const authUser = await getAuthUser();
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const userId = authUser.id;
    const parsed = parseQuery(request, dateRangeQuerySchema);
    if (parsed.response) return parsed.response;
    const { startDate, endDate } = parsed.data;

    if (!startDate || !endDate) {
      return NextResponse.json({ error: "startDate et endDate sont requis" }, { status: 400 });
    }
    // Date locale du client (son fuseau), pour écarter le stock périmé
    const rawToday = new URL(request.url).searchParams.get("today");
    if (rawToday !== null && !journalDate(rawToday)) return NextResponse.json({ error: "Date invalide." }, { status: 400 });
    const today = rawToday ?? todayInAppTimezone();

    // Besoins par jour : seulement les portions encore à manger (un repas déjà mangé n'est plus à acheter).
    // Repas du foyer pas encore servi : la part de chaque membre (sa ligne du planning), plus celles
    // des profils sans compte et des invités, comptées une seule fois.
    const { rows } = await query<{
      id: number; name: string; category: string; unit: string; barcode: string | null;
      recipe_unit: string; date: string; needed: number;
    }>(
      `WITH portions AS (
         SELECT mp.recipe_id, mp.date, GREATEST(mp.planned_portions - mp.consumed_portions, 0) AS portions
         FROM meal_plans mp
         WHERE mp.household_id = home_of($1) AND mp.date BETWEEN $2 AND $3
           AND mp.planned_portions > mp.consumed_portions
           -- Portion d'un plat déjà cuisiné : rien à acheter
           AND mp.prep_id IS NULL
         UNION ALL
         SELECT f.recipe_id, f.date, f.guests + COALESCE((SELECT SUM(fp.portions) FROM family_meal_profiles fp WHERE fp.family_meal_id = f.id), 0)
         FROM family_meals f
         WHERE f.household_id = home_of($1) AND f.date BETWEEN $2 AND $3 AND f.prep_id IS NULL
       )
       SELECT i.id, i.name, i.category, i.unit, i.barcode, COALESCE(ri.unit, 'g') AS recipe_unit,
              to_char(p.date, 'YYYY-MM-DD') AS date,
              SUM(ri.quantity * p.portions / GREATEST(r.servings, 1)) AS needed
       FROM portions p
       JOIN recipes r ON p.recipe_id = r.id
       JOIN recipe_ingredients ri ON r.id = ri.recipe_id
       JOIN ingredients i ON ri.ingredient_id = i.id
       WHERE p.portions > 0
       GROUP BY i.id, COALESCE(ri.unit, 'g'), p.date
       ORDER BY i.category, i.name, p.date`,
      // Les repas à venir avant la période réservent les lots en premier.
      [userId, today < startDate ? today : startDate, endDate]
    );
    const { rows: pantryRows } = await query<{ ingredient_id: number; quantity: number; unit: string; expires_at: string | null; date_type: DateType }>(
      // Un lot par achat (frais et congelé), chacun avec sa date
      `SELECT pi.ingredient_id, l.quantity, pi.unit, to_char(l.expires_at, 'YYYY-MM-DD') AS expires_at, l.date_type
       FROM pantry_lots l JOIN pantry_items pi ON pi.id = l.pantry_item_id
       WHERE pi.household_id = home_of($1) AND pi.ingredient_id = ANY($2)
       ORDER BY l.expires_at ASC NULLS LAST, l.id`,
      [userId, [...new Set(rows.map((row) => row.id))]]
    );
    // Lots par ingrédient (frais et congelé), chaque lot dans son unité et consommé une seule fois,
    // même si l'ingrédient apparaît dans plusieurs unités (ex. g et pièce). Tri : le lot qui expire
    // le plus tôt d'abord.
    const lots = new Map<number, { left: number; unit: string; expiresAt: string | null; dateType: DateType }[]>();
    const toCheck = new Set<number>();
    for (const row of pantryRows) {
      const lines = lots.get(row.ingredient_id) ?? [];
      lines.push({ left: Number(row.quantity) || 0, unit: row.unit || "g", expiresAt: row.expires_at, dateType: row.date_type });
      lots.set(row.ingredient_id, lines);
    }

    const items = new Map<string, { id: number; name: string; category: string; unit: string;
      total_needed: number; in_pantry: number }>();
    const needs: { item: { unit: string; total_needed: number; in_pantry: number }; row: typeof rows[number]; needed: number }[] = [];
    for (const row of rows) {
      const ingredient = { name: row.name, unit: row.unit, barcode: row.barcode };
      // Unité d'affichage : celle du catalogue si la conversion est possible, sinon celle de la recette
      const converted = convertQuantity(ingredient, Number(row.needed), row.recipe_unit, row.unit);
      const unit = converted === null ? row.recipe_unit : row.unit;
      const needed = converted ?? Number(row.needed);
      const key = JSON.stringify([row.id, unit]);
      const item = (row.date >= startDate ? items.get(key) : undefined) ?? { id: row.id, name: row.name, category: row.category, unit, total_needed: 0, in_pantry: 0 };
      item.total_needed += needed;
      // Hors période, seul le solde des lots est affecté, jamais les totaux affichés.
      if (row.date >= startDate) items.set(key, item);
      needs.push({ item, row, needed });
    }
    // Affectation du stock aux repas dans l'ordre des dates : un lot ne couvre un repas que s'il est
    // encore utilisable ce jour-là (DLC non dépassée ; DDM dépassée acceptée ; date dépassée de type
    // inconnu non comptée et signalée « date à vérifier »)
    needs.sort((a, b) => a.row.date.localeCompare(b.row.date));
    for (const need of needs) {
      const { item, row } = need;
      const measure = { name: row.name, unit: row.unit, barcode: row.barcode };
      const day = row.date > today ? row.date : today;
      let missing = need.needed;
      for (const lot of lots.get(row.id) ?? []) {
        if (missing <= 0) break;
        if (lot.left <= 0) continue;
        const usability = stockUsability(lot.expiresAt, day, lot.dateType);
        if (row.date >= startDate && usability === "unverified") toCheck.add(row.id);
        if (usability !== "usable") continue;
        const inItemUnit = convertQuantity(measure, lot.left, lot.unit, item.unit);
        if (inItemUnit === null) continue;
        const used = Math.min(inItemUnit, missing);
        item.in_pantry += used;
        missing -= used;
        lot.left -= convertQuantity(measure, used, item.unit, lot.unit) ?? 0;
      }
    }
    const round = (value: number) => Math.round(value * 100) / 100;
    const shoppingList = Array.from(items.values(), (item) => ({
      ...item,
      total_needed: round(item.total_needed),
      in_pantry: round(item.in_pantry),
      to_buy: round(Math.max(0, item.total_needed - item.in_pantry)),
      to_check: toCheck.has(item.id),
    })).filter((item) => item.to_buy > 0);

    return NextResponse.json(shoppingList);
  } catch (error) {
    console.error("GET /api/shopping-list error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
