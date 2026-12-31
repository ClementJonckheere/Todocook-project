import * as plan from "@/app/api/week-plan/route";
import * as courses from "@/app/api/shopping-list/route";
import { call, closeDb, createRecipe, createIngredient, createUser, describeDb, query, randomUUID } from "../support/api-harness";

describeDb("Restes et achats groupés", () => {
  afterAll(closeDb);
  it("réserve les restes sans achat, vérifie les dates et annule une semaine incomplète", async () => {
    const user = await createUser("rest");
    const { token } = user;
    const home = (await query("SELECT home_of($1) AS id", [user.id])).rows[0].id;
    const ingredient = await createIngredient();
    await query("UPDATE ingredients SET package_quantity=500, package_unit='g' WHERE id=$1",[ingredient.id]);
    const recipe = await createRecipe(user, { servings: 1, ingredients: [{ id: ingredient.id, quantity: 150 }] });
    await query("UPDATE recipes SET shared_household_id=$1 WHERE id=$2", [home,recipe.id]);
    const start = "2099-01-05";
    const prep = (await query(`INSERT INTO meal_preps(user_id,recipe_id,request_id,cooked_on,use_by,portions,nutrition_per_portion,ingredients_per_portion)
      VALUES ($1,$2,$3,$4,'2099-01-06',2,'{}','[]') RETURNING id`,[user.id,recipe.id,randomUUID(),start])).rows[0].id;
    const read = async () => (await call(plan.GET, "/x", { token, query: { start } })).body;
    const make = (date: string) => ({ date, meal_type: "diner", recipe_id: recipe.id, home, members: [{id:user.id,portions:1}], request_id: randomUUID() });
    const send = (meals: object[]) => call(plan.POST, "/x", { token, method: "POST", body: { start, meals } });
    expect((await read()).preps[0].available).toBe(2);
    expect((await send([{...make(start),prep_id:prep,guests:1}])).status).toBe(409);
    expect((await send([make(start),{...make("2099-01-07"),prep_id:prep}])).status).toBe(409);
    expect((await read()).booked).toHaveLength(0);
    const meals = [{...make(start),prep_id:prep},{...make("2099-01-06"),prep_id:prep},make("2099-01-07"),make("2099-01-08")];
    expect((await send(meals)).status).toBe(201);
    expect((await send(meals)).status).toBe(200);
    expect((await read()).preps).toHaveLength(0);
    expect((await read()).carry).toContainEqual([ingredient.id + ":g",200]);
    expect((await send([{...make(start),meal_type:"dejeuner",prep_id:prep}])).status).toBe(409);
    const list = (await call(courses.GET, "/x", { token, query: { startDate:start, endDate:"2099-01-11", today:start } })).body;
    expect(list).toEqual([expect.objectContaining({to_buy:300,pack_size:500})]);
  });
});
