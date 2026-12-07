/** Unité accordée au pluriel pour l'affichage (« 6 pièces », mais « 1 pièce » et « 250 g »). */
export function unitLabel(unit: string | null | undefined, quantity: number): string {
  const value = unit || "g";
  return value === "pièce" && Math.abs(quantity) >= 2 ? "pièces" : value;
}

/** Première lettre en majuscule (« mercredi 2 décembre » → « Mercredi 2 décembre »). */
export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Quantité lisible avec son unité, décimales conservées : « 0,25 kg », « 1,5 L », « 3 pièces » */
export function quantityText(value: number, unit: string | null | undefined): string {
  const amount = Number(value);
  return `${(Math.round(amount * 1000) / 1000).toLocaleString("fr-FR")} ${unitLabel(unit, amount)}`;
}
