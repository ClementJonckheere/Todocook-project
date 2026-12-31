import { balanced, foodTotal, parseBills, readLine, measure } from "@/lib/receipt-budget";
import { generateWeek, type WeekData } from "@/lib/week-plan";

const example = `AUCHAN TEST
Le 15 février 2026 à 12:15:01
Caisse : 8 Ticket : 123
Hôte(sse) : 333
*6 OEUFS .. 3,99
*PATES 500G .. 2*1,50 3,00
*RIZ .. 24,99 9,98
LESSIVE .. 6,00
Total 22,97 €
TVA 1,70
6 Articles
VOTRE COMPTE
Numéro de carte 1234567890
TOTAL EUROS 0,50`;

it("distingue les articles des formats et corrige une multiplication uniquement si son montant concorde", () => {
  const { receipts, duplicates } = parseBills(example+"\n"+example);
  expect(duplicates).toBe(1);
  expect(receipts).toHaveLength(1);
  expect(balanced(receipts[0])).toBe(true);
  expect(receipts[0].lines.map(l=>l.count)).toEqual([1,2,2,1]);
  expect(receipts[0].day).toBe("2026-02-15");
  expect(foodTotal(receipts[0])).toBe(1697);
  expect(JSON.stringify(receipts)).not.toMatch(/carte|1234567890|TVA/);
  expect(readLine("RIZ 2+1,50 3,00")?.count).toBe(2);
  expect(readLine("RIZ 2*1,50 3,50")).toBeNull();
  expect(measure("PDT 2KG","g")).toBe(2000);
  expect(measure("6 CUISSES","g")).toBeUndefined();
  expect(balanced(parseBills(example.replace("22,97","22,07")).receipts[0])).toBe(false);
});

it("privilégie un panier connu dans le budget et tient compte du paquet entier",()=>{
  const data: WeekData = { lots:[],booked:[],budget:{cap:350,prices:{a:1,b:1},bookedCost:100,incomplete:false},
    recipes:["a","c","b"].map((key,id)=>({id,name:key,foods:[key],favorite:id===0,needs:[{key,quantity:100,pack:key==="a"?500:200}]})) };
  const menu=generateWeek(data,[{date:"2027-01-01",meal_type:"diner"}],1);
  expect(menu[0]).toMatchObject({recipe:{name:"b"},cost:200,incomplete:false});
});
