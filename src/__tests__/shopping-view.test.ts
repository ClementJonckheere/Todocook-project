import { shoppingView } from "@/lib/shopping-view";

const rice = { id: 1, unit: "g", to_buy: 250 };
const checks = [{ ingredient_id: 1, unit: "g", quantity: 250 }];
const extras = [{ checked: true }, { checked: false }];

it("masque les achats calculés et manuels sans les retirer de la liste complète", () => {
  const items = [rice];
  expect(shoppingView(items, extras, checks, true)).toEqual({ visibleItems: [], visibleExtras: [extras[1]], remaining: 1 });
  expect(shoppingView(items, extras, checks, false)).toEqual({ visibleItems: [rice], visibleExtras: extras, remaining: 1 });
});

it("réaffiche un besoin augmenté ou exprimé dans une autre unité", () => {
  const changed = [{ ...rice, to_buy: 350 }, { ...rice, unit: "kg", to_buy: 1 }];
  expect(shoppingView(changed, [], checks, true).visibleItems).toEqual(changed);
});

it("garde le compteur à zéro quand tout est coché", () => {
  expect(shoppingView([rice], [extras[0]], checks, true).remaining).toBe(0);
});
