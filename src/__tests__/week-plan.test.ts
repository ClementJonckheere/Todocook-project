import { generateWeek, type Slot, type WeekData } from "@/lib/week-plan";

const slots: Slot[] = ["01","02","03"].map(d => ({ date: "2099-01-" + d, meal_type: "diner" }));
const data: WeekData = {
  recipes: ["Tomate", "Riz", "Riz sauté", "Poulet", "Saumon"].map((name, id) => ({
    name, id, favorite: !id, foods: [name], needs: [{ key: name.split(" ")[0], quantity: 50 }],
  })),
  booked: [], lots: [{ key: "Riz", quantity: 100, expiry: "2099-01-03", kind: "dlc" },
    { key: "Saumon", quantity: 1000, expiry: "2098-12-31", kind: "dlc" }],
};

it("réserve un lot une seule fois, selon les portions, la saison et la date limite", () => {
  const menu = generateWeek(data, slots, 2);
  expect(menu[0]).toMatchObject({ recipe: { name: "Riz" }, urgent: true, covered: 1 });
  expect(menu.map(p => p.covered)).toEqual([1,0,0]);
  expect(menu.some(p => p.recipe.name === "Tomate")).toBe(false);
  expect(generateWeek(data, slots, 4)[0].covered).toBe(0);
  expect(generateWeek(data, slots, 2)).toEqual(menu);
});

it("garde les réservations et les verrous, relance les autres même sans stock", () => {
  const input = { ...data, booked: [{ ...slots[0], name: "Poulet" }], lots: [] };
  const old = generateWeek(input, slots, 2);
  expect(old).toHaveLength(2);
  expect(old.some(p => p.recipe.name === "Poulet")).toBe(false);
  const next = generateWeek(input, slots, 2, [old[1]], old);
  expect(next[1]).toEqual(old[1]);
  expect(next[0].recipe).not.toEqual(old[0].recipe);
});

it("privilégie la DLC du jour devant une échéance plus lointaine à couverture égale",()=>{
  const menu=generateWeek({...data,lots:[...data.lots,
    {key:"Poulet",expiry:slots[0].date,kind:"dlc",quantity:100}]},slots,2);
  expect(menu[0].recipe.name).toBe("Poulet");
  expect(menu[1].recipe.name).toBe("Riz");
});
