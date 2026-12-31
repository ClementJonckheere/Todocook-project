import { packSize, purchase } from "@/lib/purchase";
import { generateWeek, type Slot, type WeekData } from "@/lib/week-plan";
import { putAwayCandidates } from "@/lib/put-away";

it("respecte les formats scannés, le vrac et les décimales", () => {
  const item = { name:"Pâtes", barcode:null, package_quantity:null, package_unit:null };
  expect(packSize(item,"g")).toBe(500);
  expect(packSize({...item,barcode:"123",package_quantity:250,package_unit:"g"},"g")).toBe(250);
  expect(packSize({...item,barcode:"123",package_quantity:250,package_unit:"ml"},"g")).toBeUndefined();
  expect(purchase(450,500)).toEqual({count:1,quantity:500,surplus:50});
  expect(purchase(500.01,500)).toEqual({count:2,quantity:1000,surplus:499.99});
  expect(purchase(0.1+0.2,0.1)?.count).toBe(3);
  expect(purchase(25,0)).toBeNull();
  expect(putAwayCandidates([{...item,id:1,unit:"g",to_buy:450}], [{ingredient_id:1,unit:"g",quantity:500}],[])[0].quantity).toBe(500);
});

const days: Slot[] = ["01","02","03"].map(d => ({date:"2099-01-"+d,meal_type:"diner"}));
const input: WeekData = { booked:[], lots:[], recipes:["A","B","C"].map((name,id) => ({
  id, name, foods:["Pâtes"], favorite:false, needs:[{key:id===1?"autre":"pates",quantity:id===0?300:150,pack:500}],
})) };
it("utilise le surplus prévisionnel sans le compter dans le stock", () => {
  const menu = generateWeek(input,days,1);
  expect(menu.map(m=>m.recipe.name)).toEqual(["A","C","B"]);
  expect(menu[1]).toMatchObject({covered:0,shared:1});
  expect(generateWeek({...input,carry:[["autre",200]]},days,1)[0].recipe.name).toBe("B");
  expect(generateWeek(input,days,3)[1].shared).toBe(0);
});

it("répartit les restes libres par date, préserve les verrous et les quantités", () => {
  const data = {...input, preps:[{id:7,recipe_id:9,recipe_name:"Soupe",cooked_on:days[0].date,use_by:days[1].date,available:2}]};
  const picks = generateWeek(data,days,1);
  expect(picks.map(p=>p.prep?.id)).toEqual([7,7,undefined]);
  expect(generateWeek(data,days,2, [picks[1]]).map(p=>p.prep?.id)).toEqual([undefined,7,undefined]);
  expect(generateWeek(data,days,3).some(p=>p.prep)).toBe(false);
  expect(generateWeek(data,days,0.5)[2].prep).toBeUndefined();
  expect(data.preps[0].available).toBe(2);
});
