import { randomUUID } from "crypto";
import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import * as pantry from "@/app/api/pantry/route";
import * as move from "@/app/api/pantry/move/route";
import * as mealPlans from "@/app/api/meal-plans/route";
import * as foodJournal from "@/app/api/food-journal/route";
import * as shoppingList from "@/app/api/shopping-list/route";
import * as suggestions from "@/app/api/suggestions/route";

const TODAY = "2026-12-02";

describeDb("garde-manger : type de date, congélateur", () => {
  let user: TestUser;
  beforeAll(async () => { user = await createUser("congelateur"); });
  // closeDb : à la fin du dernier bloc, qui partage la même connexion

  const add = (body: object) => call(pantry.POST, "/x", { method: "POST", token: user.token, body });
  const patch = (body: object) => call(pantry.PATCH, "/x", { method: "PATCH", token: user.token, body });
  const moveItem = (body: object, owner = user) => call(move.POST, "/x", { method: "POST", token: owner.token, body: { today: TODAY, ...body } });
  const lines = async (ingredientId: number) =>
    (await query("SELECT storage, quantity, unit, to_char(expires_at, 'YYYY-MM-DD') AS expires_at, date_type FROM pantry_items WHERE user_id = $1 AND ingredient_id = $2 ORDER BY storage DESC", [user.id, ingredientId])).rows;

  it("enregistre et modifie le type de date", async () => {
    const lait = await createIngredient();
    const created = await add({ ingredient_id: lait.id, quantity: 1000, unit: "ml", expires_at: "2026-12-10", date_type: "dlc" });
    expect(created.body.item).toMatchObject({ date_type: "dlc", storage: "frais" });
    expect((await patch({ id: created.body.item.id, date_type: "ddm" })).body.date_type).toBe("ddm");
    expect((await patch({ id: created.body.item.id, date_type: null })).body.date_type).toBeNull();
    expect((await patch({ id: created.body.item.id, date_type: "dlq" })).status).toBe(400);
  });

  it("congèle une partie : ligne au congélateur, +6 mois par défaut, et regroupe les congélations suivantes", async () => {
    const beurre = await createIngredient();
    const { body } = await add({ ingredient_id: beurre.id, quantity: 250, unit: "g", expires_at: "2026-12-20" });
    const first = await moveItem({ id: body.item.id, quantity: 100, to: "congelateur" });
    expect(first.status).toBe(200);
    expect(first.body.from).toMatchObject({ quantity: 150 });
    expect(first.body.to).toMatchObject({ quantity: 100, storage: "congelateur", date_type: "ddm" });
    await moveItem({ id: body.item.id, quantity: 50, to: "congelateur", expires_at: "2027-03-01" });
    expect(await lines(beurre.id)).toEqual([
      { storage: "frais", quantity: 100, unit: "g", expires_at: "2026-12-20", date_type: null },
      { storage: "congelateur", quantity: 150, unit: "g", expires_at: "2027-03-01", date_type: "ddm" }, // date la plus proche
    ]);
    // Un nouvel achat va au frais, sans toucher au congélateur
    await add({ ingredient_id: beurre.id, quantity: 250, unit: "g" });
    expect((await lines(beurre.id)).map((l) => [l.storage, l.quantity])).toEqual([["frais", 350], ["congelateur", 150]]);
  });

  it("décongèle : retour au frais, à consommer sous 2 jours", async () => {
    const poulet = await createIngredient();
    const { body } = await add({ ingredient_id: poulet.id, quantity: 400, unit: "g" });
    const frozen = await moveItem({ id: body.item.id, quantity: 400, to: "congelateur" });
    const thawed = await moveItem({ id: frozen.body.to.id, quantity: 200, to: "frais" });
    expect(thawed.body.to).toMatchObject({ quantity: 200, storage: "frais", date_type: "dlc" });
    expect(await lines(poulet.id)).toEqual([
      { storage: "frais", quantity: 200, unit: "g", expires_at: "2026-12-04", date_type: "dlc" },
      { storage: "congelateur", quantity: 200, unit: "g", expires_at: "2027-06-02", date_type: "ddm" },
    ]);
  });

  it("refuse de congeler après une DLC dépassée ou une date dépassée de type inconnu ; accepte après une DDM", async () => {
    const creme = await createIngredient();
    const { body } = await add({ ingredient_id: creme.id, quantity: 200, unit: "g", expires_at: "2026-11-30" });
    const unknown = await moveItem({ id: body.item.id, quantity: 100, to: "congelateur" });
    expect(unknown.status).toBe(422);
    expect(unknown.body.error).toMatch(/précisez/);
    await patch({ id: body.item.id, date_type: "dlc" });
    expect((await moveItem({ id: body.item.id, quantity: 100, to: "congelateur" })).status).toBe(422);
    await patch({ id: body.item.id, date_type: "ddm" });
    expect((await moveItem({ id: body.item.id, quantity: 100, to: "congelateur" })).status).toBe(200);
  });

  it("refuse une quantité supérieure au stock, un déplacement vers le même lieu et l'article d'un autre", async () => {
    const riz = await createIngredient();
    const { body } = await add({ ingredient_id: riz.id, quantity: 500, unit: "g" });
    expect((await moveItem({ id: body.item.id, quantity: 600, to: "congelateur" })).status).toBe(400);
    expect((await moveItem({ id: body.item.id, quantity: 100, to: "frais" })).status).toBe(400);
    expect((await moveItem({ id: body.item.id, quantity: 100, to: "congelateur" }, await createUser("congelateur-autre"))).status).toBe(404);
    expect(await lines(riz.id)).toEqual([{ storage: "frais", quantity: 500, unit: "g", expires_at: null, date_type: null }]);
  });

  it("repas et journal ne retirent que du frais ; la liste de courses compte aussi le congelé", async () => {
    const steak = await createIngredient();
    const recipe = await createRecipe(user, { servings: 1, ingredients: [{ id: steak.id, quantity: 300 }] });
    const { body } = await add({ ingredient_id: steak.id, quantity: 500, unit: "g" });
    await moveItem({ id: body.item.id, quantity: 400, to: "congelateur" }); // 100 g au frais, 400 g congelés

    const plan = await call(mealPlans.POST, "/x", { method: "POST", token: user.token, body: { recipe_id: recipe.id, date: "2026-12-05", planned_portions: 2 } });
    const list = (await call(shoppingList.GET, "/x", { token: user.token, query: { startDate: "2026-12-05", endDate: "2026-12-05" } })).body;
    // 600 g nécessaires, 500 g en stock (frais + congelé) : 100 g à acheter
    expect(list.find((i: { id: number }) => i.id === steak.id)).toMatchObject({ total_needed: 600, in_pantry: 500, to_buy: 100 });

    await call(mealPlans.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: plan.body.id, portions: 2 } });
    expect((await lines(steak.id)).map((l) => [l.storage, l.quantity])).toEqual([["frais", 0], ["congelateur", 400]]);
    await call(mealPlans.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: plan.body.id, portions: 0 } });

    await call(foodJournal.POST, "/x", { method: "POST", token: user.token, body: { date: TODAY, meal_type: "diner", grams: 80, ingredient_id: steak.id, entry_key: randomUUID(), from_pantry: true } });
    expect((await lines(steak.id)).map((l) => [l.storage, l.quantity])).toEqual([["frais", 20], ["congelateur", 400]]);
  });

  it("les suggestions ne comptent qu'une fois un ingrédient présent au frais et au congélateur", async () => {
    const owner = await createUser("congelateur-suggestions");
    const farine = await createIngredient();
    const recipe = await createRecipe(owner, { name: `Crêpes ${randomUUID().slice(0, 4)}`, servings: 1, ingredients: [{ id: farine.id, quantity: 100 }] });
    const created = await call(pantry.POST, "/x", { method: "POST", token: owner.token, body: { ingredient_id: farine.id, quantity: 500, unit: "g" } });
    await moveItem({ id: created.body.item.id, quantity: 200, to: "congelateur" }, owner);
    const { body } = await call(suggestions.GET, "/x", { token: owner.token, query: { maxMissing: "0", today: TODAY } });
    const found = body.recipes.find((r: { id: number }) => r.id === recipe.id);
    expect(found).toMatchObject({ total_ingredients: 1, missing_count: 0 });
  });
});

describeDb("garde-manger : regroupement des dates", () => {
  let user: TestUser;
  beforeAll(async () => { user = await createUser("congelateur-dates"); });
  afterAll(closeDb);

  const add = (body: object) => call(pantry.POST, "/x", { method: "POST", token: user.token, body });
  const line = async (ingredientId: number, storage = "frais") =>
    (await query("SELECT quantity, to_char(expires_at, 'YYYY-MM-DD') AS expires_at, date_type FROM pantry_items WHERE user_id = $1 AND ingredient_id = $2 AND storage = $3", [user.id, ingredientId, storage])).rows[0];

  it("une décongélation regroupée garde la date la plus proche avec son propre type", async () => {
    const beurre = await createIngredient();
    const fresh = (await add({ ingredient_id: beurre.id, quantity: 100, unit: "g", expires_at: "2026-11-30", date_type: "ddm" })).body.item;
    const frozen = (await call(move.POST, "/x", { method: "POST", token: user.token, body: { id: fresh.id, quantity: 40, to: "congelateur", today: TODAY } })).body.to;
    await call(move.POST, "/x", { method: "POST", token: user.token, body: { id: frozen.id, quantity: 40, to: "frais", today: TODAY } });
    // La DDM du 30/11 (plus proche) reste, et reste une DDM : pas de « date limite dépassée » inventée
    expect(await line(beurre.id)).toEqual({ quantity: 100, expires_at: "2026-11-30", date_type: "ddm" });
  });

  it("un ajout dont la date devient la plus proche apporte son type", async () => {
    const yaourt = await createIngredient();
    await add({ ingredient_id: yaourt.id, quantity: 4, unit: "pièce", expires_at: "2026-12-20", date_type: "ddm" });
    await add({ ingredient_id: yaourt.id, quantity: 4, unit: "pièce", expires_at: "2026-12-08", date_type: "dlc" });
    expect(await line(yaourt.id)).toEqual({ quantity: 8, expires_at: "2026-12-08", date_type: "dlc" });
    await add({ ingredient_id: yaourt.id, quantity: 2, unit: "pièce", expires_at: "2026-12-30", date_type: "ddm" });
    expect(await line(yaourt.id)).toEqual({ quantity: 10, expires_at: "2026-12-08", date_type: "dlc" });
  });
});
