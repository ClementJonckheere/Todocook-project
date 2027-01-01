import { generateWeek, optimizeWeek, slotKey, type Dish, type Slot, type WeekData } from "@/lib/week-plan";
import { defaults, neutral } from "@/lib/week-preferences";

const slots:Slot[]=["2027-01-04","2027-01-05"].map(date=>({date,meal_type:"diner"}));
const locked=[slotKey(slots[0])];
function dish(id:number,name:string,key:string):Dish {
  return {id,name,foods:[key],favorite:false,minutes:20,needs:[{key,quantity:100,pack:500}]};
}
const rice=dish(1,"Riz sauté","Riz"), pasta=dish(2,"Gratin","Pâtes"), soup=dish(3,"Soupe de riz","Riz");
const data:WeekData={
  lots:[],booked:[],recipes:[rice,pasta,soup],
  budget:{prices:{Riz:1,"Pâtes":2},bookedCost:200,paid:400,cap:null,incomplete:false},
};
const initial=(input:WeekData)=>generateWeek({...input,recipes:[rice,pasta]},slots,1);

it("partage un paquet et compare les deux paniers complets sans modifier le menu initial",()=>{
  const picks=initial(data);
  const choice=optimizeWeek(data,picks,1,locked)!;
  expect(choice.next.map(p=>p.recipe.id)).toEqual([1,3]);
  expect(choice.next[1].shared).toBe(1);
  expect([choice.before.cost,choice.after.cost,choice.saving]).toEqual([1700,700,1000]);
  expect([choice.before.singles,choice.after.singles]).toEqual([2,0]);
  expect(picks.map(p=>p.recipe.id)).toEqual([1,2]);
  expect(optimizeWeek(data,picks,1,slots.map(slotKey))).toBeNull();
});

it("recalcule le deuxième paquet pour les convives du soir",()=>{
  const input={...data,attendance:{[slotKey(slots[1])]:{portions:5,solo:false,tastes:[]}}};
  expect(optimizeWeek(input,initial(input),1,locked)?.saving).toBe(500);
});

it("ne chiffre pas les paniers partiels et refuse une hausse du coût connu",()=>{
  const partial={...data,budget:{...data.budget!,prices:{Riz:1}}};
  expect(optimizeWeek(partial,initial(partial),1,locked)?.saving).toBeNull();
  const costly={...data,budget:{...data.budget!,prices:{Riz:5,"Pâtes":1}}};
  expect(optimizeWeek(costly,generateWeek({...costly,recipes:[rice,pasta]},slots,3),3,locked)).toBeNull();
});

it("conserve un produit urgent même quand son remplacement ferait économiser un paquet",()=>{
  const input:WeekData={...data,lots:[{key:"Pâtes",quantity:20,expiry:slots[1].date,kind:"dlc"}]};
  const picks=generateWeek(input,slots,1,initial(data));
  expect(picks[1].urgent).toBe(true);
  expect(optimizeWeek(input,picks,1,locked)).toBeNull();
});

it("écarte les doublons, plats récents, ingrédients hors saison et restrictions individuelles",()=>{
  const input:WeekData={...data,recent:[soup.name],preferences:{home:1,revision:0,people:{},rules:{...defaults,minutes:[0,25,0,0,0,0,0]}},
    attendance:{[slotKey(slots[1])]:{portions:1,solo:true,tastes:[{...neutral,diet:"vegetarian"}]}},
    recipes:[rice,pasta,soup,dish(4,"Riz au poulet","Riz"),{...dish(5,"Risotto","Riz"),minutes:45},
      {...dish(6,"Salade","Riz"),foods:["Tomates"]},dish(7,rice.name,"Riz")]};
  expect(optimizeWeek(input,initial(input),1,locked)).toBeNull();
});

it("réserve les restes et privilégie un lot à finir sans achat supplémentaire",()=>{
  const input:WeekData={...data,
    recipes:[rice,pasta,dish(4,"Purée","Carotte")],
    lots:[{key:"Carotte",quantity:100,expiry:slots[1].date,kind:"dlc"}],
    preps:[{id:10,recipe_id:6,recipe_name:"Soupe",available:1,cooked_on:slots[0].date,use_by:slots[0].date}]};
  const picks=generateWeek({...input,recipes:[pasta]},slots,1);
  const choice=optimizeWeek(input,picks,1,[])!;
  expect(choice.next[0].prep?.id).toBe(10);
  expect(choice.next[1].urgentKeys).toEqual(["Carotte"]);
  expect(choice.after.keys.size).toBe(0);
});

it("ne remplace pas un prix connu par un achat sans prix",()=>{
  const input:WeekData={...data,recipes:[rice,pasta,dish(4,"Potage","Carotte")]};
  expect(optimizeWeek(input,initial(input),1,locked)).toBeNull();
});
