import * as budget from "@/app/api/budget/route";
import * as homes from "@/app/api/household/route";
import { call, closeDb, createIngredient, createUser, describeDb, query } from "../support/api-harness";

describeDb("Rangement du ticket familial",()=>{
  afterAll(closeDb);
  it("annule les lots invalides et range chaque ligne une seule fois entre deux appareils",async()=>{
    const a=await createUser("stockA"), b=await createUser("stockB"), other=await createUser("outside");
    const get=async(token=a.token)=>(await call(budget.GET,"/x",{token})).body;
    const {home}=await get();
    const invite=await call(homes.POST,"/x",{method:"POST",token:a.token,body:{action:"invite",home}});
    expect((await call(homes.POST,"/x",{method:"POST",token:b.token,body:{
      action:"join",home:(await get(b.token)).home,token:invite.body.token}})).status).toBe(200);
    const ingredient=await createIngredient();
    const send=(payload:object, token=a.token)=>call(budget.POST,"/x",{token,method:"POST",body:{home,...payload}});
    const line={label:"Test",food:true,count:1,cents:250,ingredient:ingredient.id,unit:"g",amount:500};
    const bill={shop:"Test",day:"2026-04-04",time:"15:10:02",total:500,articles:2,lines:[line,{...line,label:"Autre"}]};
    expect((await send({action:"add",bill})).status).toBe(200);
    const {id,revision}=(await get(b.token)).bills[0];
    const item={index:0,quantity:350,storage:"congelateur",expires_at:"2099-12-01",date_type:"ddm"};
    const store={action:"store",id,revision,items:[item]};
    const stock=async()=> (await query("SELECT quantity,storage FROM pantry_items WHERE household_id=$1 ORDER BY storage",[home])).rows;
    expect((await send({...store,home:(await get(other.token)).home},other.token)).status).toBe(404);
    expect((await send({...store,items:[item,item]})).status).toBe(409);
    expect((await send({...store,items:[item,{...item,index:1,quantity:501}]})).status).toBe(400);
    expect(await stock()).toHaveLength(0);
    const results=await Promise.all([send(store),send(store,b.token)]);
    expect(results.map(r=>r.status).sort()).toEqual([200,409]);
    expect((await get()).bills[0].stored_lines).toEqual([0]);
    expect((await send({...store,revision:2})).status).toBe(409);
    expect((await send({action:"edit",id,revision:2,bill:{...bill,lines:[...bill.lines].reverse()}})).status).toBe(400);
    expect((await send({...store,revision:2,items:[{...item,index:1,storage:"frais"}]})).status).toBe(200);
    expect((await stock()).map(r=>[r.storage,Number(r.quantity)])).toEqual([["congelateur",350],["frais",350]]);
    const saved=(await get(b.token)).bills[0];
    expect(saved.stored_lines).toEqual([0,1]);
    expect(saved.observations).toEqual([{index:1,ingredient:ingredient.id,date:item.expires_at,kind:"ddm"}]);
  });
});
