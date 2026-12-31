import * as budget from "@/app/api/budget/route";
import * as shopping from "@/app/api/shopping-list/route";
import * as week from "@/app/api/week-plan/route";
import { call, closeDb, createRecipe, createIngredient, createUser, describeDb, query } from "../support/api-harness";

describeDb("Budget du foyer",()=>{
  afterAll(closeDb);
  it("isole les foyers, refuse les imports incohérents et réutilise le dernier prix validé",async()=>{
    const a=await createUser("budget"), b=await createUser("other");
    const get=async(token=a.token)=>(await call(budget.GET,"/x",{token})).body;
    const {home}=await get();
    const ingredient=await createIngredient();
    const recipe=await createRecipe(a,{servings:1,ingredients:[{id:ingredient.id,quantity:100}]});
    await query("INSERT INTO meal_plans(user_id,recipe_id,date,meal_type) VALUES($1,$2,'2099-01-05','diner')",[a.id,recipe.id]);
    const send=(payload:object, token=a.token)=>call(budget.POST,"/x",{token,method:"POST",body:{home,...payload}});
    const line={label:"Test",food:true,count:1,cents:250,ingredient:ingredient.id,unit:"g",amount:500};
    const bill={shop:"Test",day:"2026-04-04",time:"15:10:02",total:250,articles:1,lines:[line]};
    expect((await send({action:"add",bill:{...bill,total:300}})).status).toBe(400);
    expect((await send({action:"add",bill:{...bill,raw:"secret"}})).status).toBe(400);
    expect((await send({action:"add",bill:{...bill,lines:[{...line,unit:"ml"}]}})).status).toBe(400);
    expect((await send({action:"add",bill},b.token)).status).toBe(409);
    const results=await Promise.all([send({action:"add",bill}),send({action:"add",bill})]);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    expect((await get(b.token)).bills).toHaveLength(0);
    expect((await send({action:"limit",limit:9000})).status).toBe(200);
    const start="2099-01-05";
    const view=async()=> (await call(week.GET,"/x",{token:a.token,query:{start}})).body.budget;
    expect(await view()).toMatchObject({cap:9000,bookedCost:50,incomplete:false});
    const list=await call(shopping.GET,"/x",{token:a.token,query:{startDate:start,endDate:"2099-01-11",today:start}});
    expect(list.body[0].unit_price).toBe(0.5);
    const id=(await get()).bills[0].id;
    const update={action:"edit",id,revision:1,bill:{...bill,lines:[{...line,amount:250}]}};
    expect((await send(update)).status).toBe(200);
    expect((await send(update)).status).toBe(409);
    expect(await view()).toMatchObject({bookedCost:100});
    expect((await send({action:"remove",id,home:(await get(b.token)).home},b.token)).status).toBe(404);
    expect((await send({action:"remove",id})).status).toBe(200);
    expect((await view()).incomplete).toBe(true);
    expect((await send({action:"add",bill:{...bill,day:start,articles:2,total:400,lines:[
      line,{label:"Savon",count:1,cents:150,food:false}]}})).status).toBe(200);
    expect(await view()).toMatchObject({paid:250,bookedCost:50});
  });
});
