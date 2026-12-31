import * as choice from "@/app/api/meal-choice/route";
import * as courses from "@/app/api/shopping-list/route";
import { call, closeDb, createRecipe, createUser, describeDb, query, randomUUID } from "../support/api-harness";

describeDb("Remplacement ciblé", () => {
  afterAll(closeDb);
  const slot = { date: "2027-01-01", meal_type: "diner" };
  it("annule une substitution invalide, remplace le dîner et recalcule les courses une seule fois", async () => {
    const a = await createUser("swap");
    const { token } = a;
    const home = (await query("SELECT home_of($1) AS id", [a.id])).rows[0].id;
    const recipe = await createRecipe(a);
    const send = (body: object) => call(choice.POST, "/x", { token, method: "POST", body });
    const read = async (meal_type = "diner") => (await call(choice.GET, "/x", { token, query: { ...slot, meal_type } })).body;
    const old = { ...slot, home, planned_portions: 1, recipe_id: recipe.id, replace: "empty" };
    expect((await send({ ...old, request_id: randomUUID() })).status).toBe(201);
    expect((await send({ ...old, meal_type: "dejeuner", request_id: randomUUID() })).status).toBe(201);
    const previous = await read();
    expect(previous[0].diners).toEqual({members:[{id:a.id,portions:1}],profiles:[],guests:0});
    const replace = previous[0].token;
    expect((await send({ ...old, replace, request_id: randomUUID(), recipe_id: 2147483647 })).status).toBe(404);
    expect(await read()).toEqual(previous);
    for (const name of ["Poulet (blanc)", "Riz blanc", "Ail", "Oignon", "Huile d'olive"]) {
      await query("INSERT INTO ingredients(name, unit, calories, protein, carbs, fat) VALUES ($1,$2,100,1,1,1) ON CONFLICT DO NOTHING",
        [name, name.startsWith("Huile") ? "ml" : "g"]);
    }
    const meal = { ...slot, home, replace, draft: "Poulet au curry thaïlandais avec du riz",
      members: [{ id: a.id, portions: 1 }], guests: 3, request_id: randomUUID() };
    expect((await send(meal)).status).toBe(201);
    expect((await send(meal)).status).toBe(200);
    expect((await send({ ...meal, request_id: randomUUID() })).status).toBe(409);
    expect(await read()).toEqual([expect.objectContaining({ name: meal.draft, family: true })]);
    expect(await read("dejeuner")).toHaveLength(1);
    const list = (await call(courses.GET, "/x", { token, query: { startDate: slot.date, endDate: slot.date, today: slot.date } })).body;
    expect(list).toContainEqual(expect.objectContaining({ to_buy: 560 }));
    expect(list).toContainEqual(expect.objectContaining({ to_buy: 300 }));
    const first = (await read())[0];
    expect(first.diners).toEqual({members:meal.members,profiles:[],guests:3});
    const again = await send({ ...meal, replace: first.token, request_id: randomUUID() });
    expect(again.status).toBe(201);
    expect(again.body.replace_token).toBe((await read())[0].token);
    const copies = await query("SELECT id FROM recipes WHERE created_by=$1 AND name=$2", [a.id, meal.draft]);
    expect(copies.rows).toHaveLength(1);
    const current = (await read())[0];
    const race = await Promise.all([1, 2].map(() => send({ ...old, replace: current.token, request_id: randomUUID() })));
    expect(race.map(r => r.status).sort()).toEqual([201, 409]);
    const [last] = await read();
    expect(last.family).toBe(false);
    await query("UPDATE meal_plans SET consumed_portions=1 WHERE id=$1", [last.id]);
    expect(await read()).toEqual([]);
    expect((await send({ ...old, replace: last.token, request_id: randomUUID() })).status).toBe(409);
  });
});
