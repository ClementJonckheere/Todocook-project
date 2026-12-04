import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";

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

async function readAll(): Promise<PendingMove[]> {
  try {
    const raw = await store.get(STORAGE_KEY);
    const list = raw ? (JSON.parse(raw) as PendingMove[]) : [];
    return Array.isArray(list) ? list.filter((move) => Date.now() - move.at < MAX_AGE) : [];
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
