/** Formats indicatifs du catalogue, remplacés par celui du produit scanné si connu. */
const formats = new Map([
  ["Pâtes:g", 500], ["Riz blanc:g", 500], ["Farine:g", 1000], ["Sucre:g", 1000],
  ["Lait:ml", 1000], ["Crème fraîche:g", 200], ["Fromage râpé:g", 150],
  ["Beurre:g", 250], ["Oeuf:pièce", 6], ["Huile d'olive:ml", 750],
]);
type Product = { name: string; barcode: string | null; package_quantity: number | null; package_unit: string | null };
export function packSize(item: Product, unit: string) {
  if (item.package_quantity && item.package_unit === unit) return item.package_quantity;
  if (!item.barcode) return formats.get(item.name + ":" + unit);
}

export function purchase(needed: number, size?: number) {
  if (!size || !Number.isFinite(size) || size <= 0 || !Number.isFinite(needed) || needed <= 0) return null;
  const count = Math.max(1, Math.ceil((needed - 1e-8) / size));
  const quantity = Math.round(count * size * 1000) / 1000;
  if (quantity > 1000000 || quantity + 1e-8 < needed) return null;
  return { count, quantity, surplus: Math.max(0, Math.round((quantity - needed) * 1000) / 1000) };
}

export function remainingPack(balance: number, missing: number, size: number) {
  if (missing <= balance + 1e-8) return Math.max(0, balance - missing);
  return purchase(missing - balance, size)?.surplus ?? 0;
}
