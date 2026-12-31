import { measure, plain, type Bill, type Entry } from "./receipt-budget";

export type CatalogItem = { id: number; name: string; unit: string };
export type Link = { ingredient: number; unit: string; perItem: number | null };

// Inclure le magasin, les chiffres et les séparateurs décimaux. Pas de rapprochement flou.
const normalize = (s: string) => plain(s).trim().replace(/[.\s]+$/, "").replace(/\s+/g," ");
export const productKey = (shop: string, label: string) => JSON.stringify([normalize(shop),normalize(label)]);

// Tickets du foyer du plus récent au plus ancien. Une dissociation explicite sur
// la dernière occurrence empêche de ressusciter une ancienne proposition.
export function receiptLinks(bills: Bill[]) {
  const links = new Map<string, Link | null>();
  for (const bill of bills) {
    const current = new Map<string, Link | null>();
    for (const line of bill.lines) {
      const key = productKey(bill.shop,line.label);
      if (links.has(key)) continue;
      const previous = current.get(key);
      if (!line.food || !line.ingredient || !line.amount || !line.unit || previous === null ||
        (previous && (previous.ingredient !== line.ingredient || previous.unit !== line.unit))) {
        current.set(key,null);
        continue;
      }
      const size = line.amount / line.count;
      current.set(key,{ingredient:line.ingredient,unit:line.unit,perItem:previous && previous.perItem !== size ? null : size});
    }
    for (const [k,v] of current) links.set(k,v);
  }
  return links;
}

export function suggestion(shop: string, line: Entry, links: ReturnType<typeof receiptLinks>, catalog: Map<number,CatalogItem>) {
  const link = links.get(productKey(shop,line.label));
  if (!line.food || !link || line.ingredient) return;
  const item = catalog.get(link.ingredient);
  if (!item || item.unit !== link.unit) return;
  const size = measure(line.label,link.unit);
  const amount = link.perItem && Math.round(link.perItem * line.count * 1000) / 1000;
  // Le poids total d'un produit vendu en vrac peut changer à chaque passage.
  const explicit = size && size === link.perItem && !/\d\s*[x×*]\s*\d/i.test(line.label);
  return {item, amount:amount && amount <= 100000 ? amount : undefined, automatic: !!explicit && !!amount && amount <= 100000};
}

export function unlinked(line: Entry, food: boolean): Entry {
  return {label:line.label,count:line.count,cents:line.cents,food};
}
