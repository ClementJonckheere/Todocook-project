/** Article ajouté à la main à la liste de courses d'une semaine (catalogue ou texte libre). */
export interface ShoppingExtra {
  id: number;
  /** Lundi de la semaine */
  week: string;
  ingredient_id: number | null;
  name: string;
  quantity: number | null;
  unit: string | null;
  checked: boolean;
  /** Rangé au garde-manger (« Ranger mes courses ») */
  stored: boolean;
  /** Unité du catalogue de l'ingrédient (null pour un texte libre) : proposée au rangement d'un article sans quantité */
  ingredient_unit: string | null;
}

export const EXTRA_COLUMNS = `id, to_char(week_start, 'YYYY-MM-DD') AS week, ingredient_id, name, quantity, unit, checked, stored_at IS NOT NULL AS stored,
  (SELECT i.unit FROM ingredients i WHERE i.id = shopping_extras.ingredient_id) AS ingredient_unit`;

/** Quantité lisible : « 500 g », « 2 », ou rien */
export function extraQuantityLabel(extra: Pick<ShoppingExtra, "quantity" | "unit">): string {
  if (extra.quantity === null) return "";
  const amount = (Math.round(extra.quantity * 100) / 100).toLocaleString("fr-FR");
  return extra.unit ? `${amount} ${extra.unit}` : amount;
}

const COMMON_UNITS = ["g", "kg", "ml", "L", "pièce"];

/** Unités proposées à la modification : l'unité actuelle de l'article, puis les plus courantes */
export function extraUnitChoices(current: string | null): string[] {
  return current && !COMMON_UNITS.includes(current) ? [current, ...COMMON_UNITS] : COMMON_UNITS;
}

/** Identifiant d'un ajout (UUID v4), réutilisé si l'application renvoie le même ajout après une coupure */
export function newRequestId(): string {
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Issue d'un envoi d'ajout : enregistré, refusé (la liste n'a pas changé) ou incertain
 * (réponse perdue ou passerelle en erreur : le serveur a pu l'enregistrer).
 */
export type AddOutcome =
  | { kind: "saved"; extra: ShoppingExtra }
  | { kind: "refused"; message: string }
  | { kind: "unsure" };

export async function readAddResponse(res: Response): Promise<AddOutcome> {
  if ([502, 503, 504].includes(res.status)) return { kind: "unsure" };
  const data = await res.json().catch(() => null);
  if (res.ok) return typeof data?.id === "number" ? { kind: "saved", extra: data as ShoppingExtra } : { kind: "unsure" };
  return { kind: "refused", message: data?.error || data?.errors?.[0]?.message || "Ajout impossible." };
}
