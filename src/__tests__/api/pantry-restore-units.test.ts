import { randomUUID } from "crypto";
import { readFileSync } from "fs";
import path from "path";
import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import * as foodJournal from "@/app/api/food-journal/route";
import * as mealPlans from "@/app/api/meal-plans/route";
import * as pantry from "@/app/api/pantry/route";

describeDb("restitution au garde-manger après un changement d'unité", () => {
  let user: TestUser;
  beforeAll(async () => { user = await createUser("restitution"); });
  afterAll(closeDb);

  const stock = async (ingredientId: number) =>
    (await query("SELECT quantity, unit FROM pantry_items WHERE user_id = $1 AND ingredient_id = $2", [user.id, ingredientId])).rows[0];
  const addToPantry = (ingredientId: number, quantity: number, unit: string) =>
    call(pantry.POST, "/x", { method: "POST", token: user.token, body: { ingredient_id: ingredientId, quantity, unit } });

  it("journal : 100 g consommés, 1 kg racheté, saisie supprimée → 1,1 kg (et non 101 kg)", async () => {
    const carottes = await createIngredient();
    await addToPantry(carottes.id, 100, "g");
    const entry = await call(foodJournal.POST, "/x", {
      method: "POST", token: user.token,
      body: { date: "2026-05-01", meal_type: "dejeuner", grams: 100, ingredient_id: carottes.id, entry_key: randomUUID(), from_pantry: true },
    });
    expect(await stock(carottes.id)).toEqual({ quantity: 0, unit: "g" });
    await addToPantry(carottes.id, 1, "kg"); // stock épuisé : repart en kg
    expect(await stock(carottes.id)).toEqual({ quantity: 1, unit: "kg" });

    const removed = await call(foodJournal.DELETE, "/x", { method: "DELETE", token: user.token, query: { id: entry.body.id } });
    expect(removed.body.pantry).toBeUndefined(); // tout a été remis
    expect(await stock(carottes.id)).toEqual({ quantity: 1.1, unit: "kg" });
  });

  it("journal : modifier la saisie après le changement d'unité recalcule correctement", async () => {
    const pommes = await createIngredient();
    await addToPantry(pommes.id, 200, "g");
    const entry = await call(foodJournal.POST, "/x", {
      method: "POST", token: user.token,
      body: { date: "2026-05-02", meal_type: "collation", grams: 200, ingredient_id: pommes.id, entry_key: randomUUID(), from_pantry: true },
    });
    await addToPantry(pommes.id, 2, "kg");
    // 200 g rendus (0,2 kg) puis 150 g retirés (0,15 kg) : 2 + 0,2 - 0,15
    await call(foodJournal.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: entry.body.id, grams: 150, meal_type: "collation" } });
    expect(await stock(pommes.id)).toEqual({ quantity: 2.05, unit: "kg" });
  });

  it("repas planifié : annuler la consommation après un rachat en kg", async () => {
    const riz = await createIngredient();
    const recipe = await createRecipe(user, { servings: 1, ingredients: [{ id: riz.id, quantity: 250 }] });
    await addToPantry(riz.id, 250, "g");
    const plan = await call(mealPlans.POST, "/x", { method: "POST", token: user.token, body: { recipe_id: recipe.id, date: "2026-05-03" } });
    await call(mealPlans.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: plan.body.id, portions: 1 } });
    expect(await stock(riz.id)).toEqual({ quantity: 0, unit: "g" });
    await addToPantry(riz.id, 1, "kg");
    await call(mealPlans.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: plan.body.id, portions: 0 } });
    expect(await stock(riz.id)).toEqual({ quantity: 1.25, unit: "kg" });
  });

  it("signale un retrait impossible à remettre (g → ml d'un produit scanné) au lieu de le fausser", async () => {
    const jus = await createIngredient({ barcode: `36${Date.now()}`.slice(0, 13) });
    await addToPantry(jus.id, 200, "g");
    const entry = await call(foodJournal.POST, "/x", {
      method: "POST", token: user.token,
      body: { date: "2026-05-04", meal_type: "collation", grams: 200, ingredient_id: jus.id, entry_key: randomUUID(), from_pantry: true },
    });
    await addToPantry(jus.id, 1000, "ml");
    const removed = await call(foodJournal.DELETE, "/x", { method: "DELETE", token: user.token, query: { id: entry.body.id } });
    expect(removed.body.pantry).toEqual({ not_restored: [jus.name] });
    expect(await stock(jus.id)).toEqual({ quantity: 1000, unit: "ml" });
  });

  it("anciens retraits sans unité : complétés par la migration 012, et encore acceptés tels quels", async () => {
    const lait = await createIngredient();
    await addToPantry(lait.id, 500, "g");
    const { rows: items } = await query("SELECT id FROM pantry_items WHERE user_id = $1 AND ingredient_id = $2", [user.id, lait.id]);
    const pantryId = String(items[0].id);
    const legacy = (grams: number) => query(
      `INSERT INTO food_journal (user_id, entry_key, date, meal_type, grams, ingredient_id, name, calories_100g, protein_100g, carbs_100g, fat_100g, from_pantry, pantry_deducted)
       VALUES ($1, $2, '2026-05-05', 'collation', $3, $4, 'Lait', 50, 3, 5, 1, true, $5) RETURNING id`,
      [user.id, randomUUID(), grams, lait.id, JSON.stringify({ [pantryId]: grams })]
    );
    const migrated = (await legacy(100)).rows[0].id;
    const untouched = (await legacy(50)).rows[0].id;

    // La migration ne touche que les nombres : on la rejoue sur la première saisie seulement
    const sql = readFileSync(path.join(process.cwd(), "migrations/012_pantry_deduction_units.sql"), "utf8")
      .replace(/UPDATE food_journal SET pantry_deducted = pg_temp\.with_units\(pantry_deducted\)\nWHERE/, `UPDATE food_journal SET pantry_deducted = pg_temp.with_units(pantry_deducted)\nWHERE id = ${migrated} AND`);
    await query(sql);
    expect((await query("SELECT pantry_deducted FROM food_journal WHERE id = $1", [migrated])).rows[0].pantry_deducted)
      .toEqual({ [pantryId]: { amount: 100, unit: "g" } });

    await call(foodJournal.DELETE, "/x", { method: "DELETE", token: user.token, query: { id: migrated } });
    await call(foodJournal.DELETE, "/x", { method: "DELETE", token: user.token, query: { id: untouched } });
    expect(await stock(lait.id)).toEqual({ quantity: 650, unit: "g" });
  });
});
