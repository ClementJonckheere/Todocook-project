import { randomUUID, call, closeDb, createIngredient, createRecipe, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import { convertQuantity } from "@/lib/pantry-sync";
import * as mealPlans from "@/app/api/meal-plans/route";
import * as shoppingList from "@/app/api/shopping-list/route";

const stockOf = async (user: TestUser, ingredientId: number) =>
  Number((await query("SELECT quantity FROM pantry_items WHERE user_id = $1 AND ingredient_id = $2", [user.id, ingredientId])).rows[0]?.quantity);
const addStock = (user: TestUser, ingredientId: number, quantity: number, unit = "g") =>
  query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit) VALUES ($1, $2, $3, $4)", [user.id, ingredientId, quantity, unit]);

describe("convertQuantity", () => {
  const oeuf = { name: "Oeuf", unit: "pièce" };
  it("convertit entre unités compatibles et refuse les autres", () => {
    expect(convertQuantity(oeuf, 2, "pièce", "g")).toBe(100);
    expect(convertQuantity(oeuf, 150, "g", "pièce")).toBe(3);
    expect(convertQuantity({ name: "Riz", unit: "g" }, 1.5, "kg", "g")).toBe(1500);
    expect(convertQuantity({ name: "Biscuit", unit: "g", barcode: "300" }, 1, "pièce", "g")).toBeNull();
  });
});

describeDb("garde-manger et liste de courses", () => {
  let user: TestUser;
  beforeAll(async () => { user = await createUser("courses"); });
  afterAll(closeDb);

  const consume = (id: number, portions: number) =>
    call(mealPlans.PATCH, "/x", { method: "PATCH", token: user.token, body: { id, portions } });
  const plan = async (recipeId: number, date: string, planned: number) =>
    (await call(mealPlans.POST, "/x", { method: "POST", token: user.token, body: { recipe_id: recipeId, date, planned_portions: planned } })).body.id as number;
  const list = async (start: string, end = start) =>
    (await call(shoppingList.GET, "/x", { token: user.token, query: { startDate: start, endDate: end } })).body as { id: number; to_buy: number; in_pantry: number; total_needed: number; unit: string }[];

  it("réserve le stock du dimanche sans ajouter ses manques à la semaine suivante", async () => {
    const riz = await createIngredient(), sel = await createIngredient();
    const recipe = await createRecipe(user, { servings: 4, ingredients: [{ id: riz.id, quantity: 400 }] });
    const earlier = await createRecipe(user, { servings: 1, ingredients: [{ id: riz.id, quantity: 300 }, { id: sel.id, quantity: 5 }] });
    await addStock(user, riz.id, 500);
    const sunday = await plan(earlier.id, "2030-01-06", 1);
    const body = { recipe_id: recipe.id, date: "2030-01-07", planned_portions: 4, request_id: randomUUID() };
    const submit = () => call(mealPlans.POST, "/x", { method: "POST", token: user.token, body });
    const first = await submit();
    expect(first.status).toBe(201);
    expect((await submit()).body.id).toBe(first.body.id);
    const nextWeek = async (today: string) => (await call(shoppingList.GET, "/x", {
      token: user.token, query: { startDate: "2030-01-07", endDate: "2030-01-13", today },
    })).body;
    expect(await nextWeek("2030-01-06")).toEqual([
      expect.objectContaining({ id: riz.id, total_needed: 400, in_pantry: 200, to_buy: 200 }),
    ]);
    expect(await stockOf(user, riz.id)).toBe(500);
    expect(await nextWeek("2030-01-07")).toEqual([]);
    const removed = await call(mealPlans.DELETE, "/x", { method: "DELETE", token: user.token, query: { id: sunday } });
    expect(removed.status).toBe(200);
    expect(await nextWeek("2030-01-06")).toEqual([]);
  });

  it("manger un repas retire ses ingrédients du garde-manger ; ajuster ou annuler les remet exactement", async () => {
    const pates = await createIngredient(), creme = await createIngredient();
    const recipe = await createRecipe(user, { servings: 4, ingredients: [{ id: pates.id, quantity: 400 }, { id: creme.id, quantity: 200 }] });
    await addStock(user, pates.id, 500);
    await addStock(user, creme.id, 30); // pas assez de crème : on ne descend pas sous zéro
    const id = await plan(recipe.id, "2026-06-01", 2);

    const eaten = await consume(id, 2); // 2 portions sur 4 : 200 g de pâtes, 100 g de crème
    expect(eaten.status).toBe(200);
    expect(eaten.body.pantry.deducted).toEqual(expect.arrayContaining([
      expect.objectContaining({ amount: 200, unit: "g" }), expect.objectContaining({ amount: 30, unit: "g" }),
    ]));
    expect([await stockOf(user, pates.id), await stockOf(user, creme.id)]).toEqual([300, 0]);

    await consume(id, 1); // ajustement à 1 portion
    expect([await stockOf(user, pates.id), await stockOf(user, creme.id)]).toEqual([400, 0]);

    await consume(id, 0); // annulation : stock d'origine, même pour la crème plafonnée
    expect([await stockOf(user, pates.id), await stockOf(user, creme.id)]).toEqual([500, 30]);
  });

  it("convertit les unités (œufs en pièces dans la recette, en grammes au garde-manger) et signale l'inconvertible", async () => {
    const oeuf = await createIngredient({ name: "Oeuf", unit: "pièce" });
    const marque = await createIngredient({ barcode: `32${Date.now()}`.slice(0, 13), unit: "g" });
    const { rows } = await query(
      "INSERT INTO recipes (name, servings, calories, protein, carbs, fat, is_public, created_by) VALUES ('Omelette test', 1, 300, 20, 2, 22, false, $1) RETURNING id", [user.id]
    );
    await query("INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit) VALUES ($1, $2, 3, 'pièce'), ($1, $3, 1, 'pièce')", [rows[0].id, oeuf.id, marque.id]);
    await addStock(user, oeuf.id, 500, "g");
    await addStock(user, marque.id, 100, "g");
    const res = await consume(await plan(rows[0].id, "2026-06-02", 1), 1);
    expect(await stockOf(user, oeuf.id)).toBe(350); // 3 œufs × 50 g
    expect(await stockOf(user, marque.id)).toBe(100); // « 1 pièce » d'un produit de marque : poids inconnu
    expect(res.body.pantry.not_converted).toHaveLength(1);
  });

  it("la liste de courses ne compte que les portions restant à manger", async () => {
    const riz = await createIngredient();
    const recipe = await createRecipe(user, { servings: 2, ingredients: [{ id: riz.id, quantity: 300 }] });
    const id = await plan(recipe.id, "2026-06-10", 4); // 600 g nécessaires
    expect((await list("2026-06-10")).find((i) => i.id === riz.id)).toMatchObject({ total_needed: 600, to_buy: 600 });
    await consume(id, 1); // 1 portion mangée : 450 g restent à prévoir (rien en stock à retirer)
    expect((await list("2026-06-10")).find((i) => i.id === riz.id)).toMatchObject({ total_needed: 450, to_buy: 450 });
    await consume(id, 4);
    expect((await list("2026-06-10")).find((i) => i.id === riz.id)).toBeUndefined();
  });

  it("le stock n'est compté qu'une fois quand l'ingrédient apparaît dans plusieurs unités", async () => {
    const oeuf = await createIngredient({ name: "Oeuf", unit: "pièce" });
    const a = await createRecipe(user, { servings: 1, ingredients: [] });
    const b = await createRecipe(user, { servings: 1, ingredients: [] });
    await query("INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit) VALUES ($1, $2, 2, 'pièce')", [a.id, oeuf.id]); // 100 g
    await query("INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit) VALUES ($1, $2, 3, 'pièce')", [b.id, oeuf.id]); // 150 g
    await addStock(user, oeuf.id, 4, "pièce");
    await plan(a.id, "2026-06-20", 1);
    await plan(b.id, "2026-06-20", 1);
    const items = (await list("2026-06-20")).filter((i) => i.id === oeuf.id);
    // 5 œufs nécessaires, 4 en stock : il en manque 1 (et non 0, comme avec le stock compté deux fois)
    expect(items.reduce((sum, i) => sum + i.to_buy, 0)).toBe(1);
  });

  it("la consommation d'un autre utilisateur ne touche pas à ce garde-manger", async () => {
    const other = await createUser("voisin");
    const farine = await createIngredient();
    await addStock(user, farine.id, 1000);
    const { rows } = await query("INSERT INTO recipes (name, servings, calories, protein, carbs, fat, is_public) VALUES ('Pain public', 1, 500, 10, 90, 5, true) RETURNING id");
    await query("INSERT INTO recipe_ingredients (recipe_id, ingredient_id, quantity, unit) VALUES ($1, $2, 500, 'g')", [rows[0].id, farine.id]);
    const id = (await call(mealPlans.POST, "/x", { method: "POST", token: other.token, body: { recipe_id: rows[0].id, date: "2026-06-30" } })).body.id;
    await call(mealPlans.PATCH, "/x", { method: "PATCH", token: other.token, body: { id, portions: 1 } });
    expect(await stockOf(user, farine.id)).toBe(1000);
  });
});
