import { NextResponse } from "next/server";
import { z } from "zod";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody } from "@/lib/api-validation";
import { query } from "@/lib/db";
import { familyTransaction } from "@/lib/family-route";
import { FamilyRefusal } from "@/lib/family-meals-server";
import { lockKitchen } from "@/lib/kitchen";
import { addPurchase, type PurchaseIngredient } from "@/lib/pantry-add";
import { todayInAppTimezone } from "@/lib/timezone";
import { format, parseISO, startOfWeek } from "date-fns";
import { stockUsability } from "@/lib/expiry";
import { syncShopping } from "@/lib/receipt-shopping";
import { dateTypeSchema, isoDate, shoppingExtrasQuerySchema } from "@/lib/schemas";
import { balanced, type Entry } from "@/lib/receipt-budget";

export const dynamic = "force-dynamic";
const id = z.number().int().positive().max(2147483647);
const price = z.number().int().positive().max(10000000);
const label = z.string().trim().min(1).max(100).refine(v => !/[\r\n]|\d{8}|carte bancaire|waao|numéro de carte|iban|sans contact/i.test(v));
const line = z.object({
  label, food: z.boolean(), count: z.number().int().min(1).max(999), cents: price,
  ingredient: id.optional(), amount: z.number().positive().max(1000000).optional(), unit: z.string().min(1).max(20).optional(),
}).strict().refine(l => l.ingredient ? l.food && !!l.amount && !!l.unit : !l.amount && !l.unit);
const bill = z.object({
  shop: label.transform(s => s.toUpperCase().replace(/\s+/g," ")), day: isoDate,
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/), total: price,
  articles: z.number().int().positive().max(10000), lines: z.array(line).min(1).max(500),
}).strict().refine(balanced, "Le total ou le nombre d’articles ne correspond pas.");
const stockLine = z.object({
  prior:z.object({version:id,already:z.boolean()}).strict().optional(),
  index:z.number().int().min(0).max(499),
  quantity:z.number().positive().max(100000),
  storage:z.enum(["frais","congelateur"]),
  expires_at:isoDate.nullable(),
  date_type:dateTypeSchema,
}).strict().refine(l => !l.date_type || !!l.expires_at);
const schema = z.discriminatedUnion("action", [
  z.object({action:z.literal("checkout"),home:id,bill,week:shoppingExtrasQuerySchema.shape.week,items:z.array(stockLine).min(1).max(500)}).strict(),
  z.object({action:z.literal("store"),week:shoppingExtrasQuerySchema.shape.week.optional(),home:id,id,revision:id,items:z.array(stockLine).min(1).max(500)}).strict(),
  z.object({action:z.literal("edit"),home:id,id,revision:id,bill}).strict(),
  z.object({action:z.literal("add"),home:id,bill}).strict(),
  z.object({action:z.literal("remove"),home:id,id,revision:id.optional()}).strict(),
  z.object({action:z.literal("limit"),home:id,limit:price.nullable(),previous:price.nullable().optional()}).strict(),
]);

export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE,{status:401});
  const result = await query(
    `SELECT h.id AS home, h.weekly_budget_cents AS "limit",
      COALESCE((SELECT json_agg(json_build_object('week',s.week_start,'ingredient',s.ingredient_id,
        'version',s.version,'quantity',s.quantity,'unit',s.unit)) FROM list_storage s WHERE s.household_id=h.id),'[]') AS previous,
      COALESCE((SELECT json_agg(b ORDER BY b.day DESC,b.time DESC) FROM
        (SELECT id,revision,stored_lines,observations,shop,day,purchased_at AS time,total,articles,lines FROM grocery_receipts
          WHERE household_id=h.id ORDER BY day DESC,purchased_at DESC LIMIT 200) b),'[]') AS bills
      FROM households h WHERE h.id=home_of($1)`,[user.id]);
  return NextResponse.json(result.rows[0],{headers:{"Cache-Control":"private, no-store"}});
}

export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE,{status:401});
  const parsed = await parseJsonBody(request,schema,256*1024);
  if (parsed.response) return parsed.response;
  const input = parsed.data;
  return familyTransaction("budget",async client => {
    await lockKitchen(client,user.id);
    if ((await client.query("SELECT home_of($1) AS id",[user.id])).rows[0].id !== input.home)
      throw new FamilyRefusal(409,"Votre foyer a changé. Actualisez la page.");
    if ("bill" in input) {
      const b = input.bill;
      const links = b.lines.filter(l => l.ingredient);
      if (links.length) {
        const ingredients = await client.query("SELECT id,unit FROM ingredients WHERE id=ANY($1::int[])",[links.map(l=>l.ingredient)]);
        if (links.some(l => !ingredients.rows.some(i => i.id===l.ingredient && i.unit===l.unit)))
          throw new FamilyRefusal(400,"Vérifiez les unités et les ingrédients associés.");
      }
    }
    // Le ticket et les lots partagent la transaction et le verrou du foyer.
    let data;
    if (input.action === "checkout" || input.action === "add") {
      const b = input.bill;
      const saved = await client.query(
        `INSERT INTO grocery_receipts(household_id,shop,day,purchased_at,total,articles,lines)
         VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING RETURNING id,revision`,
        [input.home,b.shop,b.day,b.time,b.total,b.articles,JSON.stringify(b.lines)]);
      if (!saved.rowCount) throw new FamilyRefusal(409,"Ticket déjà enregistré dans ce foyer.");
      if (input.action === "add") return NextResponse.json({ok:true});
      const {id, revision} = saved.rows[0] as {id:number;revision:number};
      data = {action:"store" as const, home:input.home, id, revision, week:input.week, items:input.items};
    } else {
      data = input;
    }
    if (data.action === "store" || data.action === "edit") {
      const {rows} = await client.query<{revision:number; lines:Entry[]; stored_lines:number[]}>(
        "SELECT revision,lines,stored_lines FROM grocery_receipts WHERE id=$1 AND household_id=$2 FOR UPDATE",
        [data.id,data.home]);
      const receipt = rows[0];
      if (!receipt) throw new FamilyRefusal(404,"Ticket introuvable.");
      if (receipt.revision !== data.revision) throw new FamilyRefusal(409,"Ce ticket a changé. Vérifiez la dernière version.");
      if (data.action === "store") {
        const indexes = new Set(receipt.stored_lines);
        const ingredients = await client.query<PurchaseIngredient>(
          "SELECT id,name,unit,barcode FROM ingredients WHERE id=ANY($1::int[])",
          [receipt.lines.flatMap(l => l.ingredient ? [l.ingredient] : [])]);
        const today = todayInAppTimezone();
        const week = data.week ?? format(startOfWeek(parseISO(today),{weekStartsOn:1}),"yyyy-MM-dd");
        const previous = await client.query<{ingredient_id:number;version:number}>(
          "SELECT ingredient_id,version FROM list_storage WHERE household_id=$1 AND week_start=$2",[data.home,week]);
        const purchases = new Map<number,{ingredient:PurchaseIngredient;quantity:number}>();
        const pending: {item:z.infer<typeof stockLine>;ingredient:PurchaseIngredient}[] = [];
        for (const item of data.items) {
          if (indexes.has(item.index)) throw new FamilyRefusal(409,"Article déjà rangé ou sélectionné deux fois.");
          const line = receipt.lines[item.index];
          const ingredient = ingredients.rows.find(i => i.id === line?.ingredient);
          if (!line?.food || !ingredient || !line.amount || line.unit !== ingredient.unit || item.quantity > line.amount)
            throw new FamilyRefusal(400,"Vérifiez les associations et quantités du ticket.");
          const prior = previous.rows.find(p=>p.ingredient_id===ingredient.id);
          if (prior?.version !== item.prior?.version)
            throw new FamilyRefusal(409,"Un rangement de la liste a changé. Vérifiez les achats déjà rangés.");
          indexes.add(item.index);
          if (item.prior?.already) continue;
          pending.push({item,ingredient});
          if (stockUsability(item.expires_at,today,item.date_type)==="usable") {
            const quantity = (purchases.get(ingredient.id)?.quantity ?? 0) + item.quantity;
            purchases.set(ingredient.id,{ingredient,quantity});
          }
        }
        const summary = await syncShopping(client,user.id,data.home,week,today,purchases,async()=>{
          for (const {item,ingredient} of pending) {
            const result = await addPurchase(client,user.id,ingredient,item.quantity,ingredient.unit,item.expires_at,item.date_type,item.storage);
            if ("conflict" in result) throw new FamilyRefusal(409,"Unité incompatible avec le stock de "+ingredient.name+".");
          }
        });
        const observations = pending.flatMap(({item,ingredient})=>
          item.storage==="frais" && item.expires_at && item.date_type
            ? [{index:item.index,ingredient:ingredient.id,date:item.expires_at,kind:item.date_type}] : []);
        await client.query("UPDATE grocery_receipts SET stored_lines=$1,revision=revision+1,observations=observations || $4::jsonb WHERE id=$2 AND household_id=$3",
          [[...indexes],data.id,data.home,JSON.stringify(observations)]);
        return NextResponse.json({ok:true,id:data.id,stored:pending.length,week,...summary});
      }
      if (receipt.lines.length !== data.bill.lines.length || receipt.lines.some((old,i) => {
        const next = data.bill.lines[i];
        return old.label !== next.label || old.count !== next.count || old.cents !== next.cents;
      })) throw new FamilyRefusal(400,"Les lignes d’origine du ticket doivent être conservées.");
    }
    if (data.action === "limit") {
      const changed = await client.query(
        "UPDATE households SET weekly_budget_cents=$1 WHERE id=$2 AND ($3::boolean OR weekly_budget_cents IS NOT DISTINCT FROM $4::integer)",
        [data.limit,data.home,data.previous===undefined,data.previous ?? null]);
      if (!changed.rowCount) throw new FamilyRefusal(409,"Le budget a changé dans le foyer. Vérifiez le nouveau montant.");
    } else if (data.action === "remove") {
      const removed = await client.query("DELETE FROM grocery_receipts WHERE id=$1 AND household_id=$2 AND ($3::integer IS NULL OR revision=$3)",[data.id,data.home,data.revision ?? null]);
      if (!removed.rowCount) throw new FamilyRefusal(data.revision ? 409 : 404,"Ticket modifié ou supprimé. Actualisez le budget.");
    } else if (data.action === "edit") {
      const b = data.bill;
      const updated = await client.query(
          `UPDATE grocery_receipts SET lines=$1,revision=revision+1
           WHERE household_id=$2 AND id=$3 AND revision=$4 AND day=$5 AND purchased_at=$6 AND shop=$7 AND total=$8 AND articles=$9`,
          [JSON.stringify(b.lines),data.home,data.id,data.revision,b.day,b.time,b.shop,b.total,b.articles]);
      if (!updated.rowCount) throw new FamilyRefusal(409,"Ce ticket a changé. Vérifiez la dernière version.");
    }
    return NextResponse.json({ok:true});
  });
}
