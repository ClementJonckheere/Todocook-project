import * as web from "@/lib/eat-now-text";
import * as mobile from "../../mobile/src/lib/eat-now-text";
import type { EatNowResponse } from "@/lib/eat-now-text";
import type { MealType } from "@/lib/food-journal";
import { eatNowFoods, eatNowPortion, eatNowTarget, mealForHour, stockInJournalUnit, type EatNowCandidate } from "@/lib/eat-now";

const goals = { calories: 2100, protein: 105 };
const food = (over: Partial<EatNowCandidate> = {}): EatNowCandidate => ({
  ingredient_id: 1, name: "Yaourt", brand: null, unit: "g", calories: 60, protein: 4, carbs: 5, fat: 3, package_unit: null,
  usual: 125, times: 4, times_now: 2, available: 500, expires_at: null, ...over,
});

describe("Que puis-je manger maintenant : part visée", () => {
  it("donne le repas de l'heure", () => {
    expect([7, 12, 16, 20].map(mealForHour)).toEqual(["petit-dejeuner", "dejeuner", "collation", "diner"]);
  });

  it("partage le reste entre ce repas et ceux à venir", () => {
    // 8 h, rien de noté : petit-déjeuner, déjeuner et dîner à venir → un tiers chacun
    const morning = eatNowTarget(goals, { calories: 0, protein: 0, meals: [] }, 8);
    expect(morning).toMatchObject({ moment: "petit-dejeuner", calories: 700, protein: 35, upcoming: ["dejeuner", "diner"] });
    // 20 h, 1 500 kcal notées : tout le reste pour le dîner
    const evening = eatNowTarget(goals, { calories: 1500, protein: 60, meals: ["petit-dejeuner", "dejeuner"] }, 20);
    expect(evening).toMatchObject({ moment: "diner", calories: 600, protein: 45, upcoming: [] });
  });

  it("borne un repas : jamais plus que le reste, jamais une part démesurée", () => {
    const full = eatNowTarget(goals, { calories: 2000, protein: 100, meals: ["petit-dejeuner", "dejeuner"] }, 20);
    expect(full.calories).toBe(100);
    const empty = eatNowTarget(goals, { calories: 0, protein: 0, meals: [] }, 20);
    expect(empty.calories).toBe(1050); // 1,5 × un tiers
    const over = eatNowTarget(goals, { calories: 2300, protein: 120, meals: ["dejeuner"] }, 20);
    expect(over).toMatchObject({ calories: 0, protein: 0 });
  });

  it("repas de l'heure déjà noté : une collation, qui garde la place des repas à venir", () => {
    const snack = eatNowTarget(goals, { calories: 1100, protein: 50, meals: ["petit-dejeuner", "dejeuner"] }, 13);
    expect(snack).toMatchObject({ moment: "collation", upcoming: ["diner"] });
    expect(snack.calories).toBe(252); // 12 % de la journée (1 000 kcal restantes, 700 gardées pour le dîner)
    const tight = eatNowTarget(goals, { calories: 1300, protein: 50, meals: ["petit-dejeuner", "dejeuner"] }, 16);
    expect(tight.calories).toBe(100); // 800 restantes − 700 pour le dîner
    const evening = eatNowTarget(goals, { calories: 1300, protein: 50, meals: ["dejeuner", "diner"] }, 21);
    expect(evening).toMatchObject({ moment: "collation", upcoming: [], calories: 252 });
  });

  it("repère les protéines en retard sur les calories", () => {
    expect(eatNowTarget(goals, { calories: 1000, protein: 20, meals: ["dejeuner"] }, 16).protein_short).toBe(true);
    expect(eatNowTarget(goals, { calories: 1000, protein: 60, meals: ["dejeuner"] }, 16).protein_short).toBe(false);
  });
});

describe("Que puis-je manger maintenant : portions et choix", () => {
  it("propose la portion habituelle, réduite pour tenir dans la part, jamais plus que le stock", () => {
    expect(eatNowPortion(food(), 300)).toEqual({ amount: 125, reduced: null });
    expect(eatNowPortion(food({ calories: 380, usual: 60 }), 180)).toEqual({ amount: 45, reduced: "target" });
    expect(eatNowPortion(food({ available: 80 }), 300)).toEqual({ amount: 80, reduced: "stock" });
    expect(eatNowPortion(food({ available: 7 }), 300)).toBeNull();
  });

  it("n'en propose pas un aliment trop riche pour ce moment (moins de la moitié de la portion habituelle)", () => {
    expect(eatNowPortion(food({ calories: 500, usual: 100 }), 200)).toBeNull();
    expect(eatNowPortion(food({ calories: 500, usual: 100 }), null)).toEqual({ amount: 100, reduced: null });
  });

  it("met d'abord ce qui est à consommer bientôt, puis les protéines si elles manquent, puis les habitudes", () => {
    const target = { ...eatNowTarget(goals, { calories: 1000, protein: 20, meals: ["dejeuner"] }, 16) };
    const foods = eatNowFoods([
      food({ ingredient_id: 1, name: "Compote", calories: 70, protein: 0.3, times_now: 5 }),
      food({ ingredient_id: 2, name: "Skyr", calories: 60, protein: 10, times_now: 1 }),
      food({ ingredient_id: 3, name: "Banane", calories: 90, protein: 1, usual: 120, expires_at: "2026-12-17" }),
    ], target, "2026-12-19");
    expect(foods.map((f) => f.name)).toEqual(["Banane", "Skyr", "Compote"]);
    expect(foods[0]).toMatchObject({ expiring: true, amount: 120, kcal: 108 });
  });
});

describe("Que puis-je manger maintenant : stock dans l'unité du journal", () => {
  it("convertit kg, l et les œufs, refuse le reste", () => {
    expect(stockInJournalUnit({ name: "Riz", unit: "g" }, 1.5, "kg", "g")).toBe(1500);
    expect(stockInJournalUnit({ name: "Jus", unit: "ml" }, 1, "l", "ml")).toBe(1000);
    expect(stockInJournalUnit({ name: "Oeuf", unit: "pièce" }, 6, "pièce", "g")).toBe(300);
    expect(stockInJournalUnit({ name: "Avocat", unit: "pièce" }, 2, "pièce", "g")).toBeNull();
    expect(stockInJournalUnit({ name: "Lait", unit: "ml" }, 500, "g", "ml")).toBeNull();
  });
});

describe("Que puis-je manger maintenant : textes (web et copie mobile)", () => {
  const base: EatNowResponse = {
    moment: "collation",
    target: { calories: 252, protein: 13, protein_short: true, upcoming: ["diner"] },
    day: { calories: 1100, protein: 20, goal_calories: 2100, goal_protein: 105, remaining_calories: 1000, remaining_protein: 85 },
    foods: [], recipes: [],
  };
  // Séparateur de milliers français : espace fine insécable
  const plain = (value: string | null) => value?.replace(/[\u202f\u00a0]/g, " ") ?? null;
  it("explique la part visée, la place gardée et le retard en protéines", () => {
    for (const text of [web, mobile]) {
      expect(plain(text.eatNowIntro(base))).toBe("Il reste 1 000 kcal aujourd’hui, dont une part gardée pour le dîner. Pour une collation, visez environ 252 kcal. Les protéines sont en retard : il en manque 85 g sur la journée.");
      expect(plain(text.eatNowIntro({ ...base, target: { ...base.target!, calories: 0 } }))).toBe("Il reste 1 000 kcal aujourd’hui, à garder pour le dîner.");
      expect(plain(text.eatNowIntro({ ...base, day: { ...base.day!, calories: 2200, remaining_calories: -100 } }))).toBe("Objectif du jour atteint : 2 200 kcal notées sur 2 100.");
      expect(text.eatNowIntro({ ...base, target: null, day: null })).toMatch(/^Vos portions habituelles/);
      expect(text.eatNowEmpty(base)).toMatch(/^Rien de prêt parmi vos habitudes/);
      expect(text.eatNowEmpty({ ...base, target: { ...base.target!, calories: 0 } })).toBeNull();
      expect(text.eatNowReason({ expiring: true, reduced: "target" })).toBe("À consommer bientôt");
      expect(text.eatNowReason({ expiring: false, reduced: "stock" })).toBe("Tout ce qui reste");
    }
  });
});

describe("Que puis-je manger maintenant : collation déjà commencée, habitudes du moment", () => {
  it("retire de la part d'une collation ce qui y est déjà noté", () => {
    const day = { calories: 1100, protein: 50, meals: ["petit-dejeuner", "dejeuner", "collation"] as MealType[], snack: { calories: 150, protein: 8 } };
    expect(eatNowTarget(goals, day, 16)).toMatchObject({ moment: "collation", calories: 102 });
    expect(eatNowTarget(goals, { ...day, snack: { calories: 400, protein: 20 } }, 16).calories).toBe(0);
  });

  it("propose d'abord ce que l'on mange à ce moment, complété par les autres habitudes s'il y en a peu", () => {
    const few = eatNowFoods([
      food({ ingredient_id: 1, name: "Riz", times_now: 0, times: 9 }),
      food({ ingredient_id: 2, name: "Pomme", times_now: 2 }),
    ], null, "2026-12-19");
    expect(few.map((f) => f.name)).toEqual(["Pomme", "Riz"]);
    const many = eatNowFoods([
      food({ ingredient_id: 1, name: "Riz", times_now: 0, times: 9, expires_at: "2026-12-18" }),
      food({ ingredient_id: 2, name: "Pomme", times_now: 2 }),
      food({ ingredient_id: 3, name: "Yaourt", times_now: 1 }),
      food({ ingredient_id: 4, name: "Noix", calories: 650, usual: 20, times_now: 3 }),
    ], null, "2026-12-19");
    expect(many.map((f) => f.name)).toEqual(["Noix", "Pomme", "Yaourt"]);
  });
});
