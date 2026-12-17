import { randomUUID } from "crypto";
import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import * as eatNow from "@/app/api/eat-now/route";
import * as foodJournal from "@/app/api/food-journal/route";

describeDb("Que puis-je manger maintenant ?", () => {
  afterAll(closeDb);

  const entry = (owner: TestUser, body: object) =>
    call(foodJournal.POST, "/x", { method: "POST", token: owner.token, body: { entry_key: randomUUID(), ...body } });
  const stock = (owner: TestUser, ingredientId: number, quantity: number, unit = "g", expires: string | null = null) =>
    query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit, expires_at) VALUES ($1, $2, $3, $4, $5)", [owner.id, ingredientId, quantity, unit, expires]);
  const get = (owner: TestUser, q: Record<string, string>) => call(eatNow.GET, "/x", { token: owner.token, query: q });

  it("propose les aliments déjà mangés et en stock, à la portion habituelle qui tient dans la part visée", async () => {
    const user = await createUser("eat-now", { daily_calorie_goal: 2100, daily_protein_goal: 105 });
    const muesli = await createIngredient({ name: "Muesli maison", calories: 380, protein: 10 });
    const skyr = await createIngredient({ name: "Skyr nature", calories: 60, protein: 11 });
    const beurre = await createIngredient({ name: "Beurre doux", calories: 717, protein: 1 });
    const jamais = await createIngredient({ name: "Jamais mangé", calories: 100, protein: 5 });
    // Habitudes : 60 g de muesli, 150 g de skyr (jours passés)
    for (const date of ["2026-11-01", "2026-11-02", "2026-11-03"]) {
      await entry(user, { date, meal_type: "collation", ingredient_id: muesli.id, grams: 60 });
      await entry(user, { date, meal_type: "petit-dejeuner", ingredient_id: skyr.id, grams: 150 });
    }
    await entry(user, { date: "2026-11-03", meal_type: "petit-dejeuner", ingredient_id: beurre.id, grams: 10 });
    await stock(user, muesli.id, 0.5, "kg");
    await stock(user, skyr.id, 300, "g", "2026-11-05");
    await stock(user, beurre.id, 250);
    await stock(user, jamais.id, 500);
    // Journée du 4 : déjeuner noté (1 100 kcal), il est 16 h → collation
    await entry(user, { date: "2026-11-04", meal_type: "dejeuner", ingredient_id: muesli.id, grams: 100 });
    await query("UPDATE food_journal SET calories_100g = 1100 WHERE user_id = $1 AND date = '2026-11-04'", [user.id]);

    const res = await get(user, { today: "2026-11-04", hour: "16" });
    expect(res.status).toBe(200);
    expect(res.body.moment).toBe("collation");
    expect(res.body.target).toMatchObject({ calories: 252, upcoming: ["diner"] });
    expect(res.body.day).toMatchObject({ calories: 1100, remaining_calories: 1000 });
    const foods = res.body.foods.map((f: { name: string; amount: number; expiring: boolean }) => [f.name, f.amount, f.expiring]);
    // L'habitude de la collation d'abord (muesli), complétée par les autres (skyr à consommer bientôt, puis
    // beurre) ; un aliment jamais mangé n'est pas proposé
    expect(foods).toEqual([["Muesli maison", 60, false], ["Skyr nature", 150, true], ["Beurre doux", 10, false]]);
    expect(res.body.recipes).toEqual([]);
  });

  it("au dîner, propose aussi les recettes faisables sans rien acheter, à la bonne portion", async () => {
    const user = await createUser("eat-now-diner", { daily_calorie_goal: 2100, daily_protein_goal: 105 });
    const riz = await createIngredient({ name: "Riz test dîner" });
    const poulet = await createIngredient({ name: "Poulet test dîner" });
    const ready = await createRecipe(user, { name: "Riz au poulet test", servings: 2, ingredients: [{ id: riz.id, quantity: 200 }, { id: poulet.id, quantity: 200 }] });
    await createRecipe(user, { name: "Recette incomplète test", servings: 2, ingredients: [{ id: riz.id, quantity: 200 }, { id: (await createIngredient()).id }] });
    await stock(user, riz.id, 1000);
    await stock(user, poulet.id, 400);
    const res = await get(user, { today: "2026-11-04", hour: "20" });
    expect(res.body.moment).toBe("diner");
    // Rien de noté : 1,5 × un tiers = 1 050 kcal ; 400 kcal la portion → 2,5 bornées à 2 portions
    expect(res.body.recipes.map((r: { id: number }) => r.id)).toContain(ready.id);
    expect(res.body.recipes.find((r: { id: number }) => r.id === ready.id)).toMatchObject({ portions: 2, kcal: 800, minutes: 20 });
    expect(res.body.recipes.map((r: { name: string }) => r.name)).not.toContain("Recette incomplète test");
  });

  it("sans objectifs : portions habituelles, sans part visée ; refuse une heure invalide ; exige une session", async () => {
    const user = await createUser("eat-now-sans", { daily_calorie_goal: 0 });
    const pomme = await createIngredient({ name: "Pomme test" });
    await entry(user, { date: "2026-11-01", meal_type: "collation", ingredient_id: pomme.id, grams: 150 });
    await stock(user, pomme.id, 600);
    const res = await get(user, { today: "2026-11-04", hour: "16" });
    expect(res.body).toMatchObject({ moment: "collation", target: null, day: null });
    expect(res.body.foods.map((f: { name: string; amount: number }) => [f.name, f.amount])).toEqual([["Pomme test", 150]]);
    expect((await get(user, { today: "2026-11-04", hour: "24" })).status).toBe(400);
    expect((await call(eatNow.GET, "/x", { query: { hour: "12" } })).status).toBe(401);
  });

  it("ne montre jamais le garde-manger ni les habitudes d'un autre utilisateur", async () => {
    const owner = await createUser("eat-now-a");
    const other = await createUser("eat-now-b");
    const kiwi = await createIngredient({ name: "Kiwi test" });
    await entry(owner, { date: "2026-11-01", meal_type: "collation", ingredient_id: kiwi.id, grams: 100 });
    await stock(owner, kiwi.id, 500);
    await entry(other, { date: "2026-11-01", meal_type: "collation", ingredient_id: kiwi.id, grams: 100 });
    expect((await get(other, { today: "2026-11-04", hour: "16" })).body.foods).toEqual([]);
  });
});
