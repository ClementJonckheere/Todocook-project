import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, type TestUser } from "../support/api-harness";
import * as pantry from "@/app/api/pantry/route";
import * as recommendations from "@/app/api/recipes/ml-recommendations/route";
import * as suggestions from "@/app/api/suggestions/route";

describeDb("recommandations IA : ingrédients manquants calculés comme les Suggestions", () => {
  let user: TestUser;
  beforeAll(async () => { user = await createUser("recos-stock"); });
  afterAll(closeDb);

  const TODAY = "2026-12-03";
  const add = (ingredientId: number, quantity: number, expiresAt: string | null, dateType: string | null) =>
    call(pantry.POST, "/x", { method: "POST", token: user.token, body: { ingredient_id: ingredientId, quantity, unit: "g", expires_at: expiresAt, date_type: dateType } });
  const recommended = async (maxMissing: number) =>
    ((await call(recommendations.GET, "/x", { token: user.token, query: { maxMissing: String(maxMissing), limit: "50", today: TODAY } })).body.recipes as
      { id: number; missingCount: number }[]);

  it("20 g de riz pour 200 g, et une crème dont le seul lot a une DLC dépassée : deux manquants, pas « 0 manquant »", async () => {
    const riz = await createIngredient(), creme = await createIngredient();
    await add(riz.id, 20, null, null);
    await add(creme.id, 100, "2026-12-01", "dlc");
    const recette = await createRecipe(user, { servings: 1, ingredients: [{ id: riz.id, quantity: 200 }, { id: creme.id, quantity: 100 }] });
    const petite = await createRecipe(user, { servings: 1, ingredients: [{ id: riz.id, quantity: 10 }] });

    // Les Suggestions comptent deux manquants : les recommandations aussi
    const suggested = (await call(suggestions.GET, "/x", { token: user.token, query: { today: TODAY, maxMissing: "all", ingredient: String(riz.id) } })).body.recipes as
      { id: number; missing_count: number }[];
    expect(suggested.find((r) => r.id === recette.id)?.missing_count).toBe(2);

    expect((await recommended(0)).find((r) => r.id === recette.id)).toBeUndefined();
    expect((await recommended(1)).find((r) => r.id === recette.id)).toBeUndefined();
    // Une recette couverte par les 20 g de riz reste bien « 0 manquant »
    expect((await recommended(0)).find((r) => r.id === petite.id)).toMatchObject({ missingCount: 0 });

    // Assez de riz et un lot de crème encore bon : plus rien ne manque
    await add(riz.id, 180, null, null);
    await add(creme.id, 100, "2026-12-10", "dlc");
    expect((await recommended(0)).find((r) => r.id === recette.id)).toMatchObject({ missingCount: 0 });
  });

  it("date du jour invalide : refusée", async () => {
    expect((await call(recommendations.GET, "/x", { token: user.token, query: { today: "demain" } })).status).toBe(400);
  });
});
