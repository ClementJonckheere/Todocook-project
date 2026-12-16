import { calculateNutrition, goalIssue, isNutritionGoal, type NutritionInput } from "../lib/nutrition";
import { adaptedDinnerTarget, canAdaptToDay, dinnerSuggestion, dinnerSuggestionFor } from "../lib/dinner-suggestion";

const profile: NutritionInput = { age: 30, weight: 75, height: 180, gender: "homme", activityLevel: "modere", sportType: "musculation" };

test("maintenance keeps existing estimates, and goals adjust the energy and macro targets", () => {
  const maintenance = calculateNutrition(profile);
  expect(calculateNutrition({ ...profile, goal: "maintien" })).toEqual(maintenance);
  const gain = calculateNutrition({ ...profile, goal: "prise_masse" });
  const loss = calculateNutrition({ ...profile, goal: "perte_poids" });
  expect(gain.dailyCalories).toBeGreaterThan(maintenance.dailyCalories);
  expect(loss.dailyCalories).toBeLessThan(maintenance.dailyCalories);
  expect(gain.dailyCarbs).toBeGreaterThan(loss.dailyCarbs);
});

test("automatic weight change requires an eligible adult profile", () => {
  expect(goalIssue("prise_masse", 17, 75, 180)).toBeTruthy();
  expect(goalIssue("perte_poids", 30, 50, 180)).toBeTruthy();
  expect(goalIssue("perte_poids", 30, 75, 180)).toBeNull();
  expect(isNutritionGoal("constructor")).toBe(false);
});

test("dinner targets change suggested portions and ranking", () => {
  expect(dinnerSuggestion(500, 25, 2250, 110).portions).toBe(1.5);
  expect(dinnerSuggestion(500, 25, 3000, 110).portions).toBe(2);
  expect(dinnerSuggestion(1000, 30, 1600, 100).portions).toBe(0.75);
  expect(dinnerSuggestion(500, 30, 1500, 90).distance).toBeLessThan(dinnerSuggestion(500, 5, 1500, 90).distance);
  expect(dinnerSuggestion(0, 0, 2000, 80).distance).toBe(Infinity);
});

describe("Adapter à ma journée", () => {

  it("ne propose l'adaptation que si la journée contient déjà un repas", () => {
    expect(canAdaptToDay({ calories: 0, protein: 0, meals: [] })).toBe(false);
    expect(canAdaptToDay({ calories: 240, protein: 8, meals: ["petit-dejeuner"] })).toBe(true);
    expect(canAdaptToDay({ calories: 300, protein: 8, meals: ["diner"] })).toBe(false);
  });

  it("vise ce qui reste, en réservant le déjeuner pas encore noté le matin", () => {
    // Objectif 2 000 kcal / 51 g : repère « un tiers » 667 kcal / 17 g
    const morning = adaptedDinnerTarget(2000, 51, { calories: 240, protein: 8, meals: ["petit-dejeuner"] }, 9);
    expect(Math.round(morning.calories)).toBe(1000); // 2 000 − 240 − 667 = 1 093, plafonné à 1,5 × 667
    expect(morning.reserved_lunch).toBe(667);
    expect(morning.bounded).toBe("max");
    const evening = adaptedDinnerTarget(2000, 51, { calories: 1500, protein: 40, meals: ["petit-dejeuner", "dejeuner"] }, 19);
    expect(Math.round(evening.calories)).toBe(500);
    expect(evening.reserved_lunch).toBe(0);
    expect(evening.bounded).toBeNull();
    expect(Math.round(evening.protein)).toBe(11);
  });

  it("garde un dîner raisonnable quand l'objectif est déjà atteint", () => {
    const full = adaptedDinnerTarget(2000, 51, { calories: 2300, protein: 60, meals: ["petit-dejeuner", "dejeuner"] }, 19);
    expect(Math.round(full.calories)).toBe(333);
    expect(full.bounded).toBe("min");
    expect(full.remaining.calories).toBe(-300);
  });

  it("une cible adaptée change les portions proposées", () => {
    expect(dinnerSuggestionFor(500, 20, { calories: 667, protein: 17 }).portions).toBe(1.25);
    expect(dinnerSuggestionFor(500, 20, { calories: 1000, protein: 25 }).portions).toBe(2);
    expect(dinnerSuggestionFor(500, 20, { calories: 400, protein: 12 }).portions).toBe(0.75);
  });
});
