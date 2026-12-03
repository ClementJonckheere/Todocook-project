/** Ajout au garde-manger d'un produit scanné : nombre d'emballages ou quantité saisie. */

export interface PackagedProduct {
  package_quantity: number | null;
  package_unit: "g" | "ml" | null;
}

/** Texte saisi (« 1,5 ») → nombre, ou NaN. */
// Espaces retirées : « 1 500 » (séparateur de milliers affiché par toLocaleString) vaut 1500
export const parseAmount = (text: string): number => Number(text.replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));

export const formatAmount = (value: number): string =>
  value.toLocaleString("fr-FR", { maximumFractionDigits: 2 });

/** « 500 g », « 75 cl » → « 750 ml »… */
export function describePackage(product: PackagedProduct): string | null {
  return product.package_quantity && product.package_unit
    ? `${formatAmount(product.package_quantity)} ${product.package_unit}`
    : null;
}

/**
 * Quantité à envoyer à l'API. Avec une taille d'emballage connue, `amount` est un nombre d'emballages ;
 * sinon c'est directement une quantité dans `fallbackUnit` (g par défaut). null si la saisie est invalide.
 */
export function pantryAddition(product: PackagedProduct, amount: number, fallbackUnit: "g" | "ml" = "g"): { quantity: number; unit: "g" | "ml" } | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const quantity = product.package_quantity && product.package_unit
    ? Math.round(amount * product.package_quantity * 1000) / 1000
    : Math.round(amount * 1000) / 1000;
  if (quantity > 100000) return null;
  return { quantity, unit: product.package_quantity && product.package_unit ? product.package_unit : fallbackUnit };
}
