import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import { stockUsability } from "@/lib/expiry";
import * as mealPlans from "@/app/api/meal-plans/route";
import * as shoppingList from "@/app/api/shopping-list/route";
import * as suggestions from "@/app/api/suggestions/route";

describe("stockUsability", () => {
  it("DLC dépassée : périmé ; DDM dépassée : utilisable ; type inconnu : à vérifier", () => {
    expect(stockUsability("2026-12-01", "2026-12-03", "dlc")).toBe("expired");
    expect(stockUsability("2026-12-01", "2026-12-03", "ddm")).toBe("usable");
    expect(stockUsability("2026-12-01", "2026-12-03", null)).toBe("unverified");
    expect(stockUsability("2026-12-03", "2026-12-03", "dlc")).toBe("usable"); // le jour même
    expect(stockUsability(null, "2026-12-03", null)).toBe("usable");
  });
});

describeDb("stock périmé : suggestions et courses", () => {
  let user: TestUser;
  beforeAll(async () => { user = await createUser("stock-perime"); });
  afterAll(closeDb);

  const TODAY = "2026-12-03";
  const stock = (ingredientId: number, quantity: number, expiresAt: string | null, dateType: string | null, storage = "frais") =>
    query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit, expires_at, date_type, storage) VALUES ($1, $2, $3, 'g', $4, $5, $6)",
      [user.id, ingredientId, quantity, expiresAt, dateType, storage]);
  // D'autres suites enrichissent le catalogue public. Une recette à deux ingrédients
  // manquants peut donc être classée après les dix premières suggestions.
  const suggestion = async (recipeId: number) => {
    let offset = 0;
    for (;;) {
      const { status, body } = await call(suggestions.GET, "/x", {
        token: user.token, query: { today: TODAY, maxMissing: "all", offset },
      });
      expect(status).toBe(200);
      const found = body.recipes.find((recipe: { id: number }) => recipe.id === recipeId);
      if (found) return found;
      if (!body.hasMore || !body.recipes.length) throw new Error(`Recette ${recipeId} absente des suggestions`);
      offset += body.recipes.length;
    }
  };
  const list = async () =>
    (await call(shoppingList.GET, "/x", { token: user.token, query: { startDate: TODAY, endDate: TODAY, today: TODAY } })).body as
      { id: number; to_buy: number; in_pantry: number; to_check: boolean }[];

  it("des carottes à DLC dépassée comptent comme manquantes, au dîner comme dans la liste de courses", async () => {
    const carottes = await createIngredient({ name: "Carottes test DLC" });
    const recipe = await createRecipe(user, { servings: 1, ingredients: [{ id: carottes.id, quantity: 200 }] });
    await stock(carottes.id, 1000, "2026-12-01", "dlc");
    expect(await suggestion(recipe.id)).toMatchObject({ missing_count: 1, missing_ingredient_names: [carottes.name], unverified_ingredient_names: [] });

    await call(mealPlans.POST, "/x", { method: "POST", token: user.token, body: { recipe_id: recipe.id, date: TODAY, planned_portions: 1 } });
    expect((await list()).find((item) => item.id === carottes.id)).toMatchObject({ to_buy: 200, in_pantry: 0, to_check: false });
  });

  it("DDM dépassée : le stock compte ; date de type inconnu : manquant et signalé « à vérifier »", async () => {
    const riz = await createIngredient(), creme = await createIngredient();
    const recipe = await createRecipe(user, { servings: 1, ingredients: [{ id: riz.id, quantity: 100 }, { id: creme.id, quantity: 50 }] });
    await stock(riz.id, 500, "2026-11-01", "ddm");
    await stock(creme.id, 200, "2026-12-02", null);
    expect(await suggestion(recipe.id)).toMatchObject({ missing_count: 1, missing_ingredient_names: [creme.name], unverified_ingredient_names: [creme.name] });

    await call(mealPlans.POST, "/x", { method: "POST", token: user.token, body: { recipe_id: recipe.id, date: TODAY, planned_portions: 1 } });
    const items = await list();
    expect(items.find((item) => item.id === riz.id)).toBeUndefined();
    expect(items.find((item) => item.id === creme.id)).toMatchObject({ to_buy: 50, to_check: true });
  });

  it("courses : le stock est vérifié à la date du repas, lots les plus proches de l'expiration d'abord", async () => {
    const carottes = await createIngredient({ name: "Carottes repas futur" });
    const recipe = await createRecipe(user, { servings: 1, ingredients: [{ id: carottes.id, quantity: 100 }] });
    await stock(carottes.id, 100, "2026-12-04", "dlc");
    const plan = (date: string) => call(mealPlans.POST, "/x", { method: "POST", token: user.token, body: { recipe_id: recipe.id, date, planned_portions: 1 } });
    const listBetween = async (endDate: string) =>
      ((await call(shoppingList.GET, "/x", { token: user.token, query: { startDate: TODAY, endDate, today: TODAY } })).body as { id: number; to_buy: number; in_pantry: number }[])
        .find((item) => item.id === carottes.id);

    // Repas le 6 : la DLC du 4 sera dépassée, il faut racheter
    await plan("2026-12-06");
    expect(await listBetween("2026-12-07")).toMatchObject({ to_buy: 100, in_pantry: 0 });

    // Un repas le 4 utilise le lot frais avant sa date ; le lot du congélateur (DLC du 10) couvre le 6
    await plan("2026-12-04");
    await stock(carottes.id, 100, "2026-12-10", "dlc", "congelateur");
    expect(await listBetween("2026-12-07")).toBeUndefined();

    // Repas le 12 en plus : plus rien d'utilisable ce jour-là
    await plan("2026-12-12");
    expect(await listBetween("2026-12-14")).toMatchObject({ to_buy: 100, in_pantry: 200 });
  });

  it("« Une recette avec… » : seulement les recettes qui utilisent l'aliment choisi", async () => {
    const carotte = await createIngredient({ name: "Carotte filtre" }), autre = await createIngredient();
    const avec = await createRecipe(user, { ingredients: [{ id: carotte.id }, { id: autre.id }] });
    const sans = await createRecipe(user, { ingredients: [{ id: autre.id }] });
    const { body } = await call(suggestions.GET, "/x", { token: user.token, query: { today: TODAY, maxMissing: "all", ingredient: String(carotte.id) } });
    const ids = body.recipes.map((recipe: { id: number }) => recipe.id);
    expect(ids).toContain(avec.id);
    expect(ids).not.toContain(sans.id);
    expect(body.ingredient).toEqual({ id: carotte.id, name: carotte.name });
    expect((await call(suggestions.GET, "/x", { token: user.token, query: { ingredient: "carotte" } })).status).toBe(400);
  });

  it("le congelé reste compté aux courses (pas aux suggestions) tant que sa date n'est pas une DLC dépassée", async () => {
    const haricots = await createIngredient(), steak = await createIngredient();
    const recipe = await createRecipe(user, { servings: 1, ingredients: [{ id: haricots.id, quantity: 100 }, { id: steak.id, quantity: 100 }] });
    await stock(haricots.id, 300, "2027-05-01", "ddm", "congelateur");
    await stock(steak.id, 300, "2026-11-20", "dlc", "congelateur");
    expect((await suggestion(recipe.id)).missing_count).toBe(2);

    await call(mealPlans.POST, "/x", { method: "POST", token: user.token, body: { recipe_id: recipe.id, date: TODAY, planned_portions: 1 } });
    const items = await list();
    expect(items.find((item) => item.id === haricots.id)).toBeUndefined();
    expect(items.find((item) => item.id === steak.id)).toMatchObject({ to_buy: 100 });
    expect((await call(shoppingList.GET, "/x", { token: user.token, query: { startDate: TODAY, endDate: TODAY, today: "hier" } })).status).toBe(400);
  });
});
