// Copie de src/lib/dinner-target.ts
export type NutritionGoal = "maintien" | "prise_masse" | "perte_poids";

/** Cible du dîner renvoyée par GET /api/suggestions?personalize=dinner. */
export interface DinnerTargetInfo {
  goal: NutritionGoal;
  calories: number;
  protein: number;
  /** « third » : un tiers des cibles du jour ; « day » : adapté aux repas déjà notés */
  mode?: "third" | "day";
  /** Des repas sont notés aujourd'hui : « Adapter à ma journée » peut être proposé */
  can_adapt?: boolean;
  day?: { calories: number; protein: number; remaining: number };
  reserved_lunch?: number;
  bounded?: "min" | "max" | null;
}

const n = (value: number) => Math.round(value).toLocaleString("fr-FR");

/** Paramètres de requête pour « Adapter à ma journée » (heure locale : le déjeuner est-il encore à venir ?). */
export function adaptParams(on: boolean, now: Date): Record<string, string> {
  return on ? { adapt: "day", hour: String(now.getHours()) } : {};
}

/** Explication de la cible, sous les filtres de la page Suggestions. */
export function dinnerTargetText(target: DinnerTargetInfo): string {
  const aim = `environ ${n(target.calories)} kcal et ${n(target.protein)} g de protéines`;
  if (target.mode !== "day" || !target.day) {
    return `Pour classer les dîners, TodoCook vise un tiers de vos cibles du jour : ${aim}.`;
  }
  const { calories, remaining } = target.day;
  const left = remaining >= 0 ? `il reste ${n(remaining)} kcal` : `l’objectif est dépassé de ${n(-remaining)} kcal`;
  const lunch = target.reserved_lunch ? `, dont ${n(target.reserved_lunch)} gardées pour le déjeuner` : "";
  const bound = target.bounded === "max" ? " (plafonné pour rester raisonnable)"
    : target.bounded === "min" ? " (dîner léger : la journée est déjà bien remplie)" : "";
  return `Adapté à votre journée : ${n(calories)} kcal déjà notées, ${left}${lunch}. Dîner visé : ${aim}${bound}.`;
}

/** Version courte, pour la carte « Ce soir ». */
export function dinnerTargetShort(target: DinnerTargetInfo): string {
  return target.mode === "day" ? `Adapté à ma journée · dîner visé ≈ ${n(target.calories)} kcal` : `Repère : un tiers de la journée ≈ ${n(target.calories)} kcal`;
}
