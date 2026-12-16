// Copie de src/lib/repeat-meal.ts
import type { MealType } from "./food-journal";

/** Un aliment du dernier repas, tel que renvoyé par GET /api/food-journal/repeat. */
export interface LastMealItem {
  ingredient_id: number;
  name: string;
  brand: string | null;
  grams: number;
  unit: "g" | "ml";
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  package_unit?: string | null;
}

export interface LastMeal {
  date: string;
  meal_type: MealType;
  items: LastMealItem[];
}

/** Ligne de la fiche « Reprendre » : quantité modifiable, aliment décochable. */
export interface RepeatLine extends LastMealItem {
  /** Position dans le repas repris : identifie la ligne même si l'aliment y figure deux fois */
  line: number;
  amountText: string;
  included: boolean;
}

const LAST: Record<MealType, string> = {
  "petit-dejeuner": "mon dernier petit-déjeuner",
  dejeuner: "mon dernier déjeuner",
  diner: "mon dernier dîner",
  collation: "ma dernière collation",
};
const TO_MEAL: Record<MealType, string> = {
  "petit-dejeuner": "au petit-déjeuner",
  dejeuner: "au déjeuner",
  diner: "au dîner",
  collation: "à la collation",
};

/** Titre de la fiche : « Dernier petit-déjeuner », « Dernière collation ». */
export function lastMealTitle(meal: MealType): string {
  const words = LAST[meal].replace(/^(mon|ma) /, "");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Message après l'ajout ; `replayed` : le repas avait déjà été enregistré (réponse perdue). */
export function repeatDoneMessage(chosen: Pick<RepeatLine, "name">[], meal: MealType, replayed: boolean): string {
  if (replayed) return `Repas déjà ajouté ${TO_MEAL[meal]} : rien n’a été compté deux fois.`;
  const what = chosen.length === 1 ? `${chosen[0].name} ajouté` : `${chosen.length} aliments ajoutés`;
  return `${what} ${TO_MEAL[meal]}.`;
}

/** « Reprendre mon dernier petit-déjeuner », « Reprendre ma dernière collation »… */
export function repeatTitle(meal: MealType): string {
  return `Reprendre ${LAST[meal]}`;
}

const amount = (value: number) => value.toLocaleString("fr-FR", { maximumFractionDigits: 1 });

/** « 60 g Muesli · 200 ml Lait » (3 aliments au plus, puis « + 2 autres »). */
export function lastMealSummary(items: Pick<LastMealItem, "name" | "grams" | "unit">[]): string {
  const shown = items.slice(0, 3).map((item) => `${amount(item.grams)} ${item.unit} ${item.name}`);
  const rest = items.length - shown.length;
  return rest > 0 ? `${shown.join(" · ")} · + ${rest} autre${rest > 1 ? "s" : ""}` : shown.join(" · ");
}

export function toRepeatLines(items: LastMealItem[]): RepeatLine[] {
  return items.map((item, line) => ({ ...item, line, amountText: amount(item.grams).replace(/\s/g, ""), included: true }));
}

/** Quantité saisie valide (0 < q ≤ 10 000), sinon 0. */
export function lineAmount(line: Pick<RepeatLine, "amountText">): number {
  const value = Number(line.amountText.replace(",", "."));
  return Number.isFinite(value) && value > 0 && value <= 10000 ? value : 0;
}

/** Aliments cochés, et le repas est-il prêt à être ajouté (au moins un, quantités valides) ? */
export function repeatSelection(lines: RepeatLine[]) {
  const chosen = lines.filter((line) => line.included);
  const ready = chosen.length > 0 && chosen.every((line) => lineAmount(line) > 0);
  const kcal = Math.round(chosen.reduce((sum, line) => sum + (line.calories * lineAmount(line)) / 100, 0));
  return { chosen, ready, kcal };
}

/** « Ajouter les 2 aliments au petit-déjeuner », « Ajouter Muesli à la collation ». */
export function repeatButtonLabel(chosen: Pick<RepeatLine, "name">[], meal: MealType): string {
  if (chosen.length === 0) return "Choisissez au moins un aliment";
  const what = chosen.length === 1 ? chosen[0].name : `les ${chosen.length} aliments`;
  return `Ajouter ${what} ${TO_MEAL[meal]}`;
}

/**
 * Clé d'idempotence d'un aliment : la même tant que sa quantité ne change pas, pour qu'un renvoi
 * après une coupure ne l'ajoute pas deux fois.
 */
export function repeatItems(chosen: RepeatLine[], keys: Map<string, string>, newKey: () => string) {
  return chosen.map((line) => {
    const grams = lineAmount(line);
    // Par ligne du repas : le même aliment noté deux fois (2 × 30 g de pain) donne deux saisies distinctes
    const id = `${line.line}:${line.ingredient_id}:${grams}:${line.unit}`;
    if (!keys.has(id)) keys.set(id, newKey());
    return { ingredient_id: line.ingredient_id, grams, unit: line.unit, entry_key: keys.get(id) as string };
  });
}
