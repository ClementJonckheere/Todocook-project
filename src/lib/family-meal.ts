/**
 * Repas du foyer : convives, portions et textes (sans dépendance, utilisable côté client).
 */

/** Repas du foyer tel que renvoyé par GET /api/family-meals */
export interface FamilyMeal {
  replace_token?: string;
  id: number;
  recipe_id: number;
  recipe_name: string;
  date: string;
  meal_type: string;
  /** Valeurs d'une portion (celles figées au service une fois servi) */
  calories: number;
  protein: number;
  guests: number;
  /** Plat créé au service : les ingrédients ont été retirés une fois */
  prep_id: number | null;
  source_prep_id?: number | null;
  planner: string | null;
  members: { id: number; name: string; portions: number }[];
  profiles: { id: number; name: string; portions: number }[];
  /** Ligne du planning de l'utilisateur, s'il mange à ce repas */
  mine: { meal_plan_id: number; portions: number; consumed: number } | null;
}

export interface Diners {
  members: { id: number; portions: number }[];
  profiles: { id: number; portions: number }[];
  guests: number;
}

const round = (value: number) => Math.round(value * 100) / 100;

/** Portions de tout le repas : membres, profils sans compte et invités */
export const totalPortions = (diners: Diners) =>
  round(diners.members.reduce((sum, d) => sum + Number(d.portions), 0)
    + diners.profiles.reduce((sum, d) => sum + Number(d.portions), 0)
    + Number(diners.guests));

/** « ½ », « 1 », « 1,5 » */
export const shareText = (value: number) => (value === 0.5 ? "½" : value.toLocaleString("fr-FR"));

/** « Clément, Julie, Léo (½) + 2 invités » */
export function dinersText(meal: Pick<FamilyMeal, "members" | "profiles" | "guests">): string {
  const names = [...meal.members, ...meal.profiles].map((d) => (Number(d.portions) === 1 ? d.name : `${d.name} (${shareText(Number(d.portions))})`));
  const guests = Number(meal.guests);
  const extra = guests > 0 ? `${guests.toLocaleString("fr-FR")} invité${guests > 1 ? "s" : ""}` : "";
  if (!names.length) return extra;
  return extra ? `${names.join(", ")} + ${extra}` : names.join(", ");
}

/** Pas de ½ portion : 0,5 → 1 → 1,5 … */
export const stepShare = (value: number, delta: number, min = 0.5, max = 10) =>
  Math.min(max, Math.max(min, round(value + delta * 0.5)));
