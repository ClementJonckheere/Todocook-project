// Copie de src/lib/pantry-stock.ts

/** Ligne au frais du garde-manger pour un aliment du journal. */
export interface StockLine {
  quantity: number;
  unit: string;
}

/**
 * Lecture du stock avant une saisie au journal :
 * - « loading » : on ne sait pas encore → l'envoi attend ;
 * - « error » : le garde-manger n'a pas pu être lu → « Stock impossible à vérifier »,
 *   l'utilisateur réessaie ou choisit explicitement de continuer sans retrait ;
 * - « ready » : line vaut null si l'aliment n'est pas au frais.
 */
export type StockCheck =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; line: StockLine | null };

// Copie de src/lib/pantry-stock.ts

/** Ligne au frais d'un aliment dans la réponse de GET /api/pantry ; lève une erreur si la réponse est illisible. */
export function freshStockLine(items: unknown, ingredientId: number): StockLine | null {
  if (!Array.isArray(items)) throw new Error("Réponse du garde-manger illisible");
  const line = (items as { ingredient_id: number; quantity: number | string; unit: string; storage?: string }[]).find(
    (item) => item.ingredient_id === ingredientId && (item.storage ?? "frais") === "frais" && Number(item.quantity) > 0
  );
  return line ? { quantity: Number(line.quantity), unit: line.unit } : null;
}

/** L'envoi au journal est-il possible ? Pas tant que le stock est inconnu, sauf choix explicite « sans retrait ». */
export function stockSettled(check: StockCheck, withoutDeduction: boolean): boolean {
  return check.status === "ready" || (check.status === "error" && withoutDeduction);
}

export const STOCK_ERROR_TITLE = "Stock impossible à vérifier";
export const STOCK_ERROR_TEXT = "Le garde-manger n’a pas pu être lu : on ne sait pas si cet aliment y est. Réessayez, ou continuez sans le retirer du stock.";
export const WITHOUT_DEDUCTION_LABEL = "Continuer sans retirer du stock";
export const WITHOUT_DEDUCTION_NOTE = "Stock non modifié.";
