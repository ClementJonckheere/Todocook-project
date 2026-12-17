import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query, randomUUID, type TestUser } from "../support/api-harness";
import * as mealPreps from "@/app/api/meal-preps/route";
import * as pantrySync from "@/lib/pantry-sync";
import * as mealPlans from "@/app/api/meal-plans/route";
import * as shoppingList from "@/app/api/shopping-list/route";

describeDb("Plats cuisinés en avance", () => {
  afterAll(closeDb);

  /** Recette de 2 portions (400 kcal la portion) : 100 g de riz et 150 g de poulet par portion, 1 kg de chaque en stock */
  async function setup(label: string) {
    const user = await createUser(label);
    const riz = await createIngredient({ name: `Riz ${label}` });
    const poulet = await createIngredient({ name: `Poulet ${label}` });
    const recipe = await createRecipe(user, { servings: 2, ingredients: [{ id: riz.id, quantity: 200 }, { id: poulet.id, quantity: 300 }] });
    for (const id of [riz.id, poulet.id]) {
      await query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit) VALUES ($1, $2, 1000, 'g')", [user.id, id]);
    }
    const plan = (await call(mealPlans.POST, "/x", { method: "POST", token: user.token, body: { recipe_id: recipe.id, date: "2026-11-04", meal_type: "diner", planned_portions: 2 } })).body;
    return { user, riz, poulet, recipe, plan };
  }
  const stock = async (user: TestUser, ingredientId: number) =>
    Number((await query("SELECT quantity FROM pantry_items WHERE user_id = $1 AND ingredient_id = $2", [user.id, ingredientId])).rows[0].quantity);
  // Date locale du client : le 4 novembre (jour du dîner), sauf mention contraire
  const TODAY = "2026-11-04";
  const eat = (user: TestUser, id: number, portions: number, today = TODAY) =>
    call(mealPlans.PATCH, "/x", { method: "PATCH", token: user.token, body: { id, portions, today } });
  const cook = (user: TestUser, body: object) => call(mealPreps.POST, "/x", { method: "POST", token: user.token, body: { request_id: randomUUID(), today: TODAY, ...body } });
  const serve = (user: TestUser, body: object) => call(mealPlans.POST, "/x", { method: "POST", token: user.token, body: { today: TODAY, ...body } });
  const list = async (user: TestUser, today = TODAY) => (await call(mealPreps.GET, "/x", { token: user.token, query: { today } })).body;
  const update = (user: TestUser, body: object) => call(mealPreps.PATCH, "/x", { method: "PATCH", token: user.token, body });

  it("retire le plat entier du garde-manger une seule fois et garde les portions restantes", async () => {
    const { user, riz, poulet, plan } = await setup("prep");
    await eat(user, plan.id, 2);
    expect([await stock(user, riz.id), await stock(user, poulet.id)]).toEqual([800, 700]);

    // 6 portions cuisinées : les 2 du dîner sont comprises (pas 8 portions retirées)
    const requestId = randomUUID();
    const res = await cook(user, { request_id: requestId, meal_plan_id: plan.id, portions: 6 });
    expect(res.status).toBe(201);
    expect(res.body.prep).toMatchObject({ portions: 6, remaining: 4, reserved: 0, available: 4, storage: "frais", cooked_on: "2026-11-04", use_by: "2026-11-07", calories: 400 });
    expect([await stock(user, riz.id), await stock(user, poulet.id)]).toEqual([400, 100]);

    // Même demande renvoyée après une coupure : rien de plus
    const replay = await cook(user, { request_id: requestId, meal_plan_id: plan.id, portions: 6 });
    expect(replay.status).toBe(200);
    expect(replay.body.prep.id).toBe(res.body.prep.id);
    expect([await stock(user, riz.id), await stock(user, poulet.id)]).toEqual([400, 100]);
    expect((await query("SELECT count(*)::int AS n FROM meal_preps WHERE user_id = $1", [user.id])).rows[0].n).toBe(1);

    // Un repas ne devient pas deux plats ; un plat compte plus que les portions de son repas
    expect((await cook(user, { meal_plan_id: plan.id, portions: 8 })).status).toBe(409);
    const other = (await serve(user, { recipe_id: res.body.prep.recipe_id, date: "2026-11-04", meal_type: "dejeuner", planned_portions: 2 })).body;
    expect((await cook(user, { meal_plan_id: other.id, portions: 2 })).status).toBe(400);
  });

  it("sert les portions dans le planning, sans rien retirer ni acheter, et compte les calories", async () => {
    const { user, riz, poulet, plan } = await setup("prep-serve");
    await eat(user, plan.id, 2);
    const prep = (await cook(user, { meal_plan_id: plan.id, portions: 6 })).body.prep;

    // Une portion prévue demain : rien sur la liste de courses
    const lunch = await serve(user, { prep_id: prep.id, date: "2026-11-05", meal_type: "dejeuner", planned_portions: 1 });
    expect(lunch.status).toBe(201);
    expect(lunch.body).toMatchObject({ prep_id: prep.id, calories: 400 });
    const toBuy = (await call(shoppingList.GET, "/x", { token: user.token, query: { startDate: "2026-11-05", endDate: "2026-11-05", today: "2026-11-05" } })).body;
    expect(toBuy).toEqual([]);

    // Plus que les portions libres, avant la cuisson ou après la date limite : refusé
    expect((await serve(user, { prep_id: prep.id, date: "2026-11-06", meal_type: "diner", planned_portions: 4 })).status).toBe(409);
    expect((await serve(user, { prep_id: prep.id, date: "2026-11-03", meal_type: "diner", planned_portions: 1 })).status).toBe(400);
    expect((await serve(user, { prep_id: prep.id, date: "2026-11-08", meal_type: "diner", planned_portions: 1 })).status).toBe(400);

    // « J'en mange une » : repas mangé tout de suite, sans doublon si la demande est renvoyée
    const requestId = randomUUID();
    const now = await serve(user, { prep_id: prep.id, date: "2026-11-06", meal_type: "dejeuner", planned_portions: 1, eaten: true, request_id: requestId });
    expect(now.status).toBe(201);
    expect(now.body.consumed_portions).toBe(1);
    const again = await serve(user, { prep_id: prep.id, date: "2026-11-06", meal_type: "dejeuner", planned_portions: 1, eaten: true, request_id: requestId });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(now.body.id);
    const totals = await query("SELECT calories FROM consumed_daily_totals WHERE user_id = $1 AND date = '2026-11-06'", [user.id]);
    expect(Number(totals.rows[0].calories)).toBe(400);

    // Il reste 3 portions, dont 1 prévue
    expect((await list(user))[0]).toMatchObject({ id: prep.id, remaining: 3, reserved: 1, available: 2, plans: [{ id: lunch.body.id, date: "2026-11-05" }] });

    // Manger plus que ce qui reste : refusé ; manger la portion prévue : le garde-manger ne bouge pas
    expect((await eat(user, lunch.body.id, 4)).status).toBe(409);
    expect((await eat(user, lunch.body.id, 1)).status).toBe(200);
    expect([await stock(user, riz.id), await stock(user, poulet.id)]).toEqual([400, 100]);
    expect((await list(user))[0]).toMatchObject({ remaining: 2, reserved: 0, available: 2 });
  });

  it("congèle, décongèle et jette les portions libres", async () => {
    const { user, plan } = await setup("prep-keep");
    await eat(user, plan.id, 2);
    const prep = (await cook(user, { meal_plan_id: plan.id, portions: 6 })).body.prep;

    expect((await update(user, { id: prep.id, action: "freeze", today: "2026-11-05" })).body).toMatchObject({ storage: "congelateur", use_by: "2027-02-03" });
    expect((await update(user, { id: prep.id, action: "freeze", today: "2026-11-05" })).status).toBe(409);
    expect((await update(user, { id: prep.id, action: "thaw", today: "2026-12-01" })).body).toMatchObject({ storage: "frais", use_by: "2026-12-02" });
    // Date dépassée : ne se congèle plus
    expect((await update(user, { id: prep.id, action: "freeze", today: "2026-12-05" })).status).toBe(409);

    // 1 portion prévue : on ne peut jeter que les 3 autres
    await serve(user, { prep_id: prep.id, date: "2026-12-02", meal_type: "dejeuner", planned_portions: 1, today: "2026-12-01" });
    expect((await update(user, { id: prep.id, action: "discard", portions: 4, today: "2026-12-01" })).status).toBe(409);
    expect((await update(user, { id: prep.id, action: "discard", today: "2026-12-01" })).body).toMatchObject({ remaining: 1, reserved: 1, available: 0 });
    expect((await query("SELECT discarded_portions FROM meal_preps WHERE id = $1", [prep.id])).rows[0].discarded_portions).toBe(3);
  });

  it("décongeler un plat dont la date est dépassée est refusé", async () => {
    const { user, plan } = await setup("prep-thaw-expired");
    await eat(user, plan.id, 2);
    const prep = (await cook(user, { meal_plan_id: plan.id, portions: 4, storage: "congelateur" })).body.prep;
    expect(prep.use_by).toBe("2027-02-02");
    expect((await update(user, { id: prep.id, action: "thaw", today: "2027-02-03" })).status).toBe(409);
    expect((await query("SELECT storage, to_char(use_by, 'YYYY-MM-DD') AS use_by FROM meal_preps WHERE id = $1", [prep.id])).rows[0])
      .toEqual({ storage: "congelateur", use_by: "2027-02-02" });
  });

  it("un repas passé sans être mangé ne bloque plus ses portions", async () => {
    const { user, plan } = await setup("prep-past");
    await eat(user, plan.id, 2);
    const prep = (await cook(user, { meal_plan_id: plan.id, portions: 6 })).body.prep;
    await serve(user, { prep_id: prep.id, date: "2026-11-05", meal_type: "dejeuner", planned_portions: 2 });
    expect((await list(user, "2026-11-05"))[0]).toMatchObject({ remaining: 4, reserved: 2, available: 2 });
    // Le 6 : le déjeuner du 5 n'a pas été mangé, ses portions sont de nouveau libres (et se jettent)
    expect((await list(user, "2026-11-06"))[0]).toMatchObject({ remaining: 4, reserved: 0, available: 4, plans: [] });
    expect((await update(user, { id: prep.id, action: "discard", today: "2026-11-06" })).body).toMatchObject({ remaining: 0 });
  });

  it("manger plus que prévu ne prend pas les portions prévues pour d'autres repas", async () => {
    const { user, plan } = await setup("prep-other");
    await eat(user, plan.id, 2);
    const prep = (await cook(user, { meal_plan_id: plan.id, portions: 6 })).body.prep;
    const lunch = (await serve(user, { prep_id: prep.id, date: "2026-11-04", meal_type: "dejeuner", planned_portions: 1 })).body;
    const dinner = (await serve(user, { prep_id: prep.id, date: "2026-11-05", meal_type: "diner", planned_portions: 2 })).body;
    // 4 restantes : 1 au déjeuner, 2 au dîner du 5, 1 libre → le déjeuner peut aller jusqu'à 2
    expect((await eat(user, lunch.id, 3)).status).toBe(409);
    expect((await eat(user, lunch.id, 2)).status).toBe(200);
    // Correction du déjeuner déjà mangé : ses 2 portions restent comptées pour lui
    expect((await eat(user, lunch.id, 2)).status).toBe(200);
    expect((await eat(user, dinner.id, 2, "2026-11-05")).status).toBe(200);
    expect((await list(user, "2026-11-05"))).toEqual([]);
  });

  it("repas ordinaire ajouté déjà mangé : une panne n'en laisse pas un « pas mangé »", async () => {
    const { user, recipe, riz } = await setup("prep-eaten-atomic");
    const requestId = randomUUID();
    const body = { recipe_id: recipe.id, date: "2026-11-04", meal_type: "dejeuner", planned_portions: 1, eaten: true, request_id: requestId };
    const spy = jest.spyOn(pantrySync, "syncPantryWithMeal").mockRejectedValueOnce(new Error("panne"));
    const failed = await serve(user, body);
    spy.mockRestore();
    expect(failed.status).toBe(500);
    expect((await query("SELECT count(*)::int AS n FROM meal_plans WHERE user_id = $1 AND request_id = $2", [user.id, requestId])).rows[0].n).toBe(0);
    // Renvoi de la même demande : le repas est créé et compté comme mangé, garde-manger compris
    const retry = await serve(user, body);
    expect(retry.status).toBe(201);
    expect(retry.body.consumed_portions).toBe(1);
    expect(await stock(user, riz.id)).toBe(900);
  });

  it("annule un plat : ingrédients remis, le repas d'origine redevient ordinaire", async () => {
    const { user, riz, poulet, plan } = await setup("prep-cancel");
    await eat(user, plan.id, 2);
    const prep = (await cook(user, { meal_plan_id: plan.id, portions: 6 })).body.prep;
    const later = (await serve(user, { prep_id: prep.id, date: "2026-11-05", meal_type: "dejeuner", planned_portions: 1 })).body;

    expect((await call(mealPreps.DELETE, "/x", { method: "DELETE", token: user.token, query: { id: prep.id } })).status).toBe(200);
    // Le dîner (2 portions mangées) retire de nouveau ses seules portions
    expect([await stock(user, riz.id), await stock(user, poulet.id)]).toEqual([800, 700]);
    const { rows } = await query("SELECT id, prep_id, consumed_portions FROM meal_plans WHERE id = ANY($1) ORDER BY id", [[plan.id, later.id]]);
    expect(rows).toEqual([{ id: plan.id, prep_id: null, consumed_portions: 2 }, { id: later.id, prep_id: null, consumed_portions: 0 }]);
    expect(await list(user)).toEqual([]);
  });

  it("isole les plats de chaque utilisateur", async () => {
    const { user, plan } = await setup("prep-owner");
    await eat(user, plan.id, 2);
    const prep = (await cook(user, { meal_plan_id: plan.id, portions: 4 })).body.prep;
    const intruder = await createUser("prep-intruder");
    expect(await list(intruder)).toEqual([]);
    expect((await serve(intruder, { prep_id: prep.id, date: "2026-11-05", meal_type: "dejeuner", planned_portions: 1 })).status).toBe(404);
    expect((await update(intruder, { id: prep.id, action: "discard" })).status).toBe(404);
    expect((await call(mealPreps.DELETE, "/x", { method: "DELETE", token: intruder.token, query: { id: prep.id } })).status).toBe(404);
    expect((await cook(intruder, { meal_plan_id: plan.id, portions: 6 })).status).toBe(404);
    expect((await call(mealPreps.GET, "/x")).status).toBe(401);
  });
});
