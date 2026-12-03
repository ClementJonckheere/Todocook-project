import { unitLabel } from "./units";

type PantryChange = { deducted?: { name: string; amount: number; unit: string }[]; not_converted?: string[]; not_restored?: string[] };

/** Résumé des mouvements du garde-manger renvoyés par PATCH /api/meal-plans. */
export function pantryNotice(portions: number, pantry?: PantryChange): string {
  if (!pantry) return "";
  const notRestored = pantry.not_restored?.length
    ? ` Non remis (stock passé dans une autre unité) : ${pantry.not_restored.join(", ")}.` : "";
  if (portions === 0) return `Les ingrédients retirés du garde-manger y ont été remis.${notRestored}`;
  const parts = (pantry.deducted ?? []).filter((d) => d.amount > 0)
    .map((d) => `${d.amount.toLocaleString("fr-FR")} ${unitLabel(d.unit, d.amount)} de ${d.name}`);
  const lines: string[] = [];
  if (parts.length) lines.push(`Retiré du garde-manger : ${parts.join(", ")}.`);
  if (pantry.not_converted?.length) lines.push(`Non déduit (unité incompatible) : ${pantry.not_converted.join(", ")}.`);
  return lines.join(" ") + notRestored;
}
