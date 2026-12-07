/** Coche enregistrée d'un ingrédient calculé de la liste de courses (copie de src/lib/shopping-checks.ts). */
export interface ShoppingCheck {
  ingredient_id: number;
  unit: string;
  /** Quantité à acheter au moment de la coche */
  quantity: number;
  /** Rangé au garde-manger (« Ranger mes courses ») */
  stored?: boolean;
}

/**
 * L'article est coché s'il l'a été pour cette unité et si la liste n'en demande pas davantage
 * depuis (un repas ajouté au planning le fait redevenir « à acheter »).
 */
export function isItemChecked(item: { id: number; unit: string; to_buy: number }, checks: ShoppingCheck[]): boolean {
  return checks.some((check) => check.ingredient_id === item.id && check.unit === item.unit && item.to_buy <= check.quantity + 1e-6);
}
