import { preferenceSchema, readPreferences, savePreferences, verifyChoices } from "@/lib/week-preferences-server";
import { totalPortions } from "@/lib/family-meal";
import { householdPrices } from "@/lib/budget-prices";
import { packSize, remainingPack, purchase } from "@/lib/purchase";
import { activePreps, lockPrep } from "@/lib/meal-prep-server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { addDays, formatISO, parseISO } from "date-fns";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { query } from "@/lib/db";
import { familyTransaction } from "@/lib/family-route";
import { createFamilyMeal, FamilyRefusal } from "@/lib/family-meals-server";
import { lockKitchen } from "@/lib/kitchen";
import { familyMealCreateSchema, isoDate } from "@/lib/schemas";
import { mainDish } from "@/lib/season";
import { inventory, slotKey, take, type Dish, type Slot, type WeekData } from "@/lib/week-plan";
import { plannedNeeds } from "@/lib/planned-needs";
import { convertQuantity } from "@/lib/pantry-sync";
import { todayInAppTimezone } from "@/lib/timezone";
import type { DateType } from "@/lib/expiry";

export const dynamic = "force-dynamic";
const week = z.object({ start: isoDate });
const endOf = (start: string) => formatISO(addDays(parseISO(start), 6), { representation: "date" });
const bookedSql = `SELECT to_char(m.date,'YYYY-MM-DD') AS date, m.meal_type, r.name, r.id AS recipe_id
  FROM meal_plans m JOIN recipes r ON r.id=m.recipe_id
  WHERE m.user_id=$1 AND m.family_meal_id IS NULL AND m.date BETWEEN $2 AND $3
  UNION ALL SELECT to_char(f.date,'YYYY-MM-DD'), f.meal_type, r.name, r.id AS recipe_id
  FROM family_meals f JOIN recipes r ON r.id=f.recipe_id
  WHERE f.household_id=home_of($1) AND f.date BETWEEN $2 AND $3`;
type Food = { id: number; name: string; barcode: string | null; unit: string };
function normalize(i: Food, amount: number, unit: string) {
  const value = convertQuantity(i, Number(amount), unit, i.unit);
  return { key: i.id + ":" + (value === null ? unit : i.unit), quantity: value ?? Number(amount) };
}

export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const params = parseQuery(request, week);
  if (params.response) return params.response;
  const { start } = params.data;
  const end = endOf(start), today = todayInAppTimezone();
  const [booked, catalog, lots, needs, prepared, rates, paid, recent, preferences] = await Promise.all([
    query<Slot & { name: string }>(bookedSql, [user.id, start, end]),
    query<Food & { package_quantity: number | null; package_unit: string | null; recipe: number; title: string; minutes:number|null; favorite: boolean; amount: number; measure: string }>(
      `SELECT r.id AS recipe, r.name AS title, r.prep_time+r.cook_time AS minutes, fav.recipe_id IS NOT NULL AS favorite,
        i.id, i.name, i.unit, i.barcode, i.package_quantity, i.package_unit, ri.quantity / GREATEST(r.servings,1) AS amount, COALESCE(ri.unit,'g') AS measure
       FROM recipes r JOIN recipe_ingredients ri ON ri.recipe_id=r.id JOIN ingredients i ON i.id=ri.ingredient_id
       LEFT JOIN recipe_favorites fav ON fav.recipe_id=r.id AND fav.user_id=$1
       WHERE r.is_public OR r.shared_household_id=home_of($1) ORDER BY r.id, i.id`, [user.id]),
    query<Food & { amount: number; measure: string; expiry: string | null; kind: DateType }>(
      `SELECT i.id, i.name, i.barcode, i.unit, l.quantity AS amount, p.unit AS measure,
        to_char(l.expires_at,'YYYY-MM-DD') AS expiry, l.date_type AS kind
       FROM pantry_items p JOIN pantry_lots l ON l.pantry_item_id=p.id JOIN ingredients i ON i.id=p.ingredient_id
       WHERE p.household_id=home_of($1) ORDER BY l.expires_at NULLS LAST, l.id`, [user.id]),
    plannedNeeds(user.id, start, end, today),
    activePreps(user.id, today),
    householdPrices(user.id),
    query<{paid:number}>(`SELECT COALESCE(SUM((l->>'cents')::bigint),0)::float8 AS paid
      FROM grocery_receipts r CROSS JOIN LATERAL jsonb_array_elements(r.lines) l
      WHERE r.household_id=home_of($1) AND r.day BETWEEN $2 AND $3 AND l->>'food'='true'`,[user.id,start,end]),
    query<{name:string}>(bookedSql,[user.id,formatISO(addDays(parseISO(start),-7),{representation:"date"}),
      formatISO(addDays(parseISO(start),-1),{representation:"date"})]),
    readPreferences(user.id),
  ]);
  const stock = inventory(lots.rows.map(l => ({ ...normalize(l, l.amount, l.measure), expiry: l.expiry, kind: l.kind })));
  // Seul le manque de la semaine affichée ouvre des paquets prévisionnels.
  const carry = new Map<string, number>();
  const budget = { ...rates, paid:paid.rows[0].paid, bookedCost: 0, incomplete: false };
  for (const n of needs.rows) {
    const line = normalize(n, n.needed, n.recipe_unit);
    // Un repas passé encore en attente utilise uniquement le stock utilisable aujourd’hui.
    const used = take(stock, line, n.date < today ? today : n.date, 1, true);
    const pack = packSize(n, line.key.split(":")[1]);
    if (n.date >= start) {
      const missing = (1 - used.ratio) * line.quantity;
      const balance = carry.get(line.key) ?? 0;
      if (missing > balance + 1e-8) {
        const amount = missing - balance;
        const price = rates.prices[line.key];
        if (price) budget.bookedCost += (purchase(amount,pack)?.quantity ?? amount) * price;
        else budget.incomplete = true;
      }
      if (pack) carry.set(line.key, remainingPack(balance, missing, pack));
    }
  }
  const recipes = new Map<number, Dish>();
  for (const row of catalog.rows) {
    if (!recipes.has(row.recipe)) recipes.set(row.recipe, { id: row.recipe, name: row.title, minutes:row.minutes, favorite: row.favorite, foods: [], needs: [] });
    const dish = recipes.get(row.recipe)!;
    const line = normalize(row, row.amount, row.measure);
    const same = dish.needs.find(n => n.key === line.key);
    if (same) same.quantity += line.quantity;
    else { dish.needs.push({ ...line, pack: packSize(row, line.key.split(":")[1]) }); dish.foods.push(row.name); }
  }
  const shared = new Set(catalog.rows.map(r=>r.recipe));
  const preps = prepared.filter(p => p.storage === "frais" && p.available > 0 && p.use_by >= start && p.use_by >= today && p.cooked_on <= end)
    .map(({id, recipe_id, recipe_name, available, cooked_on, use_by}) => ({id, recipe_id, recipe_name, available, cooked_on, use_by, shareable:shared.has(recipe_id)}));
  const data: WeekData = { preferences, recent:recent.rows.map(r=>r.name), budget, preps, carry: [...carry], booked: booked.rows, recipes: [...recipes.values()].filter(r => r.needs.length >= 2 && mainDish(r.name)),
    lots: [...stock.values()].flat().filter(l => l.quantity > 0) };
  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
}

const batch = week.extend({ meals: z.array(familyMealCreateSchema.and(z.object({ family_prep:z.literal(true).optional(), prep_id: z.number().int().positive().max(2147483647).optional() }))).min(1).max(14) });
export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, batch);
  if (parsed.response) return parsed.response;
  const { start, meals } = parsed.data;
  const end = endOf(start);
  const keys = meals.map(m => m.date + "/" + m.meal_type);
  if (new Set(keys).size !== meals.length || new Set(meals.map(m => m.request_id)).size !== meals.length ||
    meals.some(m => (m.family_prep && !m.prep_id) || !m.home || m.date < start || m.date > end || !["dejeuner","diner"].includes(m.meal_type))) {
    return NextResponse.json({ error: "Créneaux invalides ou en double." }, { status: 400 });
  }
  return familyTransaction("POST /api/week-plan", async client => {
    await lockKitchen(client, user.id);
    const replay = await client.query(
      `SELECT request_id, recipe_id, source_prep_id AS source, source_prep_id IS NOT NULL AS reused, to_char(date,'YYYY-MM-DD') AS day, meal_type, household_id FROM family_meals
       WHERE household_id=home_of($1) AND created_by=$1 AND request_id=ANY($2::uuid[])
       UNION ALL SELECT request_id, recipe_id, prep_id, false, to_char(date,'YYYY-MM-DD'), meal_type, household_id FROM meal_plans
       WHERE user_id=$1 AND household_id=home_of($1) AND family_meal_id IS NULL AND prep_id IS NOT NULL AND request_id=ANY($2::uuid[])`,
      [user.id, meals.map(m => m.request_id)]);
    if (replay.rows.length && meals.every(m => replay.rows.some(r => r.request_id === m.request_id && r.recipe_id === m.recipe_id &&
      r.source === (m.prep_id ?? null) && r.reused===!!m.family_prep && r.day === m.date && r.meal_type === m.meal_type && r.household_id === m.home))) return NextResponse.json({ count: meals.length });
    const occupied = await client.query<Slot>(bookedSql, [user.id, start, end]);
    if (replay.rows.length || occupied.rows.some(s => keys.includes(slotKey(s))) || meals.some(m => m.date < todayInAppTimezone())) {
      throw new FamilyRefusal(409, "La semaine a changé. Actualisez les propositions.");
    }
    const home = (await client.query("SELECT home_of($1) AS id", [user.id])).rows[0].id;
    const today = todayInAppTimezone();
    await verifyChoices(client,user.id,meals);
    for (const meal of meals) {
      if (!meal.prep_id) {
        await createFamilyMeal(client, user.id, meal);
        continue;
      }
      if (meal.family_prep) {
        const prep = await lockPrep(client,user.id,meal.prep_id,today);
        if (!prep || meal.recipe_id!==prep.recipe_id || prep.storage!=="frais" ||
            totalPortions(meal)>prep.available+1e-8 || meal.date<prep.cooked_on || meal.date>prep.use_by)
          throw new FamilyRefusal(409,"Ces restes ne sont plus disponibles. Actualisez la semaine.");
        const {id} = await createFamilyMeal(client,user.id,meal);
        await client.query("UPDATE family_meals SET source_prep_id=$1 WHERE id=$2",[prep.id,id]);
        continue;
      }
      // Les restes sont réservés au compte qui les consommera, comme dans la fiche du plat.
      if (meal.home !== home || meal.members.length !== 1 || meal.members[0].id !== user.id || meal.profiles.length || meal.guests) {
        throw new FamilyRefusal(409, "Réservez les restes pour vous uniquement.");
      }
      const prep = await lockPrep(client, user.id, meal.prep_id, today);
      const portions = meal.members[0].portions;
      if (!prep || prep.recipe_id !== meal.recipe_id || prep.storage !== "frais" || portions > prep.available + 1e-8 ||
          meal.date > prep.use_by || meal.date < prep.cooked_on) {
        throw new FamilyRefusal(409, "Ces restes ne sont plus disponibles. Actualisez la semaine.");
      }
      await client.query(
        `INSERT INTO meal_plans (user_id, recipe_id, date, meal_type, planned_portions, prep_id, request_id,
          nutrition_per_portion, ingredients_per_portion) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [user.id,prep.recipe_id,meal.date,meal.meal_type,portions,prep.id,meal.request_id,
          JSON.stringify(prep.nutrition_per_portion),JSON.stringify(prep.ingredients_per_portion)]);
    }
    return NextResponse.json({ count: meals.length }, { status: 201 });
  });
}

export async function PUT(request:Request) {
  const user=await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE,{status:401});
  const parsed=await parseJsonBody(request,preferenceSchema);
  if (parsed.response) return parsed.response;
  return familyTransaction("Préférences du planning",async client=>{
    await lockKitchen(client,user.id);
    return NextResponse.json(await savePreferences(client,user.id,parsed.data));
  });
}
