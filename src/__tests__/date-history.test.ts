import { dateHint, dateHistory } from "@/lib/date-history";
import type { SavedBill } from "@/lib/receipt-budget";

const bill = (day:string,date:string,kind:"dlc"|"ddm"="dlc"):SavedBill=>({
  shop:"Marché",day,time:"11:00:00",id:1,revision:1,articles:1,total:150,stored_lines:[0],
  lines:[{label:"Yaourt 125g",food:true,count:1,cents:150,ingredient:3,unit:"g",amount:125}],
  observations:[{index:0,ingredient:3,date,kind}],
});
const a=bill("2026-03-01","2026-03-09");
const b=bill("2026-03-23","2026-03-30");
const current=bill("2026-04-04","2026-04-15");
const hint=(bills:SavedBill[],target=current,today=current.day)=>dateHint(dateHistory(bills),target,0,today);

it("propose une durée calendaire prudente à partir de deux relevés distincts",()=>{
  expect(hint([a,b,current])).toEqual({date:"2026-04-11",days:7,kind:"dlc",count:2});
  expect(hint([a,b],current,"2026-04-12")).toBeUndefined();
});
it("ignore les doublons, les séries incohérentes et les changements de produit",()=>{
  expect(hint([a,a])).toBeUndefined();
  expect(hint([a,bill(b.day,"2026-04-24")])).toBeUndefined();
  expect(hint([a,bill(b.day,"2026-03-30","ddm")])).toBeUndefined();
  expect(hint([a,b],{...current,shop:"Autre"})).toBeUndefined();
  expect(hint([a,b],{...current,lines:[{...current.lines[0],ingredient:4}]})).toBeUndefined();
});
