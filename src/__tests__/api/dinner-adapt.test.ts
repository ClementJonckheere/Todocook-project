import { randomUUID } from "crypto";
import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, type TestUser } from "../support/api-harness";
import * as suggestions from "@/app/api/suggestions/route";
import * as foodJournal from "@/app/api/food-journal/route";

describeDb("dîner : « Adapter à ma journée »", () => {
  const today = "2026-06-10";
  let user: TestUser;
  let ingredientId: number;
  beforeAll(async () => {
    // Objectif 2 100 kcal / 60 g : repère « un tiers » 700 kcal / 20 g
    user = await createUser("diner-adapte");
    const ingredient = await createIngredient();
    ingredientId = ingredient.id;
    await createRecipe(user, { ingredients: [{ id: ingredient.id }] }); // 400 kcal et 20 g de protéines par portion
  });
  afterAll(closeDb);

  const get = (extra: Record<string, string> = {}) =>
    call(suggestions.GET, "/x", { token: user.token, query: { personalize: "dinner", maxMissing: "all", today, ingredient: String(ingredientId), ...extra } });

  it("journal vide : le repère reste un tiers de l'objectif, sans adaptation possible", async () => {
    const res = await get({ adapt: "day", hour: "19" });
    expect(res.status).toBe(200);
    expect(res.body.dinner_target).toMatchObject({ calories: 700, protein: 20, mode: "third", can_adapt: false, day: { calories: 0, remaining: 2100 } });
    expect(res.body.recipes[0].suggested_portions).toBe(1.75);
  });

  it("repas notés : adaptation proposée, appliquée seulement sur demande", async () => {
    const food = await createIngredient({ calories: 300, protein: 10 });
    const added = await call(foodJournal.POST, "/x", { method: "POST", token: user.token,
      body: { date: today, meal_type: "petit-dejeuner", grams: 300, ingredient_id: food.id, entry_key: randomUUID() } });
    expect(added.status).toBe(201); // 900 kcal, 30 g de protéines

    const plain = await get();
    expect(plain.body.dinner_target).toMatchObject({ calories: 700, mode: "third", can_adapt: true, day: { calories: 900, protein: 30, remaining: 1200 } });
    expect(plain.body.recipes[0].suggested_portions).toBe(1.75);

    // Le matin, le déjeuner pas encore noté est réservé : 2 100 − 900 − 700 = 500 kcal
    const morning = await get({ adapt: "day", hour: "9" });
    expect(morning.body.dinner_target).toMatchObject({ calories: 500, protein: 10, mode: "day", reserved_lunch: 700, bounded: null });
    expect(morning.body.recipes[0].suggested_portions).toBe(1.25);

    // Le soir, le déjeuner sauté n'est plus réservé : 1 200 kcal, plafonnés à 1,5 × 700
    const evening = await get({ adapt: "day", hour: "20" });
    expect(evening.body.dinner_target).toMatchObject({ calories: 1050, mode: "day", reserved_lunch: 0, bounded: "max" });
    expect(evening.body.recipes[0].suggested_portions).toBe(2);
  });

  it("refuse une heure invalide", async () => {
    expect((await get({ adapt: "day", hour: "25" })).status).toBe(400);
  });
});
