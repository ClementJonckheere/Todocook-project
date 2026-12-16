import { adaptParams, dinnerTargetShort, dinnerTargetText } from "@/lib/dinner-target";

const nbsp = (text: string) => text.replace(/[  ]/g, " ");

describe("cible du dîner : textes", () => {
  it("repère « un tiers » quand le journal est vide ou l'adaptation désactivée", () => {
    expect(nbsp(dinnerTargetText({ goal: "maintien", calories: 700, protein: 20, mode: "third", can_adapt: false })))
      .toBe("Pour classer les dîners, TodoCook vise un tiers de vos cibles du jour : environ 700 kcal et 20 g de protéines.");
  });

  it("explique l'adaptation à la journée", () => {
    expect(nbsp(dinnerTargetText({ goal: "maintien", calories: 500, protein: 10, mode: "day", day: { calories: 900, protein: 30, remaining: 1200 }, reserved_lunch: 700, bounded: null })))
      .toBe("Adapté à votre journée : 900 kcal déjà notées, il reste 1 200 kcal, dont 700 gardées pour le déjeuner. Dîner visé : environ 500 kcal et 10 g de protéines.");
    expect(nbsp(dinnerTargetText({ goal: "maintien", calories: 350, protein: 10, mode: "day", day: { calories: 2300, protein: 70, remaining: -200 }, reserved_lunch: 0, bounded: "min" })))
      .toBe("Adapté à votre journée : 2 300 kcal déjà notées, l’objectif est dépassé de 200 kcal. Dîner visé : environ 350 kcal et 10 g de protéines (dîner léger : la journée est déjà bien remplie).");
    expect(nbsp(dinnerTargetShort({ goal: "maintien", calories: 1050, protein: 30, mode: "day" }))).toBe("Adapté à ma journée · dîner visé ≈ 1 050 kcal");
  });

  it("envoie l'heure locale avec l'adaptation", () => {
    expect(adaptParams(true, new Date(2026, 5, 10, 19, 30))).toEqual({ adapt: "day", hour: "19" });
    expect(adaptParams(false, new Date())).toEqual({});
  });
});
