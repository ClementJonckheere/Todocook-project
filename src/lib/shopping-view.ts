import { isItemChecked, type ShoppingCheck } from "./shopping-checks";

// Les coches et le rangement continuent de travailler sur la liste entière.
export function shoppingView<T extends { id: number; unit: string; to_buy: number }, E extends { checked: boolean }>(
  items: T[], extras: E[], checks: ShoppingCheck[], remainingOnly: boolean,
) {
  const missing = items.filter(item => !isItemChecked(item, checks));
  const pending = extras.filter(extra => !extra.checked);
  return {
    visibleItems: remainingOnly ? missing : items,
    visibleExtras: remainingOnly ? pending : extras,
    remaining: missing.length + pending.length,
  };
}
