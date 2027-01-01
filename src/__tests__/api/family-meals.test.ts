import * as shoppingWeek from "@/app/api/shopping-list/week/route";
import { shoppingView } from "@/lib/shopping-view";
import * as weekly from "@/app/api/week-plan/route";
import * as catalog from "@/app/api/recipes/route";
import { parseMealRequest, matchRecipes, suggestDiners } from "@/lib/meal-request";
import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query, randomUUID, type TestUser } from "../support/api-harness";
import * as homes from "@/app/api/household/route";
import * as stock from "@/app/api/pantry/route";
import * as courses from "@/app/api/shopping-list/route";
import * as plans from "@/app/api/meal-plans/route";
import * as dishes from "@/app/api/meal-preps/route";
import * as family from "@/app/api/family-meals/route";
import * as serve from "@/app/api/family-meals/serve/route";
import * as account from "@/app/api/account/route";
import * as recipeRoute from "@/app/api/recipes/[id]/route";

const day = "2026-11-04";
const range = { startDate: "2026-11-02", endDate: "2026-11-08" };
type Handler = Parameters<typeof call>[0];
const send = (handler: Handler, u: TestUser, body: object, method = "POST") => call(handler, "/x", { token: u.token, method, body });
const remove = (handler: Handler, u: TestUser, id: number) => call(handler, "/x", { token: u.token, method: "DELETE", query: { id } });
const get = async (handler: Handler, u: TestUser, params = {}) => (await call(handler, "/x", { token: u.token, query: params })).body;
const home = async (u: TestUser) => (await get(homes.GET, u)).home.id;
const join = async (a: TestUser, b: TestUser) => {
  const id = await home(a);
  const { token } = (await send(homes.POST, a, { home: id, action: "invite" })).body;
  expect((await send(homes.POST, b, { home: await home(b), action: "join", token })).status).toBe(200);
  return id;
};
const stockOf = async (u: TestUser) => Number((await get(stock.GET, u))[0]?.quantity ?? 0);
const toBuy = async (u: TestUser) => (await get(courses.GET, u, { ...range, today: day }))[0]?.to_buy ?? 0;

/** Foyer de deux comptes et d'un enfant (demi-portion), 1 kg d'un ingrédient, recette à 100 g par portion. */
async function setup(label: string) {
  const a = await createUser(`${label}a`), b = await createUser(`${label}b`);
  const homeId = await join(a, b);
  const kid = (await send(homes.POST, a, { home: homeId, action: "profile", name: "Léo", portions: 0.5 })).body.home.profiles[0];
  const ingredient = await createIngredient();
  await send(stock.POST, a, { ingredient_id: ingredient.id, quantity: 1000, unit: "g" });
  // Recette privée partagée avec le foyer : pas de recette publique ajoutée au catalogue des autres tests
  const recipe = await createRecipe(a, { servings: 1, ingredients: [{ id: ingredient.id, quantity: 100 }] });
  await send(homes.POST, a, { home: homeId, action: "shareRecipe", id: recipe.id, shared: true });
  const plan = (extra: object = {}) => send(family.POST, a, {
    recipe_id: recipe.id, date: day, meal_type: "diner", request_id: randomUUID(),
    members: [{ id: a.id, portions: 1 }, { id: b.id, portions: 1 }], profiles: [{ id: kid.id, portions: 0.5 }], guests: 2, ...extra,
  });
  return { a, b, kid, homeId, recipe, ingredient, plan };
}

describeDb("Repas du foyer", () => {
  afterAll(closeDb);
  it("partage le même reste à acheter après conversion, demi-portion, invités, ajouts et coches",async()=>{
    const {a,b,homeId,recipe,ingredient,plan}=await setup("weeklyView");
    const week=range.startDate;
    await query("UPDATE recipe_ingredients SET quantity=0.1,unit='kg' WHERE recipe_id=$1",[recipe.id]);
    await query("UPDATE pantry_lots SET quantity=200 WHERE pantry_item_id IN (SELECT id FROM pantry_items WHERE household_id=$1)",[homeId]);
    expect((await plan()).status).toBe(201);
    await query("INSERT INTO shopping_extras(user_id,week_start,name,checked) VALUES($1,$2,'Savon',false),($1,$2,'Papier',true)",[a.id,week]);
    await query("INSERT INTO shopping_checks(user_id,week_start,ingredient_id,unit,quantity) VALUES($1,$2,$3,'g',250)",[a.id,week,ingredient.id]);
    for (const user of [a,b]) {
      const result=await get(shoppingWeek.GET,user,{week,today:day});
      expect(result.items).toMatchObject([{unit:"g",total_needed:450,in_pantry:200,to_buy:250}]);
      expect(shoppingView(result.items,result.extras,result.checks,true)).toMatchObject({remaining:1,visibleExtras:[{name:"Savon"}]});
    }
    const other=await get(shoppingWeek.GET,await createUser("weeklyElse"),{week,today:day});
    expect(other).toMatchObject({items:[],checks:[],extras:[]});
    expect((await call(shoppingWeek.GET,"/x",{token:a.token,query:{week:day,today:day}})).status).toBe(400);
  });

  it("réserve, sert et annule 3,5 portions sans racheter ni déduire les ingrédients",async()=>{
    const {a,b,homeId,kid,recipe}=await setup("reuse");
    const start="2099-01-05";
    const source=(await query(`INSERT INTO meal_preps(user_id,recipe_id,request_id,cooked_on,use_by,portions,nutrition_per_portion,ingredients_per_portion)
      VALUES ($1,$2,$3,$4,'2099-01-07',4,'{"calories":452}','[]') RETURNING id`,[a.id,recipe.id,randomUUID(),start])).rows[0].id;
    const meal={home:homeId,recipe_id:recipe.id,date:start,meal_type:"diner",request_id:randomUUID(),
      prep_id:source,family_prep:true,members:[{id:a.id,portions:1},{id:b.id,portions:1}],
      guests:1,profiles:[{id:kid.id,portions:0.5}]};
    const save=()=>send(weekly.POST,a,{start,meals:[meal]});
    const read=()=>get(weekly.GET,b,{start});
    expect((await read()).preps[0]).toMatchObject({available:4,shareable:true});
    expect((await save()).status).toBe(201);
    expect((await save()).status).toBe(200);
    expect((await read()).preps[0].available).toBe(0.5);
    expect((await read()).lots[0].quantity).toBe(1000);
    const id=(await get(family.GET,b,{startDate:start,endDate:start}))[0].id;
    expect((await send(family.PATCH,a,{id,members:meal.members,profiles:meal.profiles,guests:2},"PATCH")).status).toBe(409);
    expect((await send(dishes.PATCH,a,{id:source,action:"freeze",today:start},"PATCH")).status).toBe(409);
    expect((await send(weekly.POST,b,{start,meals:[{...meal,date:"2099-01-06",request_id:randomUUID()}]})).status).toBe(409);
    const request={id,request_id:randomUUID(),today:start,storage:"frais"};
    const result=await send(serve.POST,b,request);
    expect(result.status).toBe(201);
    expect(result.body.meal.mine.consumed).toBe(1);
    expect((await send(serve.POST,b,request)).status).toBe(200);
    expect((await read()).preps[0].available).toBe(0.5);
    expect(await stockOf(a)).toBe(1000);
    expect((await remove(serve.DELETE,a,id)).status).toBe(200);
    expect((await read()).preps[0].available).toBe(0.5);
    expect((await remove(family.DELETE,b,id)).status).toBe(200);
    expect((await read()).preps[0].available).toBe(4);
    expect(await stockOf(b)).toBe(1000);
  });


  it("partage le repas, compte chaque convive une fois dans les courses et refuse les étrangers", async () => {
    const { a, b, kid, recipe, plan } = await setup("fam1");
    const stranger = await createUser("fam1x");
    expect(kid.portions).toBe(0.5);
    const created = await plan();
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ recipe_id: recipe.id, guests: 2, mine: { portions: 1, consumed: 0 } });
    for (const who of [a, b]) {
      const [meal] = await get(family.GET, who, range);
      expect(meal.members.map((m: { id: number }) => m.id)).toEqual([a.id, b.id]);
      expect(meal.profiles).toMatchObject([{ name: "Léo", portions: 0.5 }]);
      const [row] = await get(plans.GET, who, range);
      expect(row).toMatchObject({ family_meal_id: meal.id, planned_portions: 1 });
    }
    // 1 + 1 + 0,5 + 2 invités = 4,5 portions de 100 g : 450 g, couverts par le stock de 1 kg
    expect(await toBuy(a)).toBe(0);
    await query("UPDATE pantry_lots SET quantity = 200 WHERE pantry_item_id IN (SELECT id FROM pantry_items WHERE household_id = $1)", [await home(a)]);
    expect(await toBuy(b)).toBe(250);
    expect(await get(family.GET, stranger, range)).toEqual([]);
    expect((await send(family.PATCH, stranger, { id: created.body.id, members: [{ id: stranger.id, portions: 1 }] }, "PATCH")).status).toBe(404);
    expect((await send(family.PATCH, a, { id: created.body.id, members: [{ id: stranger.id, portions: 1 }] }, "PATCH")).status).toBe(409);
  });

  it("ne crée pas deux repas après une coupure et refuse une recette privée non partagée", async () => {
    const { a, homeId, plan } = await setup("fam2");
    const request_id = randomUUID();
    expect((await plan({ request_id })).status).toBe(201);
    expect((await plan({ request_id })).status).toBe(200);
    expect(await get(family.GET, a, range)).toHaveLength(1);
    const secret = await createRecipe(a, { servings: 2 });
    expect((await plan({ recipe_id: secret.id })).status).toBe(409);
    await send(homes.POST, a, { home: homeId, action: "shareRecipe", id: secret.id, shared: true });
    expect((await plan({ recipe_id: secret.id })).status).toBe(201);
    expect((await plan({ members: [], profiles: [], guests: 0 })).status).toBe(400);
  });

  it("servi : ingrédients retirés une fois, portions au journal de chacun, reste gardé, annulation exacte", async () => {
    const { a, b, plan } = await setup("fam3");
    const meal = (await plan()).body;
    const later = (await plan({ date: "2026-11-06" })).body;
    expect((await send(serve.POST, a, { id: later.id, request_id: randomUUID(), today: day })).status).toBe(400);
    expect((await send(serve.POST, a, { id: meal.id, request_id: randomUUID(), cooked: 4, today: day })).status).toBe(400);
    const request_id = randomUUID();
    const served = await send(serve.POST, b, { id: meal.id, request_id, cooked: 6, today: day });
    expect(served.status).toBe(201);
    expect(served.body).toMatchObject({ kept: 1.5, meal: { mine: { consumed: 1 } } });
    expect(await stockOf(a)).toBe(400);
    expect((await send(serve.POST, b, { id: meal.id, request_id, cooked: 6, today: day })).status).toBe(200);
    expect((await send(serve.POST, a, { id: meal.id, request_id: randomUUID(), today: day })).status).toBe(409);
    expect(await stockOf(a)).toBe(400);
    const [mine] = (await get(plans.GET, a, range)).filter((row: { family_meal_id: number }) => row.family_meal_id === meal.id);
    expect(mine).toMatchObject({ consumed_portions: 1, prep_id: served.body.prep_id });
    const [prep] = await get(dishes.GET, a, { today: day });
    expect(prep).toMatchObject({ id: served.body.prep_id, portions: 6, remaining: 1.5, available: 1.5 });
    // Chacun corrige sa portion : la part non mangée reste dans le plat
    expect((await send(plans.PATCH, a, { id: mine.id, portions: 0, today: day }, "PATCH")).status).toBe(200);
    expect((await get(dishes.GET, b, { today: day }))[0]).toMatchObject({ remaining: 2.5 });
    expect((await remove(family.DELETE, a, meal.id)).status).toBe(409);
    expect((await remove(dishes.DELETE, b, served.body.prep_id)).status).toBe(409);
    expect((await remove(serve.DELETE, a, meal.id)).status).toBe(200);
    expect(await stockOf(a)).toBe(1000);
    expect((await get(plans.GET, b, range)).every((row: { consumed_portions: number }) => row.consumed_portions === 0)).toBe(true);
    expect(await get(dishes.GET, a, { today: day })).toEqual([]);
    expect((await remove(serve.DELETE, a, meal.id)).status).toBe(200);
  });

  it("« J’ai mangé » sur un repas du foyer le sert pour tous, une seule fois", async () => {
    const { a, b, plan } = await setup("fam4");
    const meal = (await plan()).body;
    const row = (await get(plans.GET, b, range))[0];
    expect((await send(plans.PATCH, b, { id: row.id, portions: 0, today: day }, "PATCH")).status).toBe(200);
    expect(await stockOf(a)).toBe(1000);
    expect((await send(plans.PATCH, b, { id: row.id, portions: 1, today: day }, "PATCH")).status).toBe(200);
    // Les 4,5 portions du repas retirées une seule fois, même si l'envoi est répété
    expect(await stockOf(a)).toBe(550);
    expect((await send(plans.PATCH, b, { id: row.id, portions: 1, today: day }, "PATCH")).status).toBe(200);
    expect(await stockOf(a)).toBe(550);
    // Rien n'a été cuisiné en plus : pas de portion supplémentaire à prendre dans le plat
    expect((await send(plans.PATCH, b, { id: row.id, portions: 2, today: day }, "PATCH")).status).toBe(409);
    const [after] = await get(family.GET, a, range);
    expect(after).toMatchObject({ id: meal.id, mine: { consumed: 1 } });
    expect(after.prep_id).not.toBeNull();
    expect((await send(dishes.POST, a, { request_id: randomUUID(), meal_plan_id: after.mine.meal_plan_id, portions: 8, today: day })).status).toBe(409);
  });

  it("convives modifiables avant le service, départ du foyer et retrait d’un convive", async () => {
    const { a, b, homeId, plan } = await setup("fam5");
    const meal = (await plan()).body;
    const updated = await send(family.PATCH, b, { id: meal.id, members: [{ id: a.id, portions: 1.5 }], profiles: [], guests: 0 }, "PATCH");
    expect(updated.status).toBe(200);
    expect(updated.body).toMatchObject({ members: [{ id: a.id, portions: 1.5 }], profiles: [], guests: 0, mine: null });
    expect(await get(plans.GET, b, range)).toEqual([]);
    expect(await toBuy(a)).toBe(0);
    await send(family.PATCH, a, { id: meal.id, members: [{ id: a.id, portions: 1 }, { id: b.id, portions: 1 }] }, "PATCH");
    // b se retire : le repas reste pour a
    const row = (await get(plans.GET, b, range))[0];
    expect((await remove(plans.DELETE, b, row.id)).status).toBe(200);
    expect((await get(family.GET, a, range))[0].members).toHaveLength(1);
    await send(family.PATCH, a, { id: meal.id, members: [{ id: a.id, portions: 1 }, { id: b.id, portions: 1 }] }, "PATCH");
    expect((await send(homes.POST, b, { home: homeId, action: "leave" })).status).toBe(200);
    expect(await get(plans.GET, b, range)).toEqual([]);
    expect((await get(family.GET, a, range))[0].members).toMatchObject([{ id: a.id }]);
    expect(await get(family.GET, b, range)).toEqual([]);
    // Le dernier convive se retire : le repas disparaît
    const last = (await get(plans.GET, a, range))[0];
    expect((await remove(plans.DELETE, a, last.id)).status).toBe(200);
    expect(await get(family.GET, a, range)).toEqual([]);
  });

  it("garde le repas lisible quand l’auteur arrête de partager sa recette", async () => {
    const { a, b, homeId, plan } = await setup("fam6");
    const own = await createRecipe(b, { servings: 1 });
    await send(homes.POST, b, { home: homeId, action: "shareRecipe", id: own.id, shared: true });
    const meal = (await plan({ recipe_id: own.id })).body;
    await send(homes.POST, b, { home: homeId, action: "shareRecipe", id: own.id, shared: false });
    const [after] = await get(family.GET, a, range);
    expect(after.id).toBe(meal.id);
    expect(after.recipe_id).not.toBe(own.id);
    expect(after.recipe_name).toBe(own.name);
    const rows = await get(plans.GET, a, range);
    expect(rows.find((row: { family_meal_id: number }) => row.family_meal_id === meal.id).recipe_id).toBe(after.recipe_id);
    // La copie figée reste lisible par les membres (« Voir la recette »), l'originale redevient privée
    const read = (u: TestUser, id: number) => call(recipeRoute.GET, "/x", { token: u.token, params: { id } });
    expect((await read(a, after.recipe_id)).status).toBe(200);
    expect((await read(a, own.id)).status).toBe(404);
    expect((await read(await createUser("fam6x"), after.recipe_id)).status).toBe(404);
  });

  it("deux « J’ai mangé » simultanés : le repas est servi une fois et aucun ne reçoit d’erreur", async () => {
    const { a, b, plan } = await setup("fam7");
    await plan();
    const mineA = (await get(plans.GET, a, range))[0], mineB = (await get(plans.GET, b, range))[0];
    const results = await Promise.all([
      send(plans.PATCH, a, { id: mineA.id, portions: 1, today: day }, "PATCH"),
      send(plans.PATCH, b, { id: mineB.id, portions: 1, today: day }, "PATCH"),
    ]);
    expect(results.map((r) => r.status)).toEqual([200, 200]);
    expect(await stockOf(a)).toBe(550);
    const [{ n }] = (await query<{ n: number }>("SELECT COUNT(*)::int AS n FROM meal_preps WHERE user_id = ANY($1)", [[a.id, b.id]])).rows;
    expect(n).toBe(1);
  });

  it("n’annule pas le service quand un convive a supprimé son compte depuis", async () => {
    const { a, b, plan } = await setup("fam8");
    const meal = (await plan()).body;
    expect((await send(serve.POST, a, { id: meal.id, request_id: randomUUID(), today: day })).status).toBe(201);
    expect(await stockOf(a)).toBe(550);
    expect((await send(account.DELETE, b, { password: b.password, confirmation: "SUPPRIMER" }, "DELETE")).status).toBe(200);
    const refused = await remove(serve.DELETE, a, meal.id);
    expect(refused.status).toBe(409);
    expect(refused.body.error).toMatch(/supprimé son compte/);
    expect(await stockOf(a)).toBe(550);
  });

  it("protège le repas des profils sans ligne de planning personnel", async () => {
    const { a, b, recipe, plan } = await setup("fam9");
    const meal = await plan({ members: [], guests: 11 });
    expect(meal.status).toBe(201);
    expect(await toBuy(b)).toBe(150);
    const deleted = await call(recipeRoute.DELETE, "/x", { token: a.token, method: "DELETE", params: { id: recipe.id } });
    expect(deleted.status).toBe(409);
    expect((await send(account.DELETE, a, { password: a.password, confirmation: "SUPPRIMER" }, "DELETE")).status).toBe(200);
    expect(await get(family.GET, b, range)).toMatchObject([{ id: meal.body.id, guests: 11 }]);
    expect(await toBuy(b)).toBe(150);
  });

  it("ne rend pas privée une recette publique planifiée pour des invités seuls", async () => {
    const { a, ingredient, plan } = await setup("fam10");
    const pub = await createRecipe(a, { isPublic: true, ingredients: [{ id: ingredient.id }] });
    expect((await plan({ recipe_id: pub.id, members: [], profiles: [] })).status).toBe(201);
    const edit = await call(recipeRoute.PUT, "/x", {
      method: "PUT", token: a.token, params: { id: pub.id },
      body: { name: "Version privée", is_public: false, ingredients: [{ ingredient_id: ingredient.id, quantity: 200 }] },
    });
    expect(edit.status).toBe(409);
  });

  it("retire les repas non servis devenus vides, sans effacer ceux des invités", async () => {
    const { a, b, homeId, kid, plan } = await setup("fam11");
    await plan({ members: [], guests: 0 });
    await plan({ members: [{ id: b.id, portions: 1 }], profiles: [], guests: 0 });
    const kept = await plan({ members: [], profiles: [], guests: 1 });
    await send(homes.POST, a, { home: homeId, action: "removeProfile", id: kid.id });
    await send(homes.POST, b, { home: homeId, action: "leave" });
    expect((await get(family.GET, a, range)).map((meal: { id: number }) => meal.id)).toEqual([kept.body.id]);
  });

  it("évite une double inscription par deux adultes pour un même créneau", async () => {
    const { a, b, recipe, kid, plan } = await setup("fam12");
    const first = await plan();
    const duplicate = await send(family.POST, b, {
      recipe_id: recipe.id, date: day, meal_type: "diner", request_id: randomUUID(),
      members: [{ id: b.id, portions: 1 }], profiles: [{ id: kid.id, portions: 0.5 }],
    });
    expect(duplicate.status).toBe(409);
    const second = await plan({ members: [], profiles: [], guests: 1 });
    expect(second.status).toBe(201);
    expect((await send(family.PATCH, a, { id: second.body.id, members: [{ id: b.id, portions: 1 }] }, "PATCH")).status).toBe(409);
    expect((await send(family.PATCH, b, { id: first.body.id, members: [{ id: a.id, portions: 1 }] }, "PATCH")).status).toBe(200);
  });

  it("refuse avant enregistrement une quantité que le service ne peut pas cuisiner", async () => {
    const { a, homeId, plan } = await setup("fam13");
    for (let i = 0; i < 5; i++) await send(homes.POST, a, { home: homeId, action: "profile", name: "P" + i });
    const profiles = (await get(homes.GET, a)).home.profiles.map(({ id }: { id: number }) => ({ id, portions: 10 }));
    expect((await plan({ profiles, guests: 50 })).status).toBe(400);
  });

  it("refuse un formulaire resté ouvert sur un autre foyer, même sans convive nommé", async () => {
    const { a, plan, homeId } = await setup("fam14");
    expect((await plan({ home: homeId + 1, guests: 2, members: [], profiles: [] })).status).toBe(409);
    expect(await get(family.GET, a, range)).toEqual([]);
  });

  it("passe de la phrase au stock commun sans exposer de recette privée", async () => {
    const { a, b, homeId, recipe, ingredient } = await setup("phrase");
    const privateDish = await createRecipe(a, { name: "Lasagnes confidentielles" });
    await query("UPDATE recipes SET name='Lasagnes du dimanche' WHERE id=$1", [recipe.id]);
    const choices = await get(catalog.GET, b, { picker: 1 });
    expect(choices.map((r: { id: number }) => r.id)).not.toContain(privateDish.id);
    const req = parseMealRequest("Je voudrais des lasagnes vendredi soir pour quatre personnes", "2026-11-04");
    const match = matchRecipes(choices, req.dish).find(r => r.id === recipe.id);
    expect(match).toBeDefined();
    expect(match).not.toHaveProperty("instructions");
    const { diners } = suggestDiners(req, (await get(homes.GET, b)).home, b.id);
    await query("UPDATE pantry_lots SET quantity=200 WHERE pantry_item_id IN (SELECT id FROM pantry_items WHERE household_id=$1)", [homeId]);
    const res = await send(family.POST, b, {
      ...diners, home: homeId, date: req.date, meal_type: req.slot, recipe_id: match!.id, request_id: randomUUID(),
    });
    expect(res.status).toBe(201);
    expect(await get(family.GET, a, range)).toMatchObject([{ date: "2026-11-06", meal_type: "diner", guests: 1 }]);
    // Deux adultes, un enfant à demi-portion, un invité. 350 g moins les 200 g disponibles.
    expect(await get(courses.GET, a, { ...range, today: day })).toMatchObject([{ id: ingredient.id, total_needed: 350, to_buy: 150 }]);
  });
});
