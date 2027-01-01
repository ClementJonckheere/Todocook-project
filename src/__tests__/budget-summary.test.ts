import { displayPrice,forecast,periodBounds } from "@/lib/budget-summary";
import { cheaperMeal,generateWeek,slotKey,type Slot,type WeekData } from "@/lib/week-plan";

it("sépare le mois de la semaine à cheval sur le nouvel an",()=>{
  expect(periodBounds("2027-01-01","week")).toEqual({start:"2026-12-28",end:"2027-01-03"});
  expect(periodBounds("2028-02-20","month")).toEqual({start:"2028-02-01",end:"2028-02-29"});
});

it("convertit en prix par kilo, sans confondre article et quantité",()=>{
  const row={shop:"Test",day:"2027-01-01",label:"Riz",unit:"g",ingredient:"Riz",cents:0.22,previous:0.20,previous_day:"2026-12-15"};
  expect(displayPrice(row)).toEqual({current:220,previous:200,unit:"kg",change:10});
  expect(displayPrice({...row,unit:"article"}).change).toBeNull();
});

it("arrondit les courses au paquet et marque les prix manquants",()=>{
  const result=forecast([{id:1,name:"Riz",to_buy:550,unit:"g",pack_size:500},{id:2,name:"Poire",to_buy:1,unit:"pièce"}],{"1:g":0.2});
  expect(result).toMatchObject({cents:200,missing:1,lines:[{quantity:1000,cents:200},{cents:null}]});
});

it("compare le panier complet et préserve le deuxième plat",()=>{
  const slots:Slot[]=["05","06"].map(day=>({date:"2099-01-"+day,meal_type:"diner"}));
  const recipes=["A","B","C"].map((name,id)=>({name,id:id+1,foods:[name],favorite:id===0,needs:[{key:name,quantity:1}]}));
  const data:WeekData={recipes,lots:[],booked:[],budget:{prices:{A:600,B:300,C:100},bookedCost:0,cap:null,incomplete:false}};
  const picks=generateWeek(data,slots,1);
  const choice=cheaperMeal(data,picks,slotKey(slots[0]),1);
  expect(choice?.saving).toBe(500);
  expect(choice?.next.map(p=>p.recipe.name)).toEqual(["C","B"]);
  expect(picks[0].recipe.name).toBe("A");
  expect(cheaperMeal(data,[{...picks[0],incomplete:true}],slotKey(slots[0]),1)).toBeUndefined();
  const shared={...data,recipes:recipes.map((r,i)=>i===2?r:{...r,needs:[{key:"A",quantity:1,pack:2}]})};
  expect(cheaperMeal(shared,generateWeek(shared,slots,1),slotKey(slots[0]),1)).toBeUndefined();
});
