import * as mobile from "../../mobile/src/lib/repeat-meal";
import { lastMealSummary, lastMealTitle, repeatDoneMessage, repeatButtonLabel, repeatItems, repeatSelection, repeatTitle, toRepeatLines, type LastMealItem } from "@/lib/repeat-meal";

const item = (name: string, grams: number, unit: "g" | "ml" = "g", calories = 100): LastMealItem =>
  ({ ingredient_id: name.length, name, brand: null, grams, unit, calories, protein: 0, carbs: 0, fat: 0 });

describe("reprendre mon dernier repas", () => {
  it("formule le titre selon le repas", () => {
    expect(repeatTitle("petit-dejeuner")).toBe("Reprendre mon dernier petit-déjeuner");
    expect(repeatTitle("collation")).toBe("Reprendre ma dernière collation");
  });

  it("résume le repas", () => {
    expect(lastMealSummary([item("Muesli", 60), item("Lait", 200, "ml")])).toBe("60 g Muesli · 200 ml Lait");
    expect(lastMealSummary([item("A", 1), item("B", 2), item("C", 3), item("D", 4), item("E", 5)])).toBe("1 g A · 2 g B · 3 g C · + 2 autres");
  });

  it("calcule la sélection : quantités modifiées, aliment décoché", () => {
    const lines = toRepeatLines([item("Muesli", 60, "g", 380), item("Lait", 200, "ml", 50)]);
    lines[0].amountText = "75";
    expect(repeatSelection(lines)).toMatchObject({ ready: true, kcal: 385 });
    lines[1].included = false;
    expect(repeatSelection(lines).kcal).toBe(285);
    expect(repeatButtonLabel(repeatSelection(lines).chosen, "petit-dejeuner")).toBe("Ajouter Muesli au petit-déjeuner");
    lines[0].amountText = "0";
    expect(repeatSelection(lines).ready).toBe(false);
    lines[0].included = false;
    expect(repeatButtonLabel(repeatSelection(lines).chosen, "collation")).toBe("Choisissez au moins un aliment");
  });

  it("garde la même clé tant que la quantité ne change pas", () => {
    let n = 0;
    const keys = new Map<string, string>();
    const lines = toRepeatLines([item("Muesli", 60), item("Lait", 200, "ml")]);
    const first = repeatItems(lines, keys, () => `k${++n}`);
    expect(repeatButtonLabel(lines, "dejeuner")).toBe("Ajouter les 2 aliments au déjeuner");
    expect(repeatItems(lines, keys, () => `k${++n}`)).toEqual(first);
    lines[0].amountText = "75";
    const changed = repeatItems(lines, keys, () => `k${++n}`);
    expect(changed[0]).toMatchObject({ grams: 75, entry_key: "k3" });
    expect(changed[1].entry_key).toBe(first[1].entry_key);
  });
});

describe("même aliment deux fois dans le repas", () => {
  it("donne une clé par ligne (deux tranches de pain de 30 g = deux saisies)", () => {
    let n = 0;
    const keys = new Map<string, string>();
    const lines = toRepeatLines([item("Pain", 30), item("Pain", 30), item("Beurre", 10)]);
    const sent = repeatItems(lines, keys, () => `k${++n}`);
    expect(new Set(sent.map((line) => line.entry_key)).size).toBe(3);
    // Renvoi après une coupure : mêmes clés
    expect(repeatItems(lines, keys, () => `k${++n}`)).toEqual(sent);
    // Même règle dans l'app mobile
    let m = 0;
    const mobileSent = mobile.repeatItems(mobile.toRepeatLines([item("Pain", 30), item("Pain", 30)]), new Map(), () => `m${++m}`);
    expect(new Set(mobileSent.map((line) => line.entry_key)).size).toBe(2);
  });
});

describe("messages de la fiche", () => {
  it("titre et confirmation", () => {
    expect(lastMealTitle("petit-dejeuner")).toBe("Dernier petit-déjeuner");
    expect(lastMealTitle("collation")).toBe("Dernière collation");
    expect(repeatDoneMessage([{ name: "A" }, { name: "B" }], "petit-dejeuner", false)).toBe("2 aliments ajoutés au petit-déjeuner.");
    expect(repeatDoneMessage([{ name: "Muesli" }], "collation", false)).toBe("Muesli ajouté à la collation.");
    expect(repeatDoneMessage([{ name: "A" }], "diner", true)).toBe("Repas déjà ajouté au dîner : rien n’a été compté deux fois.");
  });
});
