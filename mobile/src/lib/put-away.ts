import { isItemChecked, type ShoppingCheck } from "./shopping-checks";
import type { ShoppingExtra } from "./shopping-extras";

/** Article coché à ranger au garde-manger (« Ranger mes courses ») ; copie de src/lib/put-away.ts. */
export interface PutAwayCandidate {
  key: string;
  name: string;
  /** Quantité proposée : celle de la liste (modifiable : on a pu acheter un paquet plus gros) */
  quantity: number | null;
  unit: string;
  /** Désignation envoyée à l'API */
  ref: { source: "check"; ingredient_id: number; list_unit: string } | { source: "extra"; extra_id: number };
}

interface ListItem {
  id: number;
  name: string;
  unit: string;
  to_buy: number;
}

/**
 * Articles cochés à ranger : les ingrédients calculés de la liste (leur coche disparaît une fois
 * rangés), et les articles
 * ajoutés à la main qui viennent du catalogue (un texte libre comme « éponges » ne se range pas).
 */
export function putAwayCandidates(items: ListItem[], checks: ShoppingCheck[], extras: ShoppingExtra[]): PutAwayCandidate[] {
  const fromList = items.flatMap((item) => {
    if (!isItemChecked(item, checks)) return [];
    const check = checks.find((other) => other.ingredient_id === item.id && other.unit === item.unit);
    if (!check) return [];
    return [{
      key: `check-${item.id}-${item.unit}`,
      name: item.name,
      quantity: check.quantity > 0 ? Math.round(check.quantity * 1000) / 1000 : null,
      unit: item.unit,
      ref: { source: "check" as const, ingredient_id: item.id, list_unit: item.unit },
    }];
  });
  const added = extras
    .filter((extra) => extra.checked && !extra.stored && extra.ingredient_id !== null)
    .map((extra) => ({
      key: `extra-${extra.id}`,
      name: extra.name,
      quantity: extra.quantity,
      // Sans quantité saisie, l'article n'a pas d'unité : celle du catalogue (« pièce » pour des œufs)
      unit: extra.unit ?? extra.ingredient_unit ?? "g",
      ref: { source: "extra" as const, extra_id: extra.id },
    }));
  return [...fromList, ...added];
}

/** Unités proposées pour la quantité achetée : celle de la liste, et sa voisine (g ↔ kg, ml ↔ L) */
export function purchaseUnits(unit: string): string[] {
  const pairs: Record<string, string> = { g: "kg", kg: "g", ml: "L", L: "ml" };
  return pairs[unit] ? [unit, pairs[unit]] : [unit];
}
