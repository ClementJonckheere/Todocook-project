/**
 * Requêtes PATCH /api/pantry envoyées par la fiche d'un aliment : seulement ce qui a changé.
 * Avec plusieurs lots, une date ou un type de date se modifie lot par lot (lot_id) ; une correction
 * de stock n'envoie que la quantité, pour ne jamais réécrire le type d'un lot avec celui d'un autre
 * (400 g en DLC passés en DDM parce que le premier lot était en DDM).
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

export function pantrySaveRequests(item: EditableItem, edit: PantryEdit): Record<string, unknown>[] {
  const requests: Record<string, unknown>[] = [];
  const lots = item.lots ?? [];
  if (lots.length > 1) {
    // Dates d'abord : une baisse de quantité peut ensuite vider un lot
    for (const lot of lots) {
      const next = edit.lots?.[lot.id];
      if (!next) continue;
      const body: Record<string, unknown> = {};
      if (next.expires_at !== lot.expires_at) body.expires_at = next.expires_at;
      if (next.date_type !== lot.date_type) body.date_type = next.date_type;
      if (Object.keys(body).length) requests.push({ id: item.id, lot_id: lot.id, ...body });
    }
    if (edit.quantity !== Number(item.quantity)) requests.push({ id: item.id, quantity: edit.quantity });
    return requests;
  }
  const body: Record<string, unknown> = {};
  if (edit.quantity !== Number(item.quantity)) body.quantity = edit.quantity;
  if (edit.expires_at !== undefined && edit.expires_at !== item.expires_at) body.expires_at = edit.expires_at;
  if (edit.date_type !== undefined && edit.date_type !== item.date_type) body.date_type = edit.date_type;
  if (Object.keys(body).length) requests.push({ id: item.id, ...body });
  return requests;
}
