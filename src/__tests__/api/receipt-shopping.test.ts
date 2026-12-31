import * as budget from "@/app/api/budget/route";
import * as shopping from "@/app/api/shopping-list/route";
import * as checks from "@/app/api/shopping-list/checks/route";
import * as putAway from "@/app/api/shopping-list/put-away/route";
import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query } from "../support/api-harness";

const week = "2099-01-05";
async function setup(amount:number) {
  const owner=await createUser("shopreceipt");
  const {token,id:user}=owner;
  const ingredient=await createIngredient({unit:"g"});
  const get=async()=>(await call(budget.GET,"/x",{token})).body;
  const {home}=await get();
  const recipe=await createRecipe(owner,{servings:1,ingredients:[{id:ingredient.id,quantity:500}]});
  await query("INSERT INTO meal_plans(user_id,recipe_id,date,meal_type) VALUES($1,$2,$3,'diner')",[user,recipe.id,week]);
  const post=(body:object)=>call(budget.POST,"/x",{method:"POST",token,body:{home,...body}});
  const line={ingredient:ingredient.id,label:"Riz",unit:"g",amount,count:1,cents:250,food:true};
  const bill={shop:"Test",day:week,time:"10:20:30",total:250,articles:1,lines:[line]};
  expect((await post({action:"add",bill})).status).toBe(200);
  const {id,revision}=(await get()).bills[0];
  const item={index:0,quantity:amount,storage:"frais",expires_at:null,date_type:null};
  const store=(overrides={})=>post({action:"store",week,id,revision,items:[{...item,...overrides}]});
  const check={week,ingredient_id:ingredient.id,unit:"g",quantity:500,checked:true};
  expect((await call(checks.PUT,"/x",{token,method:"PUT",body:check})).status).toBe(200);
  const manual=()=>call(putAway.POST,"/x",{token,method:"POST",body:{week,items:[
    {source:"check",ingredient_id:ingredient.id,list_unit:"g",quantity:500,unit:"g",storage:"frais"}]}});
  const list=async()=>(await call(shopping.GET,"/x",{token,query:{startDate:week,endDate:"2099-01-11",today:week}})).body;
  const stock=async()=>Number((await query("SELECT quantity FROM pantry_items WHERE household_id=$1",[home])).rows[0]?.quantity ?? 0);
  return {store,manual,get,list,stock,user,ingredient,home};
}

describeDb("Ticket et courses",()=>{
  afterAll(closeDb);
  it("décoche le reliquat du repas et bloque un rangement manuel obsolète",async()=>{
    const s=await setup(200);
    expect((await s.store()).status).toBe(200);
    expect((await s.list())[0].to_buy).toBe(300);
    expect((await s.manual()).status).toBe(409);
    expect(await s.stock()).toBe(200);
  });
  it("réserve les repas avant les ajouts, convertit les kg et respecte les semaines et le texte libre",async()=>{
    const s=await setup(800);
    await query(`INSERT INTO shopping_extras(user_id,week_start,ingredient_id,name,quantity,unit,checked)
      VALUES ($1,$2,$3,'Test',1,'kg',true),($1,'2099-01-12',$3,'Test',1,'kg',true),($1,$2,NULL,'Test',1,'kg',true)`,[s.user,week,s.ingredient.id]);
    expect((await s.store()).status).toBe(200);
    expect(await s.list()).toHaveLength(0);
    const extras=await query("SELECT quantity,checked FROM shopping_extras WHERE household_id=$1 ORDER BY id",[s.home]);
    expect(extras.rows).toEqual([{quantity:0.7,checked:false},{quantity:1,checked:true},{quantity:1,checked:true}]);
  });
  it("termine un ajout manuel couvert et conserve le surplus en stock",async()=>{
    const s=await setup(1500);
    await query("INSERT INTO shopping_extras(user_id,week_start,ingredient_id,name,quantity,unit) VALUES($1,$2,$3,'Test',200,'g')",[s.user,week,s.ingredient.id]);
    expect((await s.store()).status).toBe(200);
    expect((await query("SELECT checked,stored_at IS NOT NULL AS stored FROM shopping_extras WHERE household_id=$1",[s.home])).rows)
      .toEqual([{checked:true,stored:true}]);
    expect(await s.stock()).toBe(1500);
  });
  it("exige un choix après un rangement depuis la liste, même sur un écran déjà ouvert",async()=>{
    const s=await setup(500);
    expect((await s.manual()).status).toBe(200);
    expect((await s.store()).status).toBe(409);
    const {version}=(await s.get()).previous[0];
    expect((await s.store({prior:{version,already:true}})).status).toBe(200);
    expect(await s.stock()).toBe(500);
    expect((await s.get()).bills[0].stored_lines).toEqual([0]);
  });
  it("autorise un deuxième achat confirmé pour le même ingrédient",async()=>{
    const s=await setup(500);
    await s.manual();
    const {version}=(await s.get()).previous[0];
    expect((await s.store({prior:{version,already:false}})).status).toBe(200);
    expect(await s.stock()).toBe(1000);
  });
  it("sérialise deux validations concurrentes depuis la liste et le ticket",async()=>{
    const s=await setup(500);
    const results=await Promise.all([s.store(),s.manual()]);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    expect(await s.stock()).toBe(500);
  });
  it("ne réserve pas un lot pour un repas après sa DLC",async()=>{
    const s=await setup(500);
    await query("INSERT INTO shopping_extras(user_id,week_start,ingredient_id,name,quantity,unit) VALUES($1,$2,$3,'Test',500,'g')",[s.user,week,s.ingredient.id]);
    expect((await s.store({date_type:"dlc",expires_at:"2099-01-04"})).status).toBe(200);
    expect((await s.list())[0].to_buy).toBe(500);
    expect((await query("SELECT stored_at FROM shopping_extras WHERE household_id=$1",[s.home])).rows[0].stored_at).not.toBeNull();
  });
});
