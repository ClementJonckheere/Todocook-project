import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query, randomUUID, type TestUser } from "../support/api-harness";
import * as homes from "@/app/api/household/route";
import * as stock from "@/app/api/pantry/route";
import * as courses from "@/app/api/shopping-list/route";
import * as checks from "@/app/api/shopping-list/checks/route";
import * as putAway from "@/app/api/shopping-list/put-away/route";
import * as extras from "@/app/api/shopping-list/extras/route";
import * as lists from "@/app/api/shopping-lists/route";
import * as plans from "@/app/api/meal-plans/route";
import * as dishes from "@/app/api/meal-preps/route";
import * as recipe from "@/app/api/recipes/[id]/route";
import * as account from "@/app/api/account/route";

const week = "2027-01-04";
const send = (handler: Parameters<typeof call>[0], u: TestUser, body: object, method = "POST") =>
  call(handler, "/x", { token: u.token, method, body });
const get = async (handler: Parameters<typeof call>[0], u: TestUser, params = {}) =>
  (await call(handler, "/x", { token: u.token, query: params })).body;
const home = async (u: TestUser) => (await get(homes.GET, u)).home.id;
const read = (u: TestUser, id: number) => call(recipe.GET, "/x", { token: u.token, params: { id } });
const join = async (a: TestUser, b: TestUser) => {
  const id = await home(a);
  const { token } = (await send(homes.POST, a, { home: id, action: "invite" })).body;
  expect((await send(homes.POST, b, { home: await home(b), action: "join", token })).status).toBe(200);
  return id;
};
const range = { startDate: week, endDate: week, today: week };

describeDb("Cuisine du foyer", () => {
  afterAll(closeDb);
  it("met de côté les stocks individuels, regroupe les besoins et ne range qu’une fois", async () => {
    const a = await createUser("cuisine1"), b = await createUser("cuisine2"), stranger = await createUser("autre");
    const { id } = await createIngredient();
    const add = (u: TestUser, quantity: number) => send(stock.POST, u, { ingredient_id: id, quantity, unit: "g" });
    await add(a, 100);
    await add(b, 650);
    const original = await home(b);
    const family = await join(a,b);
    expect((await get(stock.GET,b))[0].quantity).toBe(100);
    await add(b, 50);
    expect(await get(stock.GET,a)).toMatchObject([{ quantity: 150 }]);
    expect(await get(stock.GET,stranger)).toEqual([]);
    const dish = await createRecipe(null, { servings: 1, ingredients: [{ id, quantity: 200 }] });
    for (const who of [a,b]) {
      expect((await send(plans.POST, who, { date: week, recipe_id: dish.id })).status).toBe(201);
    }
    for (const who of [a,b]) {
      expect(await get(courses.GET,who,range)).toMatchObject([{ id, total_needed: 400, to_buy: 250 }]);
      expect(await get(plans.GET,who,{ startDate: week, endDate: week })).toHaveLength(1);
    }
    expect(await get(courses.GET,stranger,range)).toEqual([]);
    await send(checks.PUT,a,{ week, ingredient_id: id, quantity: 250, unit: "g", checked: true }, "PUT");
    expect(await get(checks.GET,b,{ week })).toHaveLength(1);
    const basket = { week, items: [{ source: "check", ingredient_id: id, list_unit: "g", quantity: 250, unit: "g", storage: "frais" }] };
    expect((await send(putAway.POST,b,basket)).status).toBe(200);
    expect((await send(putAway.POST,a,basket)).status).toBe(409);
    expect(await get(stock.GET,a)).toMatchObject([{ quantity: 400 }]);
    await send(extras.POST,b,{ week, name: "Savon" });
    await send(lists.POST,a,{ title: "Vacances" });
    expect(await get(extras.GET,a,{ week })).toMatchObject([{ name: "Savon" }]);
    expect(await get(lists.GET,b)).toMatchObject([{ title: "Vacances" }]);
    const item = (await get(stock.GET,a))[0];
    expect((await send(homes.POST,a,{ action: "remove", home: family, id: b.id })).status).toBe(200);
    expect(await home(b)).toBe(original);
    expect(await get(stock.GET,b)).toMatchObject([{ quantity: 650 }]);
    expect(await get(lists.GET,b)).toEqual([]);
    expect(await get(extras.GET,b,{ week })).toEqual([]);
    expect((await call(stock.DELETE,"/x",{ method: "DELETE", token: b.token, query: { id: item.id } })).status).toBe(404);
    expect(await get(stock.GET,a)).toMatchObject([{ quantity: 400 }]);
  });

  it("réserve les recettes au foyer choisi et fige les anciens repas au retrait du partage", async () => {
    const a = await createUser("auteur"), b = await createUser("lecteur"), c = await createUser("externe");
    const id = await join(a,b);
    const r = await createRecipe(a, { ingredients: [{ id: (await createIngredient()).id }] });
    const share = (user: TestUser, shared: boolean) => send(homes.POST,user,{ home: id, action: "shareRecipe", id: r.id, shared });
    expect((await read(b,r.id)).status).toBe(404);
    expect((await share(b,true)).status).toBe(404);
    expect((await share(a,true)).status).toBe(200);
    expect((await read(b,r.id)).body.is_owner).toBe(false);
    expect((await read(c,r.id)).status).toBe(404);
    await send(plans.POST,b,{ date: week, recipe_id: r.id });
    expect((await share(a,false)).status).toBe(200);
    expect((await read(b,r.id)).status).toBe(404);
    await query("UPDATE recipes SET name='Version privée' WHERE id=$1",[r.id]);
    expect(await get(plans.GET,b)).toMatchObject([{ recipe_name: r.name }]);
    expect((await share(a,true)).status).toBe(200);
    await send(homes.POST,b,{ home: id, action: "leave" });
    expect((await read(b,r.id)).status).toBe(404);
  });

  it("partage les portions sans exposer le planning ni recréditer les portions consommées", async () => {
    const a = await createUser("chef"), b = await createUser("convive"), c = await createUser("tiers");
    await join(a,b);
    const rice = await createIngredient();
    const r = await createRecipe(null,{ servings: 1, ingredients: [{ id: rice.id, quantity: 100 }] });
    await send(stock.POST,a,{ ingredient_id: rice.id, quantity: 1000, unit: "g" });
    const plan = (await send(plans.POST,a,{ date: week, recipe_id: r.id })).body;
    const cooked = await send(dishes.POST,a,{ today: week, portions: 4, meal_plan_id: plan.id, request_id: randomUUID() });
    expect(cooked.status).toBe(201);
    const prep_id = cooked.body.prep.id;
    expect(await get(dishes.GET,b,{ today: week })).toMatchObject([{ available: 3, plans: [] }]);
    expect(await get(dishes.GET,c,{ today: week })).toEqual([]);
    const eat = { prep_id, today: week, date: week, eaten: true, planned_portions: 2 };
    expect((await send(plans.POST,c,eat)).status).toBe(404);
    expect((await send(plans.POST,b,eat)).status).toBe(201);
    expect(await get(stock.GET,a)).toMatchObject([{ quantity: 600 }]);
    expect(await get(dishes.GET,a,{ today: week })).toMatchObject([{ available: 1 }]);
    expect((await call(dishes.DELETE,"/x",{ method: "DELETE", token: a.token, query: { id: prep_id } })).status).toBe(409);
    expect((await send(account.DELETE,b,{ password: b.password, confirmation: "SUPPRIMER" }, "DELETE")).status).toBe(200);
    expect(await get(dishes.GET,a,{ today: week })).toMatchObject([{ available: 1 }]);
  });
});
