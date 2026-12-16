import type { MealType } from "./food-journal";

export interface DinnerTarget {
  calories: number;
  protein: number;
}

/** Compare dinner recipes against a target (by default one third of the user's daily targets).
 * Quarter portions are easier to serve. These bounds only apply to suggestions.
 */
export function dinnerSuggestionFor(calories: number, protein: number, target: DinnerTarget) {
  if (!(calories > 0 && target.calories > 0 && target.protein > 0)) {
    return { portions: 1, distance: Number.POSITIVE_INFINITY };
  }
  const portions = Math.max(0.75, Math.min(2, Math.round(4 * target.calories / calories) / 4));
  const energyGap = Math.abs(calories * portions / target.calories - 1);
  const proteinGap = Math.abs(protein * portions / target.protein - 1);
  return { portions, distance: energyGap + 0.35 * proteinGap + 0.1 * Math.abs(portions - 1) };
}

export function dinnerSuggestion(calories: number, protein: number, dailyCalories: number, dailyProtein: number) {
  if (!(dailyCalories > 0 && dailyProtein > 0)) return { portions: 1, distance: Number.POSITIVE_INFINITY };
  return dinnerSuggestionFor(calories, protein, { calories: dailyCalories / 3, protein: dailyProtein / 3 });
}

/** Ce que le journal du jour contient déjà (repas planifiés mangés + saisies). */
export interface DaySoFar {
  calories: number;
  protein: number;
  /** Repas déjà renseignés (au moins une saisie ou un repas mangé) */
  meals: MealType[];
}

/** Bornes de l'adaptation, en part du repère « un tiers » : jamais un dîner absurde. */
export const ADAPT_MIN = 0.5;
export const ADAPT_MAX = 1.5;

/**
 * « Adapter à ma journée » : le dîner vise ce qui reste de l'objectif du jour, moins le déjeuner
 * s'il n'est pas encore noté et que son heure n'est pas passée (avant 15 h). Borné entre la moitié
 * et 1,5 fois le repère « un tiers ».
 * `hour` : heure locale de l'utilisateur (0-23), null si inconnue (le déjeuner non noté est alors réservé).
 */
export function adaptedDinnerTarget(dailyCalories: number, dailyProtein: number, day: DaySoFar, hour: number | null) {
  const third = { calories: dailyCalories / 3, protein: dailyProtein / 3 };
  const lunchPending = !day.meals.includes("dejeuner") && (hour === null || hour < 15);
  const reserved = lunchPending ? third : { calories: 0, protein: 0 };
  const remaining = { calories: dailyCalories - day.calories, protein: dailyProtein - day.protein };
  const clamp = (value: number, base: number) => Math.min(base * ADAPT_MAX, Math.max(base * ADAPT_MIN, value));
  const rawCalories = remaining.calories - reserved.calories;
  const rawProtein = remaining.protein - reserved.protein;
  const calories = clamp(rawCalories, third.calories);
  const protein = clamp(rawProtein, third.protein);
  return {
    calories,
    protein,
    remaining,
    reserved_lunch: lunchPending ? Math.round(third.calories) : 0,
    /** La cible a été bornée : « au moins » (journée déjà bien remplie) ou « au plus » */
    bounded: calories !== rawCalories ? (rawCalories < calories ? "min" : "max") as "min" | "max" : null,
  };
}

/** Le journal contient-il déjà quelque chose aujourd'hui (hors dîner) ? Sinon, le repère « un tiers » reste. */
export function canAdaptToDay(day: DaySoFar): boolean {
  return day.calories > 0 && day.meals.some((meal) => meal !== "diner");
}
