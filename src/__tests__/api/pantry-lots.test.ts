import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query, randomUUID, type TestUser } from "../support/api-harness";
import * as pantry from "@/app/api/pantry/route";
import * as pantryMove from "@/app/api/pantry/move/route";
import * as mealPlans from "@/app/api/meal-plans/route";
import * as foodJournal from "@/app/api/food-journal/route";
import * as shoppingList from "@/app/api/shopping-list/route";
import * as suggestions from "@/app/api/suggestions/route";
import * as exportRoute from "@/app/api/export/route";
import { pantryMoveEdit, pantrySaveBody } from "@/lib/pantry-edit";
import * as pantryLots from "@/lib/pantry-lots";

describeDb("lots du garde-manger, repas figés, boissons en ml", () => {
  let user: TestUser;
  beforeAll(async () => { user = await createUser("lots"); });
  afterAll(closeDb);

  const TODAY = "2026-12-03";
  const add = (ingredientId: number, quantity: number, expiresAt: string | null, dateType: string | null = "dlc", unit = "g") =>
    call(pantry.POST, "/x", { method: "POST", token: user.token, body: { ingredient_id: ingredientId, quantity, unit, expires_at: expiresAt, date_type: dateType } });
  const line = async (ingredientId: number, storage = "frais") =>
    ((await call(pantry.GET, "/x", { token: user.token })).body as { id: number; ingredient_id: number; storage: string; quantity: number; expires_at: string | null; date_type: "dlc" | "ddm" | null; lots: { id: number; quantity: number; expires_at: string | null; date_type: "dlc" | "ddm" | null }[] }[])
      .find((item) => item.ingredient_id === ingredientId && item.storage === storage)!;
  const lotsOf = async (ingredientId: number, storage = "frais") =>
    (await line(ingredientId, storage))?.lots.map((lot) => [lot.quantity, lot.expires_at]) ?? [];
  const plan = async (recipeId: number, date: string, portions = 1) =>
    (await call(mealPlans.POST, "/x", { method: "POST", token: user.token, body: { recipe_id: recipeId, date, planned_portions: portions } })).body.id as number;
  const eat = (mealId: number, portions: number) => call(mealPlans.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: mealId, portions } });

  it("deux achats gardent chacun leur date : une ligne de 500 g, deux lots, et le second couvre un repas après la DLC du premier", async () => {
    const yaourt = await createIngredient({ name: `Yaourt ${randomUUID().slice(0, 6)}` });
    await add(yaourt.id, 100, "2026-12-04");
    await add(yaourt.id, 400, "2026-12-12");
    expect(await line(yaourt.id)).toMatchObject({ quantity: 500, expires_at: "2026-12-04" });
    expect(await lotsOf(yaourt.id)).toEqual([[100, "2026-12-04"], [400, "2026-12-12"]]);

    // Un troisième achat à la même date rejoint le lot existant
    await add(yaourt.id, 50, "2026-12-12");
    expect(await lotsOf(yaourt.id)).toEqual([[100, "2026-12-04"], [450, "2026-12-12"]]);

    // L'export garde une ligne par achat, chacune avec sa date
    const exported = (await call(exportRoute.GET, "/x", { token: user.token, query: { type: "pantry" } })).body.pantry as { name: string; quantity: number; expires_at: string }[];
    expect(exported.filter((row) => row.name === yaourt.name).map((row) => [row.quantity, row.expires_at])).toEqual([[100, "2026-12-04"], [450, "2026-12-12"]]);

    const recipe = await createRecipe(user, { servings: 1, ingredients: [{ id: yaourt.id, quantity: 200 }] });
    await plan(recipe.id, "2026-12-06");
    const list = (await call(shoppingList.GET, "/x", { token: user.token, query: { startDate: TODAY, endDate: "2026-12-07", today: TODAY } })).body as { id: number }[];
    expect(list.find((item) => item.id === yaourt.id)).toBeUndefined();
  });

  it("manger retire d'abord le lot encore bon ce jour-là ; annuler le remet à sa date", async () => {
    const creme = await createIngredient();
    await add(creme.id, 100, "2026-12-04");
    await add(creme.id, 300, "2026-12-20");
    const recipe = await createRecipe(user, { servings: 1, ingredients: [{ id: creme.id, quantity: 150 }] });
    const meal = await plan(recipe.id, "2026-12-06");

    await eat(meal, 1);
    // Le 6, le lot du 4 est périmé (DLC) : les 150 g viennent du lot du 20
    expect(await lotsOf(creme.id)).toEqual([[100, "2026-12-04"], [150, "2026-12-20"]]);
    await eat(meal, 0);
    expect(await lotsOf(creme.id)).toEqual([[100, "2026-12-04"], [300, "2026-12-20"]]);

    // Un repas le 4 prend le lot du 4 en premier, puis complète avec le suivant
    const early = await plan(recipe.id, "2026-12-04");
    await eat(early, 1);
    expect(await lotsOf(creme.id)).toEqual([[250, "2026-12-20"]]);
    await eat(early, 0);
    expect(await lotsOf(creme.id)).toEqual([[100, "2026-12-04"], [300, "2026-12-20"]]);
  });

  it("fiche : date d'un lot modifiable, baisse de quantité sur les lots les plus anciens, congélation du lot qui expire en premier", async () => {
    const lait = await createIngredient();
    await add(lait.id, 200, "2026-12-05");
    await add(lait.id, 300, "2026-12-15");
    const item = await line(lait.id);

    const ambiguous = await call(pantry.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: item.id, expires_at: "2026-12-30" } });
    expect(ambiguous.status).toBe(409);

    const lotId = item.lots[1].id;
    expect((await call(pantry.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: item.id, lot_id: lotId, expires_at: "2026-12-16" } })).status).toBe(200);
    const lowered = await call(pantry.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: item.id, quantity: 350 } });
    expect(lowered.body).toMatchObject({ quantity: 350, expires_at: "2026-12-05" });
    expect(await lotsOf(lait.id)).toEqual([[50, "2026-12-05"], [300, "2026-12-16"]]);

    const moved = await call(pantryMove.POST, "/x", { method: "POST", token: user.token, body: { id: item.id, quantity: 100, to: "congelateur", today: TODAY, expires_at: "2027-06-03" } });
    expect(moved.status).toBe(200);
    expect(await lotsOf(lait.id)).toEqual([[250, "2026-12-16"]]);
    expect(await lotsOf(lait.id, "congelateur")).toEqual([[100, "2027-06-03"]]);
  });

  it("corriger le stock depuis la fiche garde le type de chaque lot : 100 g DDM + 400 g DLC passés, 500 → 490 g, 160 g à acheter", async () => {
    const yaourt = await createIngredient();
    await add(yaourt.id, 100, "2026-12-01", "ddm");
    await add(yaourt.id, 400, "2026-12-02", "dlc");
    const recipe = await createRecipe(user, { servings: 1, ingredients: [{ id: yaourt.id, quantity: 250 }] });
    await plan(recipe.id, TODAY);
    const toBuy = async () => ((await call(shoppingList.GET, "/x", { token: user.token, query: { startDate: TODAY, endDate: TODAY, today: TODAY } })).body as { id: number; to_buy: number }[])
      .find((item) => item.id === yaourt.id)?.to_buy;
    expect(await toBuy()).toBe(150);

    // Ce que la fiche envoie quand seul le total passe de 500 à 490 g
    const item = await line(yaourt.id);
    const body = pantrySaveBody(item, {
      quantity: 490,
      lots: Object.fromEntries(item.lots.map((lot) => [lot.id, { expires_at: lot.expires_at, date_type: lot.date_type }])),
    });
    expect(body).toEqual({ id: item.id, quantity: 490 });
    expect((await call(pantry.PATCH, "/x", { method: "PATCH", token: user.token, body })).status).toBe(200);

    expect((await line(yaourt.id)).lots.map((lot) => [lot.quantity, lot.date_type])).toEqual([[90, "ddm"], [400, "dlc"]]);
    expect(await toBuy()).toBe(160);

    // L'ancienne fiche renvoyait le type du premier lot avec la quantité : il n'écrase plus les autres
    expect((await call(pantry.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: item.id, quantity: 480, date_type: "ddm" } })).status).toBe(200);
    expect((await line(yaourt.id)).lots.map((lot) => [lot.quantity, lot.date_type])).toEqual([[80, "ddm"], [400, "dlc"]]);
    expect(await toBuy()).toBe(170);
    // Un type différent pour tous les lots, sans lot désigné, est refusé
    expect((await call(pantry.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: item.id, date_type: "dlc" } })).status).toBe(409);

    // Changer le type d'un lot (lot_id) ne touche que ce lot
    const ddmLot = (await line(yaourt.id)).lots[0];
    expect((await call(pantry.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: item.id, lot_id: ddmLot.id, date_type: "dlc" } })).status).toBe(200);
    expect((await line(yaourt.id)).lots.map((lot) => [lot.quantity, lot.date_type])).toEqual([[80, "dlc"], [400, "dlc"]]);
    expect(await toBuy()).toBe(250);
  });

  it("type d'un lot et quantité enregistrés d'un bloc : une panne en cours de route ne laisse rien à moitié fait", async () => {
    const creme = await createIngredient();
    await add(creme.id, 100, "2026-12-01", "ddm");
    await add(creme.id, 400, "2026-12-02", "dlc");
    const item = await line(creme.id);
    const [ddmLot, dlcLot] = item.lots;
    const types = async () => (await line(creme.id)).lots.map((lot) => [lot.quantity, lot.date_type]);

    // Ce que la fiche envoie quand le lot de 400 g passe en DDM et le total de 500 à 450 g : une seule requête
    const body = pantrySaveBody(item, { quantity: 450, lots: {
      [ddmLot.id]: { expires_at: ddmLot.expires_at, date_type: "ddm" },
      [dlcLot.id]: { expires_at: dlcLot.expires_at, date_type: "ddm" },
    } });
    expect(body).toEqual({ id: item.id, quantity: 450, lots: [{ lot_id: dlcLot.id, date_type: "ddm" }] });

    // Panne simulée sur la baisse de quantité, après le changement de type : tout est annulé
    const failure = jest.spyOn(pantryLots, "takeFromLots").mockRejectedValueOnce(new Error("connexion coupée"));
    const spy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await call(pantry.PATCH, "/x", { method: "PATCH", token: user.token, body })).status).toBe(500);
    expect(failure).toHaveBeenCalledTimes(1);
    failure.mockRestore(); spy.mockRestore();
    expect(await types()).toEqual([[100, "ddm"], [400, "dlc"]]);

    // Le nouvel essai applique les deux changements
    const saved = await call(pantry.PATCH, "/x", { method: "PATCH", token: user.token, body });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ quantity: 450, date_type: "ddm" });
    expect(await types()).toEqual([[50, "ddm"], [400, "ddm"]]);

    // Un lot inconnu refuse toute la requête, sans rien enregistrer
    const unknown = await call(pantry.PATCH, "/x", { method: "PATCH", token: user.token, body: {
      id: item.id, quantity: 300, lots: [{ lot_id: ddmLot.id, date_type: "dlc" }, { lot_id: 999999, date_type: "dlc" }],
    } });
    expect(unknown.status).toBe(404);
    expect(await types()).toEqual([[50, "ddm"], [400, "ddm"]]);
  });

  it("congeler après avoir changé un type dans la fiche : type et congélation enregistrés d'un bloc", async () => {
    const jambon = await createIngredient();
    await add(jambon.id, 100, "2026-12-01", null);
    await add(jambon.id, 200, "2026-12-02", null);
    const item = await line(jambon.id);
    const [early, late] = item.lots;
    const state = async () => ({
      frais: (await line(jambon.id)).lots.map((lot) => [lot.quantity, lot.date_type]),
      congelateur: await lotsOf(jambon.id, "congelateur"),
    });
    const freeze = (body: Record<string, unknown>) =>
      call(pantryMove.POST, "/x", { method: "POST", token: user.token, body: { id: item.id, quantity: 150, to: "congelateur", today: TODAY, expires_at: "2027-06-03", ...body } });
    const asDdm = (dateType: "ddm" | "dlc") => pantryMoveEdit(item, { lots: {
      [early.id]: { expires_at: early.expires_at, date_type: dateType },
      [late.id]: { expires_at: late.expires_at, date_type: dateType },
    } });
    expect(asDdm("ddm")).toEqual({ lots: [{ lot_id: early.id, date_type: "ddm" }, { lot_id: late.id, date_type: "ddm" }] });

    // Dates passées, type inconnu : congélation refusée tant que le type n'est pas précisé
    expect((await freeze({})).status).toBe(422);

    // Panne simulée pendant le déplacement : le type choisi dans la fiche n'est pas enregistré non plus
    const failure = jest.spyOn(pantryLots, "addToLots").mockRejectedValueOnce(new Error("connexion coupée"));
    const spy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await freeze({ edit: asDdm("ddm") })).status).toBe(500);
    expect(failure).toHaveBeenCalledTimes(1);
    failure.mockRestore(); spy.mockRestore();
    expect(await state()).toEqual({ frais: [[100, null], [200, null]], congelateur: [] });

    // DLC dépassée : congélation refusée, et le type choisi n'est pas gardé
    expect((await freeze({ edit: asDdm("dlc") })).status).toBe(422);
    expect(await state()).toEqual({ frais: [[100, null], [200, null]], congelateur: [] });

    // Nouvel essai en DDM : type et congélation enregistrés ensemble
    expect((await freeze({ edit: asDdm("ddm") })).status).toBe(200);
    expect(await state()).toEqual({ frais: [[150, "ddm"]], congelateur: [[150, "2027-06-03"]] });
  });

  it("congeler : la réponse perdue puis un nouvel essai avec le même identifiant ne déplacent le stock qu'une fois", async () => {
    const poulet = await createIngredient();
    await add(poulet.id, 300, "2026-12-10", "dlc");
    const item = await line(poulet.id);
    const freeze = (quantity: number, moveKey: string, extra: Record<string, unknown> = {}) =>
      call(pantryMove.POST, "/x", { method: "POST", token: user.token, body: { id: item.id, quantity, to: "congelateur", today: TODAY, expires_at: "2027-06-03", move_key: moveKey, ...extra } });
    const state = async () => ({ frais: await lotsOf(poulet.id), congelateur: await lotsOf(poulet.id, "congelateur") });

    // Premier envoi : le serveur déplace 40 g (la fiche n'a jamais reçu sa réponse)
    const key = randomUUID();
    const first = await freeze(40, key);
    expect(first.status).toBe(200);
    expect(await state()).toEqual({ frais: [[260, "2026-12-10"]], congelateur: [[40, "2027-06-03"]] });

    // Nouvel essai avec le même identifiant : même réponse, rien de déplacé en plus
    const retry = await freeze(40, key);
    expect(retry.status).toBe(200);
    expect(retry.body).toEqual(first.body);
    expect(await state()).toEqual({ frais: [[260, "2026-12-10"]], congelateur: [[40, "2027-06-03"]] });

    // Le même identifiant pour une autre demande est refusé
    expect((await freeze(50, key)).status).toBe(409);
    expect(await state()).toEqual({ frais: [[260, "2026-12-10"]], congelateur: [[40, "2027-06-03"]] });

    // Une nouvelle demande, avec un nouvel identifiant, est bien enregistrée
    expect((await freeze(10, randomUUID())).status).toBe(200);
    expect(await state()).toEqual({ frais: [[250, "2026-12-10"]], congelateur: [[50, "2027-06-03"]] });

    // Deux envois simultanés de la même demande : un seul déplacement
    const twin = randomUUID();
    const [a, b] = await Promise.all([freeze(20, twin), freeze(20, twin)]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body).toEqual(b.body);
    expect(await state()).toEqual({ frais: [[230, "2026-12-10"]], congelateur: [[70, "2027-06-03"]] });
  });

  it("congeler : un déplacement refusé ne garde pas son identifiant, le nouvel essai corrigé passe", async () => {
    const saumon = await createIngredient();
    await add(saumon.id, 200, "2026-12-01", null);
    const item = await line(saumon.id);
    const key = randomUUID();
    const freeze = (extra: Record<string, unknown>) =>
      call(pantryMove.POST, "/x", { method: "POST", token: user.token, body: { id: item.id, quantity: 50, to: "congelateur", today: TODAY, move_key: key, ...extra } });

    // Date passée sans type : refusé, la clé n'est pas gardée
    expect((await freeze({})).status).toBe(422);
    // Même identifiant, type précisé dans la fiche : la demande a changé et passe
    expect((await freeze({ edit: { date_type: "ddm" } })).status).toBe(200);
    expect(await lotsOf(saumon.id)).toEqual([[150, "2026-12-01"]]);
    expect((await lotsOf(saumon.id, "congelateur")).map(([quantity]) => quantity)).toEqual([50]);
  });

  it("congeler : après une réponse perdue, la fiche rouverte demande au serveur si le déplacement a été fait", async () => {
    const dinde = await createIngredient();
    await add(dinde.id, 300, "2026-12-10", "dlc");
    const item = await line(dinde.id);
    const status = async (moveKey: string, token = user.token) =>
      (await call(pantryMove.GET, "/x", { token, query: { move_key: moveKey } })).body;

    // Jamais arrivé au serveur : rien n'a été déplacé
    const lost = randomUUID();
    expect(await status(lost)).toEqual({ status: "unknown" });

    // Fait, réponse perdue : la fiche rouverte apprend que les 40 g sont déjà au congélateur
    const done = await call(pantryMove.POST, "/x", { method: "POST", token: user.token, body: {
      id: item.id, quantity: 40, to: "congelateur", today: TODAY, expires_at: "2027-06-03", move_key: lost,
    } });
    expect(done.status).toBe(200);
    expect(await status(lost)).toEqual({ status: "done", response: done.body });
    expect((await line(dinde.id)).quantity).toBe(260);

    // Refusé : la clé n'est pas gardée
    const refused = randomUUID();
    expect((await call(pantryMove.POST, "/x", { method: "POST", token: user.token, body: {
      id: item.id, quantity: 999, to: "congelateur", today: TODAY, move_key: refused,
    } })).status).toBe(400);
    expect(await status(refused)).toEqual({ status: "unknown" });

    // La clé d'un autre utilisateur ne renseigne rien
    const other = await createUser("lots-autre");
    expect(await status(lost, other.token)).toEqual({ status: "unknown" });
    expect((await call(pantryMove.GET, "/x", { token: user.token, query: { move_key: "pas-une-cle" } })).status).toBe(400);
  });

  it("suggestions : un lot périmé n'efface pas un lot encore bon", async () => {
    const tomate = await createIngredient();
    await add(tomate.id, 500, "2026-12-01");
    await add(tomate.id, 200, "2026-12-10");
    const recipe = await createRecipe(user, { servings: 1, ingredients: [{ id: tomate.id, quantity: 150 }] });
    const found = (await call(suggestions.GET, "/x", { token: user.token, query: { today: TODAY, maxMissing: "all" } })).body.recipes
      .find((candidate: { id: number }) => candidate.id === recipe.id);
    expect(found).toMatchObject({ missing_count: 0 });
  });

  it("corriger un ancien repas reprend les ingrédients mangés ce jour-là, même si la recette a changé", async () => {
    const riz = await createIngredient(), pates = await createIngredient();
    await add(riz.id, 500, null, null);
    await add(pates.id, 500, null, null);
    const recipe = await createRecipe(user, { servings: 1, ingredients: [{ id: riz.id, quantity: 100 }] });
    const meal = await plan(recipe.id, TODAY);
    await eat(meal, 1);
    expect((await line(riz.id)).quantity).toBe(400);

    await query("UPDATE recipe_ingredients SET ingredient_id = $1 WHERE recipe_id = $2", [pates.id, recipe.id]);
    await eat(meal, 0.5);
    expect((await line(riz.id)).quantity).toBe(450);
    expect((await line(pates.id)).quantity).toBe(500);

    // Annulé puis remangé : c'est une nouvelle première consommation, avec la recette actuelle
    await eat(meal, 0);
    await eat(meal, 1);
    expect((await line(riz.id)).quantity).toBe(500);
    expect((await line(pates.id)).quantity).toBe(400);
  });

  it("une boisson vendue en ml se saisit en ml et baisse le stock en ml", async () => {
    const jus = await createIngredient({ name: `Jus ${randomUUID().slice(0, 6)}`, barcode: String(Date.now()).slice(-13).padStart(13, "3"), calories: 45 });
    await query("UPDATE ingredients SET package_quantity = 1000, package_unit = 'ml' WHERE id = $1", [jus.id]);
    await add(jus.id, 1000, "2026-12-20", "ddm", "ml");

    const created = await call(foodJournal.POST, "/x", { method: "POST", token: user.token, body: {
      date: TODAY, meal_type: "collation", grams: 200, unit: "ml", ingredient_id: jus.id, entry_key: randomUUID(), from_pantry: true,
    } });
    expect(created.status).toBe(201);
    expect(created.body.pantry).toMatchObject({ deducted: [{ amount: 200, unit: "ml" }], not_converted: [] });
    expect((await line(jus.id)).quantity).toBe(800);
    const entries = (await call(foodJournal.GET, "/x", { token: user.token, query: { date: TODAY } })).body as { id: number; unit: string; grams: number }[];
    expect(entries.find((entry) => entry.id === created.body.id)).toMatchObject({ grams: 200, unit: "ml" });

    // Modifier la quantité recalcule le retrait, en ml
    await call(foodJournal.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: created.body.id, grams: 250, meal_type: "collation" } });
    expect((await line(jus.id)).quantity).toBe(750);

    // Un aliment vendu au poids ne se saisit pas en ml
    const pain = await createIngredient();
    const refused = await call(foodJournal.POST, "/x", { method: "POST", token: user.token, body: {
      date: TODAY, meal_type: "collation", grams: 200, unit: "ml", ingredient_id: pain.id, entry_key: randomUUID(),
    } });
    expect(refused.status).toBe(422);
  });
});
