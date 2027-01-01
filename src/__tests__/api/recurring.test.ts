import * as recurring from "@/app/api/recurring/route";
import * as homes from "@/app/api/household/route";
import {todayInAppTimezone} from "@/lib/timezone";
import {call,closeDb,createIngredient,createUser,createRecipe,describeDb,query,randomUUID} from "../support/api-harness";

const get=async(token:string)=>{
  const result=await call(recurring.GET,"/x",{token});
  expect(result.status).toBe(200);
  return result.body;
};
const send=(token:string,body:object)=>call(recurring.POST,"/x",{method:"POST",token,body});

describeDb("Achats récurrents du foyer",()=>{
  afterAll(closeDb);
  it("partage les seuils et sérialise les ajouts sans exposer un autre foyer",async()=>{
    const a=await createUser("habit"),b=await createUser("habitB"),other=await createUser("habitOutside");
    const {home,week}=await get(a.token);
    const invite=await call(homes.POST,"/x",{method:"POST",token:a.token,body:{action:"invite",home}});
    expect((await call(homes.POST,"/x",{method:"POST",token:b.token,body:{action:"join",home:(await get(b.token)).home,token:invite.body.token}})).status).toBe(200);
    const {id}=await createIngredient({unit:"g"});
    const settings={action:"settings",home,ingredient:id,minimum:1500,unit:"g",enabled:true,revision:0};
    expect((await send(other.token,settings)).status).toBe(409);
    expect((await send(a.token,settings)).status).toBe(200);
    expect((await send(b.token,settings)).status).toBe(409);
    expect((await get(other.token)).rows).toHaveLength(0);
    expect((await get(b.token)).rows[0].quantity).toBe(1500);
    const add={action:"add",week,home,ingredient:id,quantity:1500,unit:"g",revision:1};
    const results=await Promise.all([send(a.token,add),send(b.token,add)]);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    expect((await get(a.token)).rows[0]).toMatchObject({listed:1500,quantity:0});
    await query("UPDATE shopping_extras SET quantity=250 WHERE household_id=$1",[home]);
    expect((await send(a.token,add)).status).toBe(409);
    expect((await send(b.token,{...add,quantity:1250})).status).toBe(200);
    expect((await query("SELECT quantity FROM shopping_extras WHERE household_id=$1",[home])).rows).toEqual([{quantity:1500}]);
    expect((await send(b.token,{...settings,enabled:false,revision:1})).status).toBe(200);
    expect((await get(a.token)).rows[0].enabled).toBe(false);
  });
  it("combine les tickets avec le stock utilisable, les repas et les ajouts déjà cochés",async()=>{
    const a=await createUser("habitMilk");
    const {home,week}=await get(a.token);
    const {id}=await createIngredient({unit:"g"});
    const day=todayInAppTimezone();
    await query(`INSERT INTO grocery_receipts(household_id,shop,day,purchased_at,total,articles,lines)
      SELECT $1,'Test',$2::date-n,'10:00:00',200,1,$3::jsonb FROM unnest(ARRAY[0,7,14]) n`,
      [home,day,JSON.stringify([{label:"Riz",ingredient:id,unit:"g",amount:2000,food:true,count:1,cents:200}])]);
    const recipe=await createRecipe(a,{servings:1,ingredients:[{id,quantity:800}]});
    await query("INSERT INTO meal_plans(user_id,recipe_id,date,meal_type) VALUES($1,$2,$3,'diner')",[a.id,recipe.id,day]);
    const item=(await query("INSERT INTO pantry_items(user_id,ingredient_id,quantity,unit) VALUES($1,$2,0,'g') RETURNING id",[a.id,id])).rows[0];
    await query("INSERT INTO pantry_lots(pantry_item_id,quantity,expires_at,date_type) VALUES($1,300,NULL,NULL),($1,1000,'2020-01-01','dlc')",[item.id]);
    await query("INSERT INTO shopping_extras(user_id,week_start,ingredient_id,name,quantity,unit,checked) VALUES($1,$2,$3,'Test',0.2,'kg',true)",[a.id,week,id]);
    expect((await get(a.token)).rows[0]).toMatchObject({weekly:2000,stock:300,listed:700,quantity:1000});
    await query("UPDATE shopping_extras SET quantity=NULL,unit=NULL WHERE household_id=$1",[home]);
    expect((await get(a.token)).rows[0]).toMatchObject({uncertain:true,quantity:0});
  });
  it("compte la cuisson des portions une seule fois même quand elles sont ensuite servies",async()=>{
    const a=await createUser("habitPrep");
    const {id}=await createIngredient({unit:"g"});
    const recipe=await createRecipe(a,{servings:1,ingredients:[{id,quantity:100}]});
    const day=todayInAppTimezone();
    const lines=JSON.stringify([{ingredient_id:id,quantity:100,unit:"g"}]);
    for (const n of [0,7,14]) {
      const prep=await query(`INSERT INTO meal_preps(user_id,recipe_id,request_id,cooked_on,portions,use_by,nutrition_per_portion,ingredients_per_portion)
        VALUES($1,$2,$3,$4::date-$5::int,4,$4::date,'{}',$6) RETURNING id`,[a.id,recipe.id,randomUUID(),day,n,lines]);
      await query(`INSERT INTO meal_plans(user_id,recipe_id,date,meal_type,prep_id,consumed_portions,ingredients_per_portion)
        VALUES($1,$2,$3::date-$4::int,'diner',$5,1,$6)`,[a.id,recipe.id,day,n,prep.rows[0].id,lines]);
    }
    expect((await get(a.token)).rows[0]).toMatchObject({source:"cooking",weekly:300,quantity:300});
  });
  it("refuse un lot périmé, répété ou étranger et ne complète les courses qu’une fois",async()=>{
    const a=await createUser("batchHabit"),other=await createUser("batchOther");
    const {home,week}=await get(a.token);
    const items=[];
    for (const minimum of [250,500]) {
      const {id}=await createIngredient({unit:"g"});
      expect((await send(a.token,{action:"settings",ingredient:id,home,unit:"g",minimum,enabled:true,revision:0})).status).toBe(200);
      items.push({ingredient:id,unit:"g",revision:1,quantity:minimum});
    }
    const batch={action:"batch",week,home,items};
    expect((await send(other.token,batch)).status).toBe(409);
    expect((await send(a.token,{...batch,items:[items[0],items[0]]})).status).toBe(400);
    expect((await send(a.token,{...batch,items:[items[0],{...items[1],quantity:400}]})).status).toBe(409);
    const list=async()=> (await query("SELECT quantity FROM shopping_extras WHERE household_id=$1 ORDER BY quantity",[home])).rows;
    expect(await list()).toHaveLength(0);
    const results=await Promise.all([send(a.token,batch),send(a.token,batch)]);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    expect(await list()).toEqual([{quantity:250},{quantity:500}]);
  });
  it("réduit la cible automatique après des pertes récurrentes et respecte le minimum manuel",async()=>{
    const a=await createUser("habitLoss");
    const {home,today}=await get(a.token);
    const {id}=await createIngredient({unit:"g"});
    await query(`INSERT INTO grocery_receipts(household_id,shop,day,purchased_at,total,articles,lines)
      SELECT $1,'Test',$2::date-n,'10:00:00',200,1,$3::jsonb FROM unnest(ARRAY[0,7,14]) n`,
      [home,today,JSON.stringify([{label:"Riz",ingredient:id,unit:"g",amount:1000,food:true,count:1,cents:200}])]);
    await query(`INSERT INTO waste_logs(user_id,request_id,date,source,reason,ingredient_id,name,quantity,unit,cost_home)
      SELECT $1,gen_random_uuid(),$2::date-n,'garde-manger','trop',$3,'Riz',200,'g',$4 FROM unnest(ARRAY[2,9]) n`,[a.id,today,id,home]);
    expect((await get(a.token)).rows[0]).toMatchObject({weekly:1000,wasteReduction:200,quantity:800});
    await send(a.token,{action:"settings",ingredient:id,unit:"g",minimum:1200,revision:0,enabled:true,home});
    expect((await get(a.token)).rows[0]).toMatchObject({wasteReduction:0,quantity:1200});
  });
});
