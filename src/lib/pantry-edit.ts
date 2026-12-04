/**
 * Requête PATCH /api/pantry envoyée par la fiche d'un aliment : une seule, avec seulement ce qui a changé.
 * Avec plusieurs lots, les dates et types modifiés partent dans `lots` (par lot_id) avec la quantité totale :
 * le serveur enregistre le tout dans une transaction, donc une coupure ne laisse jamais une modification
 * à moitié faite. Une correction de stock n'envoie que la quantité, pour ne jamais réécrire le type d'un
 * lot avec celui d'un autre (400 g en DLC passés en DDM parce que le premier lot était en DDM).
 * Module sans dépendance (même fichier côté mobile : mobile/src/lib/pantry-edit.ts).
 */
export type DateType = "dlc" | "ddm" | null;

export interface EditableLot {
  id: number;
  quantity: number;
  expires_at: string | null;
  date_type: DateType;
}

export interface EditableItem {
  id: number;
  quantity: number;
  expires_at: string | null;
  date_type: DateType;
  lots?: EditableLot[];
}

export interface PantryEdit {
  quantity: number;
  /** Aliment sans lot ou à un seul lot */
  expires_at?: string | null;
  date_type?: DateType;
  /** Plusieurs lots : date et type de chacun, par identifiant */
  lots?: Record<number, { expires_at: string | null; date_type: DateType }>;
}

export function pantrySaveBody(item: EditableItem, edit: PantryEdit): Record<string, unknown> | null {
  const body: Record<string, unknown> = { id: item.id };
  const lots = item.lots ?? [];
  if (lots.length > 1) {
    const changes: Record<string, unknown>[] = [];
    for (const lot of lots) {
      const next = edit.lots?.[lot.id];
      if (!next) continue;
      const change: Record<string, unknown> = {};
      if (next.expires_at !== lot.expires_at) change.expires_at = next.expires_at;
      if (next.date_type !== lot.date_type) change.date_type = next.date_type;
      if (Object.keys(change).length) changes.push({ lot_id: lot.id, ...change });
    }
    if (changes.length) body.lots = changes;
    if (edit.quantity !== Number(item.quantity)) body.quantity = edit.quantity;
  } else {
    if (edit.quantity !== Number(item.quantity)) body.quantity = edit.quantity;
    if (edit.expires_at !== undefined && edit.expires_at !== item.expires_at) body.expires_at = edit.expires_at;
    if (edit.date_type !== undefined && edit.date_type !== item.date_type) body.date_type = edit.date_type;
  }
  return Object.keys(body).length > 1 ? body : null;
}

/**
 * Dates et types modifiés dans la fiche, à joindre à une congélation ou décongélation (champ `edit` de
 * POST /api/pantry/move) : enregistrés avec le déplacement, dans la même transaction. Sans la quantité,
 * que le déplacement calcule lui-même. Renvoie undefined si rien n'a changé.
 */
export function pantryMoveEdit(item: EditableItem, edit: Omit<PantryEdit, "quantity">): Record<string, unknown> | undefined {
  const body = pantrySaveBody(item, { ...edit, quantity: Number(item.quantity) });
  if (!body) return undefined;
  return Object.fromEntries(Object.entries(body).filter(([key]) => key !== "id"));
}

/** Identifiant d'un déplacement et la demande qu'il désigne. */
export interface MoveKey {
  key: string;
  request: string;
}

/**
 * Identifiant à joindre à une congélation ou décongélation (`move_key`) : le même lors d'un nouvel essai
 * de la même demande, pour que le serveur confirme le premier déplacement sans débiter le stock une
 * seconde fois ; un nouveau dès que la demande change (quantité, destination, dates modifiées).
 */
export function moveKeyFor(previous: MoveKey | null, request: Record<string, unknown>, newKey: () => string): MoveKey {
  const signature = JSON.stringify(request);
  return previous && previous.request === signature ? previous : { key: newKey(), request: signature };
}
