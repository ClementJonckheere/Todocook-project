import { call, closeDb, createIngredient, createUser, describeDb } from "../support/api-harness";
import * as budget from "@/app/api/budget/route";
import * as ingredients from "@/app/api/ingredients/route";

describeDb("V3 · vérification des versions du foyer",()=>{
  afterAll(closeDb);
  it("refuse deux écritures concurrentes depuis le même budget et permet de le supprimer ensuite",async()=>{
    const {token}=await createUser("concurrentCap");
    const get=async()=>(await call(budget.GET,"/x",{token})).body;
    const {home}=await get();
    const set=(limit:number|null,previous:number|null)=>call(budget.POST,"/x",{
      method:"POST",token,body:{action:"limit",home,limit,previous}});
    const responses=await Promise.all([set(8000,null),set(12000,null)]);
    expect(responses.map(r=>r.status).sort()).toEqual([200,409]);
    const {limit}=await get();
    expect([8000,12000]).toContain(limit);
    expect((await set(null,limit)).status).toBe(200);
    expect((await get()).limit).toBeNull();
  });
  it("conserve un ticket corrigé si la suppression vient d’un ancien écran",async()=>{
    const {token}=await createUser("staleBill");
    const get=async()=>(await call(budget.GET,"/x",{token})).body;
    const {home}=await get();
    const send=(data:object)=>call(budget.POST,"/x",{method:"POST",token,body:{...data,home}});
    const line={label:"Test",food:true,count:1,cents:250};
    const bill={shop:"Test",day:"2026-04-04",time:"15:10:02",total:250,articles:1,lines:[line]};
    expect((await send({action:"add",bill})).status).toBe(200);
    const {id,revision}=(await get()).bills[0];
    expect((await send({action:"edit",id,revision,bill:{...bill,lines:[{...line,food:false}]}})).status).toBe(200);
    expect((await send({action:"remove",id,revision})).status).toBe(409);
    expect((await get()).bills[0].lines[0].food).toBe(false);
    expect((await send({action:"remove",id,revision:revision+1})).status).toBe(200);
  });
  it("limite les champs du sélecteur aux données nécessaires",async()=>{
    const {token}=await createUser("picker");
    const {id}=await createIngredient();
    const res=await call(ingredients.GET,"/x",{token,query:{view:"picker"}});
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.find((r:{id:number})=>r.id===id)).sort()).toEqual(["id","name","unit"]);
  });
});
