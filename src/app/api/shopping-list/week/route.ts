import { addDays, formatISO, parseISO } from "date-fns";
import { NextResponse } from "next/server";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseQuery } from "@/lib/api-validation";
import { householdPrices } from "@/lib/budget-prices";
import { withTransaction } from "@/lib/pantry-lots";
import { isoDate, shoppingExtrasQuerySchema } from "@/lib/schemas";
import { EXTRA_COLUMNS, type ShoppingExtra } from "@/lib/shopping-extras";
import type { ShoppingCheck } from "@/lib/shopping-checks";
import { shoppingNeeds } from "@/lib/shopping-needs";

const schema = shoppingExtrasQuerySchema.extend({ today: isoDate });

// Même instant de lecture pour les portions, les lots, les prix et les coches du foyer.
export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, schema);
  if (parsed.response) return parsed.response;
  const { week, today } = parsed.data;
  const end = formatISO(addDays(parseISO(week), 6), { representation: "date" });
  try {
    const snapshot = await withTransaction(async db => {
      await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
      const { rows: [scope] } = await db.query("SELECT home_of($1) AS home", [user.id]);
      const needs = await shoppingNeeds(user.id, week, end, today, db);
      const { prices } = await householdPrices(user.id, db);
      const { rows: extras } = await db.query<ShoppingExtra>(
        `SELECT ${EXTRA_COLUMNS} FROM shopping_extras WHERE household_id=$1 AND week_start=$2 ORDER BY created_at,id`,
        [scope.home, week]);
      const { rows: checks } = await db.query<ShoppingCheck>(
        "SELECT ingredient_id,unit,quantity FROM shopping_checks WHERE household_id=$1 AND week_start=$2 ORDER BY checked_at",
        [scope.home, week]);
      const items = needs.map(item => ({ ...item, unit_price: prices[item.id + ":" + item.unit] }));
      return { user: user.id, home: scope.home, week, items, checks, extras };
    });
    return NextResponse.json(snapshot, { headers: { "Cache-Control":"private, no-store" } });
  } catch (error) {
    console.error("GET /api/shopping-list/week", error);
    return NextResponse.json({ error:"Courses indisponibles" }, { status:500 });
  }
}
