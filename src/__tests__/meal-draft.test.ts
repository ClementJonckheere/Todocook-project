import { composeDish } from "@/lib/meal-draft";
import { parseMealRequest } from "@/lib/meal-request";
import { outOfSeason, weekIdeas } from "@/lib/season";

it("interprète un curry thaï pour quatre le vendredi soir", () => {
  const request = parseMealRequest("Je voudrais un poulet au curry thaïlandais avec du riz vendredi soir pour 4 personnes", "2026-12-31");
  expect(request).toMatchObject({ date: "2027-01-01", slot: "diner", people: 4 });
  const dish = composeDish(request.dish)!;
  expect(dish.name).toBe("Poulet au curry thaïlandais avec du riz");
  expect(dish.ingredients.find(i => i.name === "Riz blanc")!.quantity * 4).toBe(300);
  expect(composeDish(dish.name)).toEqual(dish);
  expect(composeDish("poulet au curry sans riz")).toBeNull();
  expect(composeDish("cassoulet")).toBeNull();
});

it("filtre le frais à la date du dîner, conserve les transformations et évite les doublons", () => {
  const names = ["Tomates cerises", "Poireau", "Tomate en conserve", "Sauce tomate", "Courgettes surgelées"];
  expect(outOfSeason(names, "2027-01-01")).toEqual(["Tomates cerises"]);
  expect(outOfSeason(names, "2027-07-01")).toEqual(["Poireau"]);
  const pool = ["Tomate", "Potiron", "Poireau"].map((name, id) => ({
    name, id, foods: [name, "Riz"], is_favorite: !id, can_share: true,
  }));
  expect(weekIdeas(pool, ["2027-05-31","2027-06-01","2027-06-02"])).toEqual([{ date: "2027-06-01", recipe: pool[0] }]);
});
