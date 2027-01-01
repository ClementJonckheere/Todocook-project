import * as plan from "@/app/api/week-plan/route";
import { defaults, neutral } from "@/lib/week-preferences";
import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query, randomUUID } from "../support/api-harness";

describeDb("Préférences du planning",()=>{
  afterAll(closeDb);
  it("isole les foyers, refuse un profil étranger, protège une modification et revérifie avant validation",async()=>{
    const a=await createUser("prefA"),b=await createUser("prefB");
    const start="2099-01-05";
    const read=async(token=a.token)=>(await call(plan.GET,"/x",{token,query:{start}})).body.preferences;
    const {home,revision}=await read();
    const other=await read(b.token);
    const profile=async(h:number)=>(await query("INSERT INTO household_profiles(household_id,name) VALUES($1,'Léo') RETURNING id",[h])).rows[0].id;
    const id=await profile(home),foreign=await profile(other.home);
    const tastes={...neutral,exclude:"arachide"};
    const write=(p:number,token=a.token)=>call(plan.PUT,"/x",{method:"PUT",token,
      body:{home,revision,rules:defaults,mine:neutral,profiles:[{id:p,tastes}]}});
    expect((await write(foreign)).status).toBe(409);
    expect((await write(id,b.token)).status).toBe(409);
    const race=await Promise.all([write(id),write(id)]);
    expect(race.map(r=>r.status).sort()).toEqual([200,409]);
    expect((await read()).people["p"+id]).toEqual(tastes);
    expect((await read(b.token)).people["p"+foreign]).toEqual(neutral);
    const food=await createIngredient({name:"Arachide "+randomUUID()});
    const recipe=await createRecipe(a,{ingredients:[{id:food.id}]});
    await query("UPDATE recipes SET shared_household_id=$1 WHERE id=$2",[home,recipe.id]);
    const meal={home,date:start,meal_type:"diner",recipe_id:recipe.id,members:[{id:a.id,portions:1}],request_id:randomUUID()};
    const submit=(profiles:object[])=>call(plan.POST,"/x",{method:"POST",token:a.token,body:{start,meals:[{...meal,profiles}]}});
    expect((await submit([{id,portions:0.5}])).status).toBe(409);
    expect((await submit([])).status).toBe(201);
  });
});
