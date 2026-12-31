import { shoppingNeeds } from "@/lib/shopping-needs";
import { householdPrices } from "@/lib/budget-prices";
import { NextRequest, NextResponse } from "next/server";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseQuery } from "@/lib/api-validation";
import { dateRangeQuerySchema } from "@/lib/schemas";
import { journalDate } from "@/lib/food-journal";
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

    const needs = await shoppingNeeds(userId,startDate,endDate,today);
    const { prices } = await householdPrices(userId);
    const shoppingList = needs.map(item=>({...item,unit_price:prices[item.id + ":" + item.unit]}));
    return NextResponse.json(shoppingList);
  } catch (error) {
    console.error("GET /api/shopping-list error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
