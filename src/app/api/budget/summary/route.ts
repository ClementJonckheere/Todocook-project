import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { query } from "@/lib/db";
import { isoDate } from "@/lib/schemas";
import { todayInAppTimezone } from "@/lib/timezone";
import { forecast,periodBounds,type PriceRow,type Summary } from "@/lib/budget-summary";
import { shoppingNeeds } from "@/lib/shopping-needs";
import { householdPrices } from "@/lib/budget-prices";
import { familyTransaction } from "@/lib/family-route";
import { lockKitchen } from "@/lib/kitchen";
import { FamilyRefusal } from "@/lib/family-meals-server";

const period=z.enum(["week","month"]);
const params=z.object({day:isoDate,period});
const limit=z.int().positive().max(10000000).nullable();
const update=z.object({home:z.int().positive().max(2147483647),period,limit,previous:limit}).strict();

// Une observation par référence et ticket. Comparer à l'achat précédent,
// y compris lorsqu'il est antérieur à la période affichée.
const history=`WITH observations AS (
  SELECT r.id,r.day,r.purchased_at,r.shop,lower(trim(l->>'label')) AS product,
    min(l->>'label') AS label, (l->>'ingredient')::int AS ingredient_id,
    COALESCE(l->>'unit','article') AS unit,
    SUM((l->>'cents')::float8)/SUM(COALESCE(l->>'amount',l->>'count')::float8) AS cents
  FROM grocery_receipts r CROSS JOIN LATERAL jsonb_array_elements(r.lines) l
  WHERE r.household_id=$1 AND r.day<=$3 AND l->>'food'='true'
  GROUP BY r.id,product,ingredient_id,unit
), changes AS (
  SELECT *, lag(cents) OVER comparable AS previous, lag(day) OVER comparable AS previous_day
  FROM observations WINDOW comparable AS (PARTITION BY shop,product,ingredient_id,unit ORDER BY day,purchased_at,id)
)
SELECT c.shop,c.day,c.label,c.unit,c.cents,c.previous,c.previous_day,i.name AS ingredient
FROM changes c LEFT JOIN ingredients i ON i.id=c.ingredient_id
WHERE c.day>=$2 ORDER BY c.day DESC,c.purchased_at DESC,c.id DESC,c.label`;

export async function GET(request:Request) {
  const user=await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE,{status:401});
  const parsed=parseQuery(request,params);
  if(parsed.response) return parsed.response;
  const {day,period}=parsed.data;
  const {start,end}=periodBounds(day,period);
  const today=todayInAppTimezone();
  const {rows:[h]}=await query("SELECT id,weekly_budget_cents,monthly_budget_cents FROM households WHERE id=home_of($1)",[user.id]);
  const values=[h.id,start,end];
  const [shops,prices,waste,projection]=await Promise.all([
    query<Summary["shops"][number]>(`SELECT shop,COUNT(DISTINCT r.id)::int AS tickets,SUM((l->>'cents')::int)::float8 AS cents
      FROM grocery_receipts r CROSS JOIN LATERAL jsonb_array_elements(r.lines) l
      WHERE r.household_id=$1 AND r.day BETWEEN $2 AND $3 AND l->>'food'='true'
      GROUP BY shop ORDER BY cents DESC,shop`,values),
    query<PriceRow>(history,values),
    query<Summary["waste"]>(`SELECT ROUND(COALESCE(SUM(cost_cents),0))::float8 AS cents,
      COUNT(cost_cents)::int AS priced, COUNT(*) FILTER(WHERE cost_cents IS NULL)::int AS missing
      FROM waste_logs WHERE cost_home=$1 AND date BETWEEN $2 AND $3`,values),
    end<today ? null : Promise.all([shoppingNeeds(user.id,start>today?start:today,end,today),householdPrices(user.id,undefined,today)]),
  ]);
  const result:Summary={home:h.id,start,end,period,limit:period==="week"?h.weekly_budget_cents:h.monthly_budget_cents,
    paid:shops.rows.reduce((sum,s)=>sum+s.cents,0),shops:shops.rows,prices:prices.rows,waste:waste.rows[0],
    forecast:projection?forecast(projection[0],projection[1].prices):null};
  return NextResponse.json(result,{headers:{"Cache-Control":"private, no-store"}});
}

export async function PUT(request:Request) {
  const user=await getAuthUser(request);
  if(!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE,{status:401});
  const parsed=await parseJsonBody(request,update);
  if(parsed.response) return parsed.response;
  const data=parsed.data;
  return familyTransaction("Objectif du foyer",async client=>{
    await lockKitchen(client,user.id);
    const column=data.period==="week"?"weekly_budget_cents":"monthly_budget_cents";
    const saved=await client.query(`UPDATE households SET ${column}=$1 WHERE id=$2 AND id=home_of($3)
      AND ${column} IS NOT DISTINCT FROM $4::int`,[data.limit,data.home,user.id,data.previous]);
    if(!saved.rowCount) throw new FamilyRefusal(409,"L’objectif ou le foyer a changé. Actualisez le budget.");
    return NextResponse.json({ok:true});
  });
}
