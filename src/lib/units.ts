/** Unité accordée au pluriel pour l'affichage (« 6 pièces », mais « 1 pièce » et « 250 g »). */
export function unitLabel(unit: string | null | undefined, quantity: number): string {
  const value = unit || "g";
  return value === "pièce" && Math.abs(quantity) >= 2 ? "pièces" : value;
}

/** Première lettre en majuscule (« mercredi 2 décembre » → « Mercredi 2 décembre »). */
export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
