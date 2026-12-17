/**
 * Textes de « Que puis-je manger maintenant ? » (web et mobile : copie dans mobile/src/lib).
 * Réponse de GET /api/eat-now.
 */
import type { MealType } from "./food-journal";

export interface EatNowSuggestion {
  ingredient_id: number;
  name: string;
  brand: string | null;
  unit: "g" | "ml";
  package_unit: string | null;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  /** Portion proposée */
  amount: number;
  kcal: number;
  protein_g: number;
  usual: number;
  available: number;
  expires_at: string | null;
  expiring: boolean;
  reduced: "target" | "stock" | null;
}

export interface EatNowRecipe {
  id: number;
  name: string;
  portions: number;
  kcal: number;
  protein: number;
  minutes: number | null;
}

export interface EatNowResponse {
  moment: MealType;
  target: { calories: number; protein: number; protein_short: boolean; upcoming: MealType[] } | null;
  day: { calories: number; protein: number; goal_calories: number; goal_protein: number; remaining_calories: number; remaining_protein: number } | null;
  foods: EatNowSuggestion[];
  recipes: EatNowRecipe[];
}

const n = (value: number) => Math.round(value).toLocaleString("fr-FR");

const MOMENT: Record<MealType, string> = {
  "petit-dejeuner": "ce petit-déjeuner",
  dejeuner: "ce déjeuner",
  diner: "ce dîner",
  collation: "une collation",
};
const LATER: Record<MealType, string> = {
  "petit-dejeuner": "le petit-déjeuner",
  dejeuner: "le déjeuner",
  diner: "le dîner",
  collation: "la collation",
};

const list = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} et ${items[items.length - 1]}` : items[0] ?? "");

/** Où en est la journée, et ce qui est visé maintenant. */
export function eatNowIntro(data: EatNowResponse): string {
  const { target, day } = data;
  if (!target || !day) {
    return "Vos portions habituelles, avec ce qui est au garde-manger. Renseignez vos objectifs dans le profil pour des portions adaptées à votre journée.";
  }
  if (day.remaining_calories <= 0) {
    return `Objectif du jour atteint : ${n(day.calories)} kcal notées sur ${n(day.goal_calories)}.`;
  }
  const kept = target.upcoming.length ? `, dont une part gardée pour ${list(target.upcoming.map((meal) => LATER[meal]))}` : "";
  if (target.calories <= 0) {
    return `Il reste ${n(day.remaining_calories)} kcal aujourd’hui, à garder pour ${list(target.upcoming.map((meal) => LATER[meal]))}.`;
  }
  const protein = target.protein_short && day.remaining_protein > 0 ? ` Les protéines sont en retard : il en manque ${n(day.remaining_protein)} g sur la journée.` : "";
  return `Il reste ${n(day.remaining_calories)} kcal aujourd’hui${kept}. Pour ${MOMENT[data.moment]}, visez environ ${n(target.calories)} kcal.${protein}`;
}

/** Aucune proposition : pourquoi (null quand l'introduction l'explique déjà). */
export function eatNowEmpty(data: EatNowResponse): string | null {
  if (data.foods.length > 0) return null;
  if (data.target && data.day && (data.day.remaining_calories <= 0 || data.target.calories <= 0)) return null;
  if (data.recipes.length > 0) return "Aucun aliment habituel prêt à manger dans le garde-manger.";
  return "Rien de prêt parmi vos habitudes : les aliments proposés sont ceux que vous avez déjà notés au journal et qui sont au garde-manger.";
}

/** Pourquoi cet aliment, ou cette portion. */
export function eatNowReason(food: Pick<EatNowSuggestion, "expiring" | "reduced">): string | null {
  if (food.expiring) return "À consommer bientôt";
  if (food.reduced === "target") return "Portion ajustée à votre journée";
  if (food.reduced === "stock") return "Tout ce qui reste";
  return null;
}
