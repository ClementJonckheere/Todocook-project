import { call, closeDb, createUser, describeDb, type TestUser } from "../support/api-harness";
import * as ingredients from "@/app/api/ingredients/route";
import * as foodJournal from "@/app/api/food-journal/route";

describeDb("création d'un aliment", () => {
  let user: TestUser;
  beforeAll(async () => { user = await createUser("aliment-cree"); });
  afterAll(closeDb);

  const create = (body: object) => call(ingredients.POST, "/x", { method: "POST", token: user.token, body });

  it("sans valeurs nutritionnelles, la fiche reste incomplète : le journal la refuse au lieu de compter 0 kcal", async () => {
    const { status, body } = await create({ name: "Produit sans valeurs", barcode: `39${Date.now()}`.slice(0, 13) });
    expect(status).toBe(201);
    expect(body).toMatchObject({ calories: null, protein: null, carbs: null, fat: null, fiber: null });
    const entry = await call(foodJournal.POST, "/x", {
      method: "POST", token: user.token,
      body: { entry_key: crypto.randomUUID(), date: "2026-12-03", meal_type: "collation", grams: 100, ingredient_id: body.id },
    });
    expect(entry.status).toBe(422);
  });

  it("un 0 saisi explicitement est conservé (le sel n'a pas de calories)", async () => {
    const { body } = await create({ name: "Sel test", calories: 0, protein: 0, carbs: 0, fat: 0 });
    expect(body).toMatchObject({ calories: 0, protein: 0, carbs: 0, fat: 0, fiber: null });
  });
});
