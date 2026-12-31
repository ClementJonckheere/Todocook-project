import * as budget from "@/app/api/budget/route";
import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query } from "../support/api-harness";

const week = "2099-01-05";
async function setup() {
  const owner = await createUser("checkout");
  const {token,id:user} = owner;
  const ingredient = await createIngredient({unit:"g"});
  const get = async () => (await call(budget.GET,"/x",{token})).body;
  const {home} = await get();
  const recipe = await createRecipe(owner,{servings:1,ingredients:[{id:ingredient.id,quantity:500}]});
  await query("INSERT INTO meal_plans(user_id,recipe_id,date,meal_type) VALUES($1,$2,$3,'diner')",[user,recipe.id,week]);
  const line = {ingredient:ingredient.id,label:"Riz 1kg",unit:"g",amount:1000,count:1,cents:250,food:true};
  const bill = {shop:"Test",day:week,time:"10:20:30",total:350,articles:2,lines:[line,{label:"Savon",food:false,count:1,cents:100}]};
  const item = {index:0,quantity:1000,storage:"frais",expires_at:"2099-01-09",date_type:"ddm"};
  const checkout = (items:object[]=[item])=>call(budget.POST,"/x",{method:"POST",token,body:{home,action:"checkout",week,bill,items}});
  const stock = async()=> (await query("SELECT quantity FROM pantry_items WHERE household_id=$1",[home])).rows;
  return {checkout,item,stock,get,user,ingredient};
}

describeDb("Retour de courses",()=>{
  afterAll(closeDb);
  it("annule aussi le ticket si une ligne est invalide",async()=>{
    const s = await setup();
    expect((await s.checkout([s.item,{...s.item,index:1}])).status).toBe(400);
    expect((await s.get()).bills).toEqual([]);
    expect(await s.stock()).toEqual([]);
  });
  it("ne crédite qu’une fois et distingue les besoins des repas, les ajouts et le surplus",async()=>{
    const s = await setup();
    await query("INSERT INTO shopping_extras(user_id,week_start,ingredient_id,name,quantity,unit) VALUES($1,$2,$3,'Riz',200,'g'),($1,$2,NULL,'Papier',1,'paquet')",[s.user,week,s.ingredient.id]);
    const results = await Promise.all([s.checkout(),s.checkout()]);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    const {bills} = await s.get();
    expect(bills).toHaveLength(1);
    expect(bills[0]).toMatchObject({stored_lines:[0],observations:[{index:0,kind:"ddm",date:"2099-01-09"}]});
    expect(results.find(r=>r.status===200)?.body).toMatchObject({
      id:bills[0].id,stored:1,remaining:[{name:"Papier",quantity:1}],surplus:[{quantity:300,unit:"g"}],
    });
    expect(await s.stock()).toEqual([{quantity:1000}]);
  });
  it("affiche la quantité manquante après un rangement partiel",async()=>{
    const s = await setup();
    const res = await s.checkout([{...s.item,quantity:300}]);
    expect(res.body).toMatchObject({stored:1,remaining:[{quantity:200,unit:"g"}],surplus:[]});
  });
});
