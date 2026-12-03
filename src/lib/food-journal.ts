import { unitLabel } from "./units";
import { isMatch } from "date-fns";

export const MEAL_LABELS = {
  "petit-dejeuner": "Petit-déjeuner",
  dejeuner: "Déjeuner",
  diner: "Dîner",
  collation: "Collation",
} as const;

export type MealType = keyof typeof MEAL_LABELS;

export function journalDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && isMatch(value, "yyyy-MM-dd");
}

export function validFoodAmount(grams: unknown): grams is number {
  return typeof grams === "number" && Number.isFinite(grams) && grams > 0 && grams <= 10000;
}

export function validMeal(value: unknown): value is MealType {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(MEAL_LABELS, value);
}

export interface PantryMovement {
  deducted?: { name: string; amount: number; unit: string }[];
  not_converted?: string[];
  not_restored?: string[];
}

/** Message affiché après une saisie du journal prise dans le garde-manger. */
export function journalPantryMessage(pantry: PantryMovement | undefined): string {
  if (!pantry) return "";
  const parts = (pantry.deducted ?? []).map((d) => `${d.amount.toLocaleString("fr-FR")} ${unitLabel(d.unit, d.amount)} de ${d.name}`);
  const lines: string[] = [];
  if (parts.length) lines.push(`Retiré du garde-manger : ${parts.join(", ")}.`);
  if (pantry.not_converted?.length) lines.push(`Non retiré du garde-manger (stock dans une autre unité) : ${pantry.not_converted.join(", ")}.`);
  if (pantry.not_restored?.length) lines.push(`Non remis dans le garde-manger (stock passé dans une autre unité) : ${pantry.not_restored.join(", ")}.`);
  return lines.join(" ");
}

/**
 * Unité de saisie au journal : « ml » pour un produit vendu en ml (boisson, valeurs pour 100 ml),
 * « g » sinon. Le stock d'une bouteille de 1 000 ml baisse alors des ml bus.
 */
export function journalUnit(product: { package_unit?: string | null }): "g" | "ml" {
  return product.package_unit === "ml" ? "ml" : "g";
}
