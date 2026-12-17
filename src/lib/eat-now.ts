/**
 * « Que puis-je manger maintenant ? » : ce qui reste de la journée, la part visée pour le moment
 * (repas ou collation selon l'heure, en gardant de la place pour les repas à venir) et les aliments
 * du garde-manger que l'on mange d'habitude, à une portion qui tient dans cette part.
 * Calculs purs (sans accès à la base, utilisables côté navigateur) : la route /api/eat-now fournit les
 * données, l'accueil (web et mobile) les affiche.
 */
import type { MealType } from "./food-journal";
import { gramsPerUnit } from "./recipe-portions";

export const MAIN_MEALS = ["petit-dejeuner", "dejeuner", "diner"] as const satisfies readonly MealType[];

/** Repas selon l'heure locale (mêmes repères que le formulaire du journal). */
export function mealForHour(hour: number): MealType {
  if (hour < 10) return "petit-dejeuner";
  if (hour < 15) return "dejeuner";
  if (hour < 18) return "collation";
  return "diner";
}

/** Heure jusqu'à laquelle un repas principal est encore « à venir » (après, il est considéré comme sauté). */
const MEAL_END: Record<(typeof MAIN_MEALS)[number], number> = { "petit-dejeuner": 10, dejeuner: 15, diner: 24 };

export interface DayState {
  /** Déjà noté aujourd'hui (journal + repas prévus mangés) */
  calories: number;
  protein: number;
  /** Repas déjà renseignés aujourd'hui */
  meals: MealType[];
  /** Déjà noté en collation aujourd'hui : la part d'une collation diminue d'autant */
  snack?: { calories: number; protein: number };
}

export interface Goals {
  calories: number;
  protein: number;
}

export interface EatNowTarget {
  /** Repas proposé maintenant : le repas de l'heure, ou une collation s'il est déjà noté */
  moment: MealType;
  /** Part visée pour ce moment (0 : journée complète) */
  calories: number;
  protein: number;
  /** Reste de la journée (peut être négatif : objectif dépassé) */
  remaining: { calories: number; protein: number };
  /** Repas principaux encore à venir après celui-ci (on leur garde de la place) */
  upcoming: MealType[];
  /** Protéines en retard sur les calories (reste proportionnellement plus riche en protéines que l'objectif) */
  protein_short: boolean;
}

/** Part d'une collation dans la journée (plafond). */
export const SNACK_SHARE = 0.12;

/**
 * Part visée maintenant. Un repas principal reçoit sa part du reste, partagé avec les repas encore à venir
 * (bornée entre la moitié et 1,5 fois le repère « un tiers », jamais plus que le reste). Une collation
 * prend ce qui dépasse la place gardée pour les repas à venir, au plus 12 % de la journée.
 */
export function eatNowTarget(goals: Goals, day: DayState, hour: number): EatNowTarget {
  const hourMeal = mealForHour(hour);
  const noted = new Set(day.meals);
  const moment: MealType = hourMeal !== "collation" && noted.has(hourMeal) ? "collation" : hourMeal;
  const upcoming = MAIN_MEALS.filter((meal) => meal !== moment && !noted.has(meal) && MEAL_END[meal] > hour
    && MAIN_MEALS.indexOf(meal) > MAIN_MEALS.indexOf(hourMeal === "collation" ? "dejeuner" : hourMeal));
  const remaining = { calories: goals.calories - day.calories, protein: goals.protein - day.protein };
  const share = (key: "calories" | "protein") => {
    const left = Math.max(0, remaining[key]);
    const third = goals[key] / 3;
    if (moment === "collation") {
      return Math.max(0, Math.min(goals[key] * SNACK_SHARE - (day.snack?.[key] ?? 0), left - upcoming.length * third));
    }
    const part = left / (1 + upcoming.length);
    return Math.min(left, Math.min(third * 1.5, Math.max(third * 0.5, part)));
  };
  const protein_short = remaining.calories > 0 && remaining.protein > 0
    && remaining.protein / remaining.calories > (goals.protein / goals.calories) * 1.15;
  return { moment, calories: Math.round(share("calories")), protein: Math.round(share("protein")), remaining, upcoming, protein_short };
}

/** Aliment du garde-manger déjà mangé par l'utilisateur (données lues par la route). */
export interface EatNowCandidate {
  ingredient_id: number;
  name: string;
  brand: string | null;
  /** Unité du journal pour cet aliment : g, ou ml pour une boisson */
  unit: "g" | "ml";
  /** Valeurs pour 100 g (ou 100 ml) */
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  package_unit: string | null;
  /** Portion habituelle (médiane des saisies), dans l'unité du journal */
  usual: number;
  /** Nombre de saisies récentes */
  times: number;
  /** Saisies faites à ce moment de la journée */
  times_now: number;
  /** Stock utilisable au frais, dans l'unité du journal */
  available: number;
  /** Premier lot utilisable à date (null : sans date) */
  expires_at: string | null;
}

export interface EatNowFood extends Omit<EatNowCandidate, "times_now"> {
  /** Portion proposée, dans l'unité du journal */
  amount: number;
  kcal: number;
  protein_g: number;
  /** À consommer dans les prochains jours */
  expiring: boolean;
  /** Portion réduite pour tenir dans la part visée, ou limitée par le stock */
  reduced: "target" | "stock" | null;
}

const step = (value: number) => (value >= 100 ? 10 : 5);
const roundDown = (value: number) => Math.floor(value / step(value)) * step(value);
const roundNear = (value: number) => Math.round(value / 5) * 5;

/** Plus petite portion proposée : en dessous, l'aliment n'est pas suggéré. */
export const MIN_AMOUNT = 10;

/**
 * Portion proposée : l'habituelle, réduite pour tenir dans la part visée (jamais sous la moitié de
 * l'habituelle : un aliment trop riche pour ce moment n'est pas proposé), et jamais plus que le stock.
 */
export function eatNowPortion(candidate: Pick<EatNowCandidate, "usual" | "calories" | "available">, targetCalories: number | null): { amount: number; reduced: EatNowFood["reduced"] } | null {
  let amount = roundNear(candidate.usual);
  let reduced: EatNowFood["reduced"] = null;
  if (targetCalories !== null && candidate.calories > 0) {
    const fits = roundDown((targetCalories / candidate.calories) * 100);
    if (fits < amount) {
      if (fits < candidate.usual / 2) return null;
      amount = fits;
      reduced = "target";
    }
  }
  if (candidate.available < amount) {
    amount = roundDown(candidate.available);
    reduced = "stock";
  }
  return amount >= MIN_AMOUNT ? { amount, reduced } : null;
}

export const EAT_NOW_LIMIT = 6;

/** En dessous, la liste des habitudes de ce moment est complétée par les autres aliments déjà mangés. */
export const EAT_NOW_MIN = 3;

/**
 * Aliments proposés : d'abord ceux que l'on mange à ce moment de la journée (complétés par les autres
 * habitudes s'il y en a moins de 3) ; parmi eux, ceux à consommer bientôt, puis les plus riches en
 * protéines quand la journée en manque, puis les plus fréquents.
 */
export function eatNowFoods(candidates: EatNowCandidate[], target: EatNowTarget | null, soonLimit: string): EatNowFood[] {
  const proteinShort = target?.protein_short ?? false;
  const foods = candidates.flatMap(({ times_now, ...candidate }) => {
    const portion = eatNowPortion(candidate, target ? target.calories : null);
    if (!portion) return [];
    const kcal = Math.round((candidate.calories * portion.amount) / 100);
    const protein_g = Math.round((candidate.protein * portion.amount) / 10) / 10;
    const expiring = candidate.expires_at !== null && candidate.expires_at <= soonLimit;
    return [{ food: { ...candidate, ...portion, kcal, protein_g, expiring }, times_now }];
  });
  const usualNow = foods.filter((entry) => entry.times_now > 0).length;
  const group = (entry: { times_now: number }) => (usualNow >= EAT_NOW_MIN || entry.times_now > 0 ? 0 : 1);
  const kept = usualNow >= EAT_NOW_MIN ? foods.filter((entry) => entry.times_now > 0) : foods;
  kept.sort((a, b) =>
    group(a) - group(b)
    || Number(b.food.expiring) - Number(a.food.expiring)
    || (proteinShort ? b.food.protein / Math.max(1, b.food.calories) - a.food.protein / Math.max(1, a.food.calories) : 0)
    || b.times_now - a.times_now
    || b.food.times - a.food.times
    || a.food.name.localeCompare(b.food.name, "fr"));
  return kept.slice(0, EAT_NOW_LIMIT).map(({ food }) => food);
}

/** Unité du journal pour un aliment : ml pour un produit vendu en ml (boisson), sinon g. */
export const journalUnitOf = (packageUnit: string | null | undefined): "g" | "ml" => (packageUnit === "ml" ? "ml" : "g");

/** Stock du frais converti dans l'unité du journal (null : conversion impossible, par exemple « 3 pièces »). */
export function stockInJournalUnit(
  ingredient: { name: string; unit: string; barcode?: string | null },
  quantity: number, stockUnit: string, journalUnit: "g" | "ml",
): number | null {
  if (stockUnit === journalUnit) return quantity;
  if (stockUnit === "kg" && journalUnit === "g") return quantity * 1000;
  if (stockUnit === "l" && journalUnit === "ml") return quantity * 1000;
  if (journalUnit === "ml") return null;
  const grams = gramsPerUnit(ingredient, stockUnit);
  return grams ? quantity * grams : null;
}
