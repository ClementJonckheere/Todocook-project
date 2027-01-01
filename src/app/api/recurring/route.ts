import { NextResponse } from "next/server";
import { z } from "zod";
import { format,parseISO,startOfWeek } from "date-fns";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody } from "@/lib/api-validation";
import { familyTransaction } from "@/lib/family-route";
import { FamilyRefusal } from "@/lib/family-meals-server";
import { lockKitchen } from "@/lib/kitchen";
import { habits } from "@/lib/recurring-server";
import { todayInAppTimezone } from "@/lib/timezone";
import { shoppingExtrasQuerySchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";
const id=z.number().int().positive().max(2147483647);
const amount=z.number().min(0.001).max(100000);
const fields={home:id,ingredient:id,unit:z.string().min(1).max(20),revision:z.number().int().nonnegative()};
const choice=z.object({ingredient:id,unit:fields.unit,revision:fields.revision,quantity:amount}).strict();
const schema=z.discriminatedUnion("action",[
  z.object({action:z.literal("batch"),home:id,week:shoppingExtrasQuerySchema.shape.week,
    items:z.array(choice).min(1).max(50).refine(items=>new Set(items.map(i=>i.ingredient)).size===items.length)
  }).strict(),
  z.object({...fields,action:z.literal("settings"),minimum:amount.nullable(),enabled:z.boolean()}).strict(),
  z.object({...fields,action:z.literal("add"),week:shoppingExtrasQuerySchema.shape.week,quantity:amount}).strict(),
]);
function period(){
  const today=todayInAppTimezone();
  return {today,week:format(startOfWeek(parseISO(today),{weekStartsOn:1}),"yyyy-MM-dd")};
}
export async function GET(request:Request) {
  const user=await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE,{status:401});
  const {today,week}=period();
  return familyTransaction("recurring",async db=>{
    await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY");
    const {home}=(await db.query("SELECT home_of($1) AS home",[user.id])).rows[0];
    const rows=await habits(db,user.id,home,week,today);
    return NextResponse.json({home,week,today,rows},{headers:{"Cache-Control":"private, no-store"}});
  });
}
export async function POST(request:Request) {
  const user=await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE,{status:401});
  const parsed=await parseJsonBody(request,schema);
  if (parsed.response) return parsed.response;
  const data=parsed.data;
  return familyTransaction("recurring",async db=>{
    await lockKitchen(db,user.id);
    const home=(await db.query("SELECT home_of($1) AS id",[user.id])).rows[0].id;
    if (home!==data.home) throw new FamilyRefusal(409,"Votre foyer a changé. Actualisez la liste.");
    if (data.action==="settings") {
      const product=(await db.query(`SELECT i.name,i.unit,COALESCE(p.revision,0) AS revision
        FROM ingredients i LEFT JOIN recurring_preferences p ON i.id=p.ingredient_id AND p.household_id=$1
        WHERE i.id=$2`,[home,data.ingredient])).rows[0];
      if (!product || product.unit!==data.unit || product.revision!==data.revision)
        throw new FamilyRefusal(409,"Ce produit a changé. Vérifiez les réglages.");
      await db.query(`INSERT INTO recurring_preferences(household_id,ingredient_id,minimum,unit,enabled)
        VALUES($1,$2,$3,$4,$5) ON CONFLICT(household_id,ingredient_id) DO UPDATE
        SET minimum=EXCLUDED.minimum,unit=EXCLUDED.unit,enabled=EXCLUDED.enabled,revision=recurring_preferences.revision+1`,
        [home,data.ingredient,data.minimum,data.unit,data.enabled]);
    } else {
      const {today,week}=period();
      if (week!==data.week) throw new FamilyRefusal(409,"La semaine a changé.");
      const requested=data.action==="batch" ? data.items : [data];
      const current=new Map((await habits(db,user.id,home,week,today)).map(row=>[row.id,row]));
      // Revalider ensemble les quantités affichées, sous le verrou du foyer.
      const selected=requested.map(item=>{
        const row=current.get(item.ingredient);
        if (!row || row.unit!==item.unit || row.revision!==item.revision || row.quantity!==item.quantity)
          throw new FamilyRefusal(409,"La liste ou le stock a changé. Vérifiez les nouvelles propositions.");
        return row;
      });
      for (const row of selected) {
        // Compléter une ligne éditable, sans toucher à ce qui est déjà dans le panier.
        const merged=await db.query(`UPDATE shopping_extras SET quantity=quantity+$5 WHERE id=(
          SELECT id FROM shopping_extras WHERE household_id=$1 AND week_start=$2 AND ingredient_id=$3
            AND unit=$4 AND NOT checked AND stored_at IS NULL AND quantity+$5<=100000
          ORDER BY id LIMIT 1 FOR UPDATE)`,[home,week,row.id,row.unit,row.quantity]);
        if (!merged.rowCount) await db.query(`INSERT INTO shopping_extras(user_id,week_start,ingredient_id,name,quantity,unit)
          VALUES($1,$2,$3,$4,$5,$6)`,[user.id,week,row.id,row.name,row.quantity,row.unit]);
      }
    }
    return NextResponse.json({ok:true});
  });
}
