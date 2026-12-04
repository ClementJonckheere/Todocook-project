import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { addMonths, format } from "date-fns";

/**
 * Congélations et décongélations envoyées sans réponse reçue (coupure réseau), gardées sur l'appareil
 * jusqu'à confirmation. À la réouverture de la fiche, on demande au serveur si le déplacement a été fait
 * (GET /api/pantry/move?move_key=…) au lieu de laisser l'utilisateur le refaire.
 * Même module côté web : src/lib/pending-moves.ts (seul le stockage change).
 */
const store = Platform.OS === "web"
  ? {
      get: async (key: string) => globalThis.localStorage?.getItem(key) ?? null,
      set: async (key: string, value: string) => globalThis.localStorage?.setItem(key, value),
      remove: async (key: string) => globalThis.localStorage?.removeItem(key),
    }
  : { get: SecureStore.getItemAsync, set: SecureStore.setItemAsync, remove: SecureStore.deleteItemAsync };

type DateType = "dlc" | "ddm" | null;

/** Champ `edit` d'un déplacement (voir pantryMoveEdit). */
export interface MoveEdit {
  expires_at?: string | null;
  date_type?: DateType;
  lots?: { lot_id: number; expires_at?: string | null; date_type?: DateType }[];
}

export interface PendingMove {
  itemId: number;
  key: string;
  /** Demande signée par moveKeyFor : un nouvel essai identique garde la même clé */
  request: string;
  quantity: number;
  to: "frais" | "congelateur";
  /** « 40 g de Poulet », pour les messages */
  label: string;
  /** Durée de conservation choisie au congélateur (mois ; 12 = 1 an) */
  months?: number;
  /** Dates et types modifiés dans la fiche, envoyés avec le déplacement */
  edit?: MoveEdit;
  at: number;
}

const STORAGE_KEY = "todocook_pending_moves";
/** Au-delà, le serveur a oublié la clé (30 jours) : inutile de la garder */
const MAX_AGE = 7 * 24 * 3600 * 1000;

/** Durées proposées au congélateur, en mois (voir la fiche) */
const FREEZER_CHOICES = [3, 6, 12];

/**
 * Déplacements gardés avant l'ajout de `months` et `edit` (premier format) : les choix de la fiche
 * sont retrouvés dans la demande envoyée (`request`). La durée se déduit de la date de congélation,
 * calculée à partir du jour de la demande ; à un jour près, pour un fuseau différent.
 */
function withChoices(move: PendingMove): PendingMove {
  if (move.months !== undefined && move.edit !== undefined) return move;
  let request: { to?: string; expires_at?: unknown; edit?: unknown };
  try {
    request = JSON.parse(move.request);
  } catch {
    return move;
  }
  const edit = move.edit ?? (request.edit && typeof request.edit === "object" ? (request.edit as MoveEdit) : undefined);
  let months = move.months;
  if (months === undefined && move.to === "congelateur" && typeof request.expires_at === "string") {
    const day = new Date(move.at);
    const days = [0, -1, 1].map((shift) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + shift));
    months = FREEZER_CHOICES.find((choice) => days.some((start) => format(addMonths(start, choice), "yyyy-MM-dd") === request.expires_at));
  }
  return { ...move, ...(months !== undefined ? { months } : {}), ...(edit ? { edit } : {}) };
}

async function readAll(): Promise<PendingMove[]> {
  try {
    const raw = await store.get(STORAGE_KEY);
    const list = raw ? (JSON.parse(raw) as PendingMove[]) : [];
    return Array.isArray(list) ? list.filter((move) => Date.now() - move.at < MAX_AGE).map(withChoices) : [];
  } catch {
    return [];
  }
}

async function writeAll(list: PendingMove[]) {
  try {
    if (list.length) await store.set(STORAGE_KEY, JSON.stringify(list));
    else await store.remove(STORAGE_KEY);
  } catch {
    // Stockage indisponible (navigation privée…) : le serveur évite déjà les doublons tant que la fiche est ouverte
  }
}

/** Déplacement de cet aliment envoyé sans réponse reçue (coupure réseau), s'il y en a un. */
export async function pendingMoveFor(itemId: number): Promise<PendingMove | null> {
  return (await readAll()).find((move) => move.itemId === itemId) ?? null;
}

/** À appeler avant l'envoi : le déplacement reste en attente tant que le serveur n'a pas répondu. */
export async function savePendingMove(move: Omit<PendingMove, "at">) {
  await writeAll([...(await readAll()).filter((other) => other.itemId !== move.itemId), { ...move, at: Date.now() }]);
}

/** Le serveur a répondu (succès ou refus, qui annule tout) : plus rien en attente. */
export async function clearPendingMove(key: string) {
  const list = await readAll();
  if (list.some((move) => move.key === key)) await writeAll(list.filter((move) => move.key !== key));
}
