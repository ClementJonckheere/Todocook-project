/**
 * Liste de courses hors connexion (copie de src/lib/offline-shopping.ts, stockage de l'appareil) :
 * chaque liste chargée est enregistrée pour la rouvrir en magasin sans réseau, avec sa date de mise à jour.
 * Les coches faites hors connexion sont gardées à part (offline-checks) et envoyées au retour du réseau.
 * Effacée à la connexion et à la déconnexion : la liste d'un compte ne s'affiche jamais pour un autre.
 */
import { deviceStore } from "./device-storage";
import { clearPendingChecks } from "./offline-checks";
import { clearUnsureWrites } from "./unsure-writes";

export const SHOPPING_SNAPSHOT_KEY = "todocook.shoppingList.v1";
const MAX_WEEKS = 4;

export interface ShoppingSnapshot<Item = unknown, Extra = unknown, Check = unknown> {
  week: string;
  savedAt: string;
  items: Item[];
  extras: Extra[];
  checks: Check[];
}

type Store = Record<string, ShoppingSnapshot>;

const isSnapshot = (value: unknown): value is ShoppingSnapshot => {
  const snap = value as ShoppingSnapshot;
  return !!snap && typeof snap === "object" && /^\d{4}-\d{2}-\d{2}$/.test(snap.week) && !Number.isNaN(Date.parse(snap.savedAt))
    && Array.isArray(snap.items) && Array.isArray(snap.extras) && Array.isArray(snap.checks);
};

/** Contenu enregistré, débarrassé de toute entrée illisible. */
export function parseStore(raw: string | null): Store {
  if (!raw) return {};
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    return Object.fromEntries(Object.entries(data).filter(([week, snap]) => isSnapshot(snap) && snap.week === week)) as Store;
  } catch {
    return {};
  }
}

/** Ajoute (ou remplace) une semaine ; ne garde que les plus récemment enregistrées. */
export function withSnapshot(store: Store, snapshot: ShoppingSnapshot): Store {
  const next = { ...store, [snapshot.week]: snapshot };
  const kept = Object.values(next).sort((a, b) => b.savedAt.localeCompare(a.savedAt)).slice(0, MAX_WEEKS);
  return Object.fromEntries(kept.map((snap) => [snap.week, snap]));
}

export async function readShoppingStore(): Promise<Store> {
  try {
    return parseStore(await deviceStore.get(SHOPPING_SNAPSHOT_KEY));
  } catch {
    return {};
  }
}

// Enregistrements à la suite : deux listes reçues coup sur coup ne s'écrasent pas
let saving: Promise<void> = Promise.resolve();
export function saveShoppingSnapshot(snapshot: ShoppingSnapshot): Promise<void> {
  saving = saving.then(async () => {
    try {
      await deviceStore.set(SHOPPING_SNAPSHOT_KEY, JSON.stringify(withSnapshot(await readShoppingStore(), snapshot)));
    } catch {
      // stockage plein ou indisponible : la liste ne sera simplement pas disponible hors connexion
    }
  });
  return saving;
}

/** Efface la liste enregistrée et les coches en attente (connexion, déconnexion, session expirée). */
export async function clearOfflineShopping(): Promise<void> {
  await saving;
  await Promise.all([
    deviceStore.remove(SHOPPING_SNAPSHOT_KEY).catch(() => undefined),
    clearPendingChecks(),
    clearUnsureWrites(),
  ]);
}
