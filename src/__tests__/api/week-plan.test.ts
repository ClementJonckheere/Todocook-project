import * as plan from "@/app/api/week-plan/route";
import * as courses from "@/app/api/shopping-list/route";
import * as pantry from "@/app/api/pantry/route";
import { call, closeDb, createRecipe, createIngredient, createUser, describeDb, query, randomUUID } from "../support/api-harness";

describeDb("Génération hebdomadaire", () => {
  afterAll(closeDb);
  it("inclut les repas passés non servis et ne réserve pas un lot devenu périmé", async()=>{
    const user=await createUser("weekMissed");
    const {id}=await createIngredient({unit:"g"});
    const recipe=await createRecipe(user,{servings:1,ingredients:[{id,quantity:100}]});
    const start="2025-01-06";
    await query("INSERT INTO meal_plans(user_id,recipe_id,date,meal_type) VALUES($1,$2,$3,'diner')",[user.id,recipe.id,start]);
    const item=await query("INSERT INTO pantry_items(user_id,ingredient_id,quantity,unit) VALUES($1,$2,0,'g') RETURNING id",[user.id,id]);
    await query("INSERT INTO pantry_lots(pantry_item_id,quantity,expires_at,date_type) VALUES($1,100,'2025-01-07','dlc')",[item.rows[0].id]);
    await query(`INSERT INTO grocery_receipts(household_id,shop,day,purchased_at,total,articles,lines)
      VALUES(home_of($1),'Test',$2,'10:00:00',300,1,$3)`,
      [user.id,start,JSON.stringify([{label:"Test",ingredient:id,unit:"g",amount:1000,food:true,count:1,cents:300}])]);
    const menu=await call(plan.GET,"/x",{token:user.token,query:{start}});
    expect(menu.body.budget.bookedCost).toBeCloseTo(30);
    const list=await call(courses.GET,"/x",{token:user.token,query:{startDate:start,endDate:"2025-01-12"}});
    expect(list.body).toMatchObject([{id,to_buy:100,unit_price:0.3}]);
  });

  it("réserve le stock, protège les repas et écrit toute la sélection une seule fois", async () => {
    const user = await createUser("week");
    const { token } = user;
    const home = (await query("SELECT home_of($1) AS id", [user.id])).rows[0].id;
    const ingredient = await createIngredient();
    const second = await createIngredient();
    const recipe = await createRecipe(user, { servings: 1, ingredients: [{ id: ingredient.id, quantity: 100 }, { id: second.id, quantity: 10 }] });
    await query("UPDATE recipes SET shared_household_id=$1 WHERE id=$2", [home,recipe.id]);
    await call(pantry.POST,"/x",{ token, method:"POST", body:{ingredient_id:ingredient.id,quantity:350,unit:"g"} });
    const start = "2099-01-05";
    const read = async () => (await call(plan.GET, "/x", { token, query: { start } })).body;
    const make = (date: string) => ({ date, meal_type: "diner", recipe_id: recipe.id, home, members: [{id:user.id,portions:1}], guests: 1, request_id: randomUUID() });
    const send = (meals: object[]) => call(plan.POST, "/x", { token, method: "POST", body: { start, meals } });
    expect((await read()).recipes).toContainEqual(expect.objectContaining({id:recipe.id}));
    expect((await send([make(start),make(start)])).status).toBe(400);
    expect((await send([make(start),{...make("2099-01-06"), recipe_id:2147483647}])).status).toBe(404);
    expect((await read()).booked).toHaveLength(0);
    const race = [[make(start)], [make(start)]];
    const results = await Promise.all(race.map(send));
    expect(results.map(r => r.status).sort()).toEqual([201,409]);
    expect((await send(race[results.findIndex(r => r.status === 201)])).status).toBe(200);
    expect((await read()).lots).toContainEqual(expect.objectContaining({key:ingredient.id + ":g",quantity:150}));
    expect((await send([make("2099-01-06"),make(start)])).status).toBe(409);
    expect((await read()).booked).toHaveLength(1);
    expect((await send([make("2099-01-06"),make("2099-01-07")])).status).toBe(201);
    const list = (await call(courses.GET, "/x", { token, query: { startDate:start, endDate:"2099-01-11", today:start } })).body;
    expect(list).toContainEqual(expect.objectContaining({ to_buy:250 }));
  });
});
