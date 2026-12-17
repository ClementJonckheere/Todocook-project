/**
 * Plats cuisinés en avance : conservation, date limite, portions restantes et textes.
 * Pur et sans dépendance : copié tel quel dans l'application mobile (mobile/src/lib/meal-prep.ts).
 */

export type PrepStorage = "frais" | "congelateur";

/** Conservation d'un plat cuisiné : 3 jours au réfrigérateur, 3 mois au congélateur (repères courants). */
export const FRIDGE_DAYS = 3;
export const FREEZER_DAYS = 90;
/** Portions plus petites que ceci : considérées comme finies (arrondis) */
export const EPSILON = 0.01;

/** Plat préparé tel que renvoyé par GET /api/meal-preps */
export interface MealPrep {
  id: number;
  recipe_id: number;
  recipe_name: string;
  cooked_on: string;
  storage: PrepStorage;
  use_by: string;
  portions: number;
  /** Portions pas encore mangées ni jetées */
  remaining: number;
  /** Portions déjà prévues dans des repas à venir (pas encore mangés) */
  reserved: number;
  /** Portions libres : restantes et pas encore prévues */
  available: number;
  /** Valeurs d'une portion */
  calories: number;
  protein: number;
  /** Repas à venir servis depuis ce plat */
  plans: { id: number; date: string; meal_type: string; planned_portions: number }[];
}

const DAY_MS = 86_400_000;
const toTime = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
export const addDays = (date: string, days: number) => new Date(toTime(date) + days * DAY_MS).toISOString().slice(0, 10);
export const daysUntil = (from: string, to: string) => Math.round((toTime(to) - toTime(from)) / DAY_MS);

/** Date limite d'un plat mis en conservation le jour `from` */
export const limitFor = (storage: PrepStorage, from: string) => addDays(from, storage === "congelateur" ? FREEZER_DAYS : FRIDGE_DAYS);

const round = (value: number) => Math.round(value * 100) / 100;

/** Repas qui réserve encore ses portions : pas mangé, et pas déjà passé (`today` connu) */
export const isReserving = (plan: { consumed_portions: number; date?: string }, today?: string) =>
  Number(plan.consumed_portions) === 0 && (!today || !plan.date || plan.date >= today);

/**
 * Portions restantes, prévues et libres d'un plat (prévu = repas rattachés pas encore mangés, à partir
 * de `today` : un repas passé sans être mangé ne bloque plus ses portions).
 */
export function prepPortions(
  portions: number, discarded: number, plans: { planned_portions: number; consumed_portions: number; date?: string }[], today?: string
) {
  const eaten = plans.reduce((sum, plan) => sum + Number(plan.consumed_portions), 0);
  const remaining = Math.max(0, round(portions - discarded - eaten));
  const reserved = round(plans.filter((plan) => isReserving(plan, today)).reduce((sum, plan) => sum + Number(plan.planned_portions), 0));
  return { remaining, reserved, available: Math.max(0, round(remaining - reserved)) };
}

export type PrepState = "expired" | "today" | "soon" | "ok";

/** État de conservation : dépassé, à finir aujourd'hui, demain ou après-demain (soon), ou ok. */
export function prepState(prep: Pick<MealPrep, "use_by">, today: string): PrepState {
  const left = daysUntil(today, prep.use_by);
  return left < 0 ? "expired" : left === 0 ? "today" : left <= 2 ? "soon" : "ok";
}

const WEEKDAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];
const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const dayLabel = (date: string, today: string) => {
  const left = daysUntil(today, date);
  if (left === 1) return "demain";
  if (left > 1 && left < 7) return WEEKDAYS[new Date(toTime(date)).getUTCDay()];
  return `le ${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
};

/** « À finir aujourd’hui », « À finir d’ici jeudi », « Date dépassée », « Au congélateur jusqu’au 12 mars » */
export function limitLabel(prep: Pick<MealPrep, "use_by" | "storage">, today: string): string {
  const state = prepState(prep, today);
  if (state === "expired") return "Date dépassée";
  if (state === "today") return "À finir aujourd’hui";
  if (prep.storage === "congelateur") return `Au congélateur jusqu’au ${Number(prep.use_by.slice(8, 10))} ${MONTHS[Number(prep.use_by.slice(5, 7)) - 1]}`;
  const when = dayLabel(prep.use_by, today);
  return when === "demain" ? "À finir demain" : `À finir d’ici ${when}`;
}

/** « 1 portion », « 2,5 portions » */
export const portionsText = (value: number) => `${value.toLocaleString("fr-FR")} portion${value > 1 ? "s" : ""}`;

/** Résumé des portions : « 3 portions restantes, dont 2 prévues » */
export function prepSummary(prep: Pick<MealPrep, "remaining" | "reserved">): string {
  const base = `${portionsText(prep.remaining)} restante${prep.remaining > 1 ? "s" : ""}`;
  if (prep.reserved <= 0) return base;
  return prep.reserved >= prep.remaining ? `${base}, toutes prévues` : `${base}, dont ${prep.reserved.toLocaleString("fr-FR")} prévue${prep.reserved > 1 ? "s" : ""}`;
}

/** Repas selon l'heure (même découpage que le journal) */
export const mealAtHour = (hour: number) => (hour < 10 ? "petit-dejeuner" : hour < 15 ? "dejeuner" : hour < 18 ? "collation" : "diner");
