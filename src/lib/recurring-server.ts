import type { PoolClient } from "pg";
import { addDays, format, parseISO } from "date-fns";
import { stockUsability, type DateType } from "./expiry";
import { convertQuantity } from "./pantry-sync";
import { shoppingNeeds } from "./shopping-needs";
import { estimate, rhythm, wasteReduction, type Habit, type Sample } from "./recurring";
import { plain } from "./receipt-budget";

type Product = Pick<Habit,"id"|"name"|"unit"|"enabled"|"minimum"|"revision"> & {barcode:string|null};
type Event = {id:number; day:string; amount:number; unit:string; source:"cooking"|"receipts"|"discarded"};

// Un seul relevé par préparation, même si plusieurs membres en ont mangé.
export async function habits(db:PoolClient,user:number,home:number,week:string,today:string) {
  const events=await db.query<Event>(`
    WITH portions AS (
      SELECT cooked_on AS day, portions, ingredients_per_portion AS lines FROM meal_preps
        WHERE household_id=$1 AND cooked_on BETWEEN $2::date-27 AND $2
      UNION ALL
      SELECT date, consumed_portions, ingredients_per_portion FROM meal_plans
        WHERE household_id=$1 AND date BETWEEN $2::date-27 AND $2 AND prep_id IS NULL AND consumed_portions>0
    )
    SELECT (l->>'ingredient_id')::int AS id,to_char(day,'YYYY-MM-DD') AS day,
      (l->>'quantity')::float8*portions AS amount,COALESCE(l->>'unit','g') AS unit,'cooking' AS source
      FROM portions CROSS JOIN LATERAL jsonb_array_elements(lines) l
    UNION ALL
    SELECT (l->>'ingredient')::int,to_char(day,'YYYY-MM-DD'),(l->>'amount')::float8,l->>'unit','receipts'
      FROM grocery_receipts CROSS JOIN LATERAL jsonb_array_elements(lines) l
      WHERE household_id=$1 AND day BETWEEN $2::date-89 AND $2 AND l ? 'ingredient' AND (l->>'food')::boolean
    UNION ALL
    SELECT ingredient_id,to_char(date,'YYYY-MM-DD'),quantity::float8,unit,'discarded'
      FROM waste_logs WHERE cost_home=$1 AND source='garde-manger'
        AND date BETWEEN $2::date-89 AND $2 AND ingredient_id IS NOT NULL
  `,[home,today]);
  const {rows:products}=await db.query<Product>(`
    SELECT i.id,i.name,i.unit,i.barcode,COALESCE(p.enabled,true) AS enabled,
      CASE WHEN p.unit=i.unit THEN p.minimum END AS minimum,COALESCE(p.revision,0) AS revision
    FROM ingredients i LEFT JOIN recurring_preferences p ON i.id=p.ingredient_id AND p.household_id=$1
    WHERE (p.ingredient_id IS NOT NULL OR i.id=ANY($2::int[])) AND i.unit IS NOT NULL ORDER BY i.name,i.id`,
    [home,[...new Set(events.rows.map(e=>e.id))]]);
  if (!products.length) return [];
  const byId=new Map(products.map(p=>[p.id,{p,discarded:[] as Sample[],cooking:[] as Sample[],receipts:[] as Sample[],stock:0,listed:0,uncertain:false}]));
  for (const event of events.rows) {
    const row=byId.get(event.id);
    if (!row) continue;
    const amount=convertQuantity(row.p,event.amount,event.unit,row.p.unit);
    if (amount) row[event.source].push({amount,day:event.day});
  }
  const lots=await db.query<{id:number;amount:number;unit:string;expiry:string|null;kind:DateType}>(`
    SELECT i.ingredient_id AS id,l.quantity AS amount,i.unit,to_char(l.expires_at,'YYYY-MM-DD') AS expiry,l.date_type AS kind
    FROM pantry_items i JOIN pantry_lots l ON i.id=l.pantry_item_id
    WHERE i.household_id=$1 AND i.ingredient_id=ANY($2::int[]) AND l.quantity>0`,[home,[...byId.keys()]]);
  for (const lot of lots.rows) {
    const row=byId.get(lot.id)!;
    const status=stockUsability(lot.expiry,today,lot.kind);
    if (status==="expired") continue;
    const n=convertQuantity(row.p,Number(lot.amount),lot.unit,row.p.unit);
    if (n===null || status==="unverified") row.uncertain=true;
    else row.stock+=n;
  }
  const end=format(addDays(parseISO(week),6),"yyyy-MM-dd");
  const needs=await shoppingNeeds(user,week,end,today,db);
  const extras=await db.query<{id:number|null;quantity:number|null;unit:string|null;name:string}>(
    "SELECT ingredient_id AS id,quantity,unit,name FROM shopping_extras WHERE household_id=$1 AND week_start=$2 AND stored_at IS NULL",[home,week]);
  const labels=new Set(extras.rows.filter(e=>!e.id).map(e=>plain(e.name.trim())));
  for (const line of [...needs.map(n=>({...n,quantity:n.to_buy})),...extras.rows]) {
    const row=line.id && byId.get(line.id);
    if (!row) continue;
    const n=line.quantity && line.unit ? convertQuantity(row.p,line.quantity,line.unit,row.p.unit) : null;
    if (n===null) row.uncertain=true;
    else row.listed+=n;
  }
  const result:Habit[]=[];
  for (const {p,cooking,receipts,discarded,stock,listed,uncertain} of byId.values()) {
    const rate=rhythm(today,cooking,receipts);
    if (!rate.weekly && !p.revision) continue;
    const {id,name,unit,minimum,revision,enabled}=p;
    const reduction=rate.source==="receipts" && rate.weekly && minimum===null && enabled
      ? wasteReduction(today,receipts,discarded,rate.weekly) : 0;
    result.push(estimate({wasteReduction:reduction,id,name,unit,minimum,revision,enabled,...rate,stock,listed,
      uncertain:uncertain || labels.has(plain(name.trim()))}));
  }
  return result.sort((a,b)=>Number(b.quantity>0)-Number(a.quantity>0) || (a.days ?? Infinity)-(b.days ?? Infinity));
}
