import { randomUUID } from "crypto";
import { call, closeDb, createIngredient, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import * as repeat from "@/app/api/food-journal/repeat/route";
import * as foodJournal from "@/app/api/food-journal/route";
import { repeatItems, toRepeatLines, type LastMeal } from "@/lib/repeat-meal";

describeDb("Reprendre mon dernier repas", () => {
  let user: TestUser;
  beforeAll(async () => { user = await createUser("repeat-meal"); });
  afterAll(closeDb);

  const stock = async (ingredientId: number) =>
    Number((await query("SELECT quantity FROM pantry_items WHERE user_id = $1 AND ingredient_id = $2", [user.id, ingredientId])).rows[0]?.quantity);
  const entry = (body: object, owner = user) =>
    call(foodJournal.POST, "/x", { method: "POST", token: owner.token, body: { entry_key: randomUUID(), ...body } });
  const last = (meal_type: string, before: string, owner = user) =>
    call(repeat.GET, "/x", { token: owner.token, query: { meal_type, before } });
  const add = (body: object, owner = user) =>
    call(repeat.POST, "/x", { method: "POST", token: owner.token, body });

  it("retrouve le dernier petit-déjeuner avant le jour affiché, avec ses quantités", async () => {
    const muesli = await createIngredient({ name: "Muesli test" });
    const lait = await createIngredient({ name: "Lait test" });
    await query("UPDATE ingredients SET package_unit = 'ml' WHERE id = $1", [lait.id]);
    await entry({ date: "2026-05-01", meal_type: "petit-dejeuner", ingredient_id: muesli.id, grams: 50 });
    await entry({ date: "2026-05-03", meal_type: "petit-dejeuner", ingredient_id: muesli.id, grams: 60 });
    await entry({ date: "2026-05-03", meal_type: "petit-dejeuner", ingredient_id: lait.id, grams: 200, unit: "ml" });
    await entry({ date: "2026-05-03", meal_type: "diner", ingredient_id: muesli.id, grams: 30 });
    await entry({ date: "2026-05-04", meal_type: "petit-dejeuner", ingredient_id: muesli.id, grams: 80 });

    const res = await last("petit-dejeuner", "2026-05-04");
    expect(res.status).toBe(200);
    expect(res.body.date).toBe("2026-05-03");
    expect(res.body.items.map((i: { name: string; grams: number; unit: string }) => [i.name, i.grams, i.unit]))
      .toEqual([["Muesli test", 60, "g"], ["Lait test", 200, "ml"]]);

    expect((await last("collation", "2026-05-04")).body).toBeNull();
  });

  it("reprend un repas où le même aliment figure deux fois (2 × 30 g de pain)", async () => {
    const pain = await createIngredient({ name: "Pain repris" });
    await entry({ date: "2026-06-01", meal_type: "petit-dejeuner", ingredient_id: pain.id, grams: 30 });
    await entry({ date: "2026-06-01", meal_type: "petit-dejeuner", ingredient_id: pain.id, grams: 30 });
    const meal = (await last("petit-dejeuner", "2026-06-02")).body as LastMeal;
    expect(meal.items).toHaveLength(2);
    const items = repeatItems(toRepeatLines(meal.items), new Map(), randomUUID);
    const res = await add({ date: "2026-06-02", meal_type: "petit-dejeuner", from_pantry: false, items });
    expect(res.status).toBe(201);
    expect(res.body.ids).toHaveLength(2);
    // Renvoi après une coupure : rien de plus
    expect((await add({ date: "2026-06-02", meal_type: "petit-dejeuner", from_pantry: false, items })).body.ids).toEqual([]);
  });

  it("renvoi « sans retrait » d'un repas retiré du stock : refusé (409), pas confirmé à tort", async () => {
    const muesli = await createIngredient();
    await query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit) VALUES ($1, $2, 500, 'g')", [user.id, muesli.id]);
    const items = [{ ingredient_id: muesli.id, grams: 60, entry_key: randomUUID() }];
    expect((await add({ date: "2026-06-05", meal_type: "collation", from_pantry: true, items })).status).toBe(201);
    expect(await stock(muesli.id)).toBe(440);
    const changed = await add({ date: "2026-06-05", meal_type: "collation", from_pantry: false, items });
    expect(changed.status).toBe(409);
    expect(await stock(muesli.id)).toBe(440);
    // Renvoi identique alors que le stock est épuisé entre-temps : reconnu comme le même repas
    await query("UPDATE pantry_items SET quantity = 0 WHERE user_id = $1 AND ingredient_id = $2", [user.id, muesli.id]);
    const again = await add({ date: "2026-06-05", meal_type: "collation", from_pantry: true, items });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ ids: [], replayed: 1 });
  });

  it("ajoute tout en une fois, retire du garde-manger seulement ce qui y est, sans doublon au renvoi", async () => {
    const muesli = await createIngredient();
    const lait = await createIngredient();
    await query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit) VALUES ($1, $2, 500, 'g')", [user.id, muesli.id]);
    const body = {
      date: "2026-05-10", meal_type: "petit-dejeuner", from_pantry: true,
      items: [
        { ingredient_id: muesli.id, grams: 75, entry_key: randomUUID() },
        { ingredient_id: lait.id, grams: 200, entry_key: randomUUID() },
      ],
    };
    const res = await add(body);
    expect(res.status).toBe(201);
    expect(res.body.ids).toHaveLength(2);
    expect(res.body.pantry.deducted).toEqual([{ name: muesli.name, amount: 75, unit: "g" }]);
    expect(await stock(muesli.id)).toBe(425);
    const day = (await call(foodJournal.GET, "/x", { token: user.token, query: { date: "2026-05-10" } })).body;
    expect(day.map((e: { ingredient_id: number; grams: number; from_pantry: boolean }) => [e.ingredient_id, Number(e.grams), e.from_pantry]))
      .toEqual([[muesli.id, 75, true], [lait.id, 200, false]]);

    // Réponse perdue, renvoi identique : rien de plus
    const again = await add(body);
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ ids: [], replayed: 2 });
    expect(await stock(muesli.id)).toBe(425);
    expect((await call(foodJournal.GET, "/x", { token: user.token, query: { date: "2026-05-10" } })).body).toHaveLength(2);
  });

  it("sans from_pantry, rien n'est retiré du stock", async () => {
    const pain = await createIngredient();
    await query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit) VALUES ($1, $2, 300, 'g')", [user.id, pain.id]);
    const res = await add({ date: "2026-05-11", meal_type: "petit-dejeuner", from_pantry: false, items: [{ ingredient_id: pain.id, grams: 50, entry_key: randomUUID() }] });
    expect(res.status).toBe(201);
    expect(res.body.pantry).toBeUndefined();
    expect(await stock(pain.id)).toBe(300);
  });

  it("tout ou rien : un aliment devenu invalide annule l'ajout et le stock", async () => {
    const ok = await createIngredient();
    const sansValeurs = await createIngredient({ name: "Sans valeurs test", calories: null });
    await query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit) VALUES ($1, $2, 100, 'g')", [user.id, ok.id]);
    const res = await add({
      date: "2026-05-12", meal_type: "dejeuner", from_pantry: true,
      items: [{ ingredient_id: ok.id, grams: 40, entry_key: randomUUID() }, { ingredient_id: sansValeurs.id, grams: 10, entry_key: randomUUID() }],
    });
    expect(res.status).toBe(422);
    expect(res.body.error).toContain("Sans valeurs test");
    expect(await stock(ok.id)).toBe(100);
    expect((await call(foodJournal.GET, "/x", { token: user.token, query: { date: "2026-05-12" } })).body).toHaveLength(0);
  });

  it("chaque utilisateur ne voit que ses repas ; les entrées invalides sont refusées", async () => {
    const other = await createUser("repeat-other");
    expect((await last("petit-dejeuner", "2026-05-04", other)).body).toBeNull();
    expect((await add({ date: "2026-05-12", meal_type: "diner", from_pantry: false, items: [] })).status).toBe(400);
    const key = randomUUID();
    const food = await createIngredient();
    expect((await add({ date: "2026-05-12", meal_type: "diner", from_pantry: false, items: [{ ingredient_id: food.id, grams: 1, entry_key: key }, { ingredient_id: food.id, grams: 2, entry_key: key }] })).status).toBe(400);
    expect((await call(repeat.GET, "/x", { token: user.token, query: { meal_type: "brunch", before: "2026-05-04" } })).status).toBe(400);
  });
});
