import * as summary from "@/app/api/budget/summary/route";
import * as budget from "@/app/api/budget/route";
import * as recipe from "@/app/api/recipes/[id]/route";
import { call,closeDb,createUser,createIngredient,createRecipe,describeDb,query } from "../support/api-harness";

describeDb("Pilotage du budget",()=>{
  afterAll(closeDb);
  it("isole les foyers et protège les objectifs hebdomadaires et mensuels",async()=>{
    const {token}=await createUser("monthly"),other=await createUser("second");
    const get=async(period="month")=>(await call(summary.GET,"/x",{token,query:{day:"2027-01-01",period}})).body;
    const {home}=await get();
    const save=(limit:number|null,previous:number|null,auth=token)=>call(summary.PUT,"/x",{method:"PUT",token:auth,
      body:{period:"month",home,limit,previous}});
    expect((await save(30000,null,other.token)).status).toBe(409);
    const results=await Promise.all([save(30000,null),save(40000,null)]);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    const {limit}=await get();
    expect([30000,40000]).toContain(limit);
    expect((await get("week")).limit).toBeNull();
    expect((await save(null,limit)).status).toBe(200);
    expect((await get()).limit).toBeNull();
  });
  it("compare les prix sur deux mois, pondère les lignes du même ticket et exclut le non-alimentaire",async()=>{
    const user=await createUser("unitprice"),other=await createUser("otherprice");
    const {token}=user;
    const read=async(auth=token)=>(await call(summary.GET,"/x",{token:auth,query:{period:"month",day:"2026-06-03"}})).body;
    const {home}=await read();
    const rice=await createIngredient({unit:"g"});
    const line={food:true,ingredient:rice.id,label:"RIZ",count:1,cents:100,amount:500,unit:"g"};
    const add=(day:string,shop:string,lines:{cents:number;count:number}[])=>call(budget.POST,"/x",{token,method:"POST",
      body:{home,action:"add",bill:{shop,day,time:"09:00:00",articles:lines.length,total:lines.reduce((n,l)=>n+l.cents,0),lines}}});
    expect((await add("2026-05-30","A",[line])).status).toBe(200);
    expect((await add("2026-06-01","B",[line])).status).toBe(200);
    const soap={label:"Savon",count:1,cents:400,food:false};
    expect((await add("2026-06-02","A",[line,{...line,cents:140},soap])).status).toBe(200);
    const data=await read();
    expect(data.paid).toBe(340);
    expect(data.prices).toMatchObject([{shop:"A",cents:0.24,previous:0.2,previous_day:"2026-05-30"},{shop:"B",previous:null}]);
    expect((await read(other.token)).prices).toHaveLength(0);
    const dish=await createRecipe(user,{ingredients:[{id:rice.id,quantity:250}]});
    expect((await call(recipe.GET,"/x",{token,params:{id:dish.id}})).body.ingredients[0].cost_cents).toBe(60);
    await query("INSERT INTO meal_plans(user_id,recipe_id,date,meal_type) VALUES($1,$2,'2099-02-08','diner')",[user.id,dish.id]);
    const future=await call(summary.GET,"/x",{token,query:{period:"week",day:"2099-02-08"}});
    expect(future.body.forecast).toMatchObject({cents:30,missing:0});
  });
});
