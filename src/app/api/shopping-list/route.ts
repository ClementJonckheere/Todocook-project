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

    // Besoins : seulement les portions encore à manger (un repas déjà mangé n'est plus à acheter)
    const { rows } = await query<{
      id: number; name: string; category: string; unit: string; barcode: string | null;
      recipe_unit: string; needed: number;
    }>(
      `SELECT i.id, i.name, i.category, i.unit, i.barcode, COALESCE(ri.unit, 'g') AS recipe_unit,
              SUM(ri.quantity * GREATEST(mp.planned_portions - mp.consumed_portions, 0) / GREATEST(r.servings, 1)) AS needed
       FROM meal_plans mp
       JOIN recipes r ON mp.recipe_id = r.id
       JOIN recipe_ingredients ri ON r.id = ri.recipe_id
       JOIN ingredients i ON ri.ingredient_id = i.id
       WHERE mp.user_id = $1 AND mp.date BETWEEN $2 AND $3
         AND mp.planned_portions > mp.consumed_portions
       GROUP BY i.id, COALESCE(ri.unit, 'g')
       ORDER BY i.category, i.name`,
      [userId, startDate, endDate]
    );
    const { rows: pantryRows } = await query<{ ingredient_id: number; quantity: number; unit: string; expires_at: string | null; date_type: DateType }>(
      "SELECT ingredient_id, quantity, unit, expires_at, date_type FROM pantry_items WHERE user_id = $1 AND ingredient_id = ANY($2)",
      [userId, [...new Set(rows.map((row) => row.id))]]
    );
    // Stock restant par ingrédient (frais et congelé), chaque ligne dans son unité : consommé une seule
    // fois, même si l'ingrédient apparaît dans plusieurs unités (ex. g et pièce)
    // Une DLC dépassée ne couvre plus le besoin ; une date dépassée de type inconnu non plus, mais
    // l'article est marqué « date à vérifier » (la DDM dépassée, elle, reste comptée)
    const stock = new Map<number, { left: number; unit: string }[]>();
    const toCheck = new Set<number>();
    for (const row of pantryRows) {
      const usability = stockUsability(row.expires_at, today, row.date_type);
      if (usability === "unverified" && Number(row.quantity) > 0) toCheck.add(row.ingredient_id);
      if (usability !== "usable") continue;
      const lines = stock.get(row.ingredient_id) ?? [];
      lines.push({ left: Number(row.quantity) || 0, unit: row.unit || "g" });
      stock.set(row.ingredient_id, lines);
    }

    const items = new Map<string, { id: number; name: string; category: string; unit: string;
      total_needed: number; in_pantry: number }>();
    for (const row of rows) {
      const ingredient = { name: row.name, unit: row.unit, barcode: row.barcode };
      // Unité d'affichage : celle du catalogue si la conversion est possible, sinon celle de la recette
      const converted = convertQuantity(ingredient, Number(row.needed), row.recipe_unit, row.unit);
      const unit = converted === null ? row.recipe_unit : row.unit;
      const needed = converted ?? Number(row.needed);
      const key = JSON.stringify([row.id, unit]);
      const item = items.get(key) ?? { id: row.id, name: row.name, category: row.category, unit, total_needed: 0, in_pantry: 0 };
      item.total_needed += needed;
      items.set(key, item);
    }
    for (const item of items.values()) {
      const ingredient = rows.find((row) => row.id === item.id)!;
      const measure = { name: ingredient.name, unit: ingredient.unit, barcode: ingredient.barcode };
      for (const available of stock.get(item.id) ?? []) {
        const missing = item.total_needed - item.in_pantry;
        if (missing <= 0 || available.left <= 0) continue;
        const inItemUnit = convertQuantity(measure, available.left, available.unit, item.unit);
        if (inItemUnit === null) continue;
        const used = Math.min(inItemUnit, missing);
        item.in_pantry += used;
        available.left -= convertQuantity(measure, used, item.unit, available.unit) ?? 0;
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
