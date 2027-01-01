/**
 * Liste de courses hors connexion (PWA) : chaque liste chargée est enregistrée sur l'appareil,
 * pour la rouvrir en magasin sans réseau, avec sa date de mise à jour. Les coches faites hors connexion
 * sont gardées à part (offline-checks) et envoyées au retour du réseau.
 * Effacée à la connexion et à la déconnexion : la liste d'un compte ne s'affiche jamais pour un autre.
 */
import { clearPendingChecks } from "./offline-checks";
import { clearUnsureWrites } from "./unsure-writes";

const SHOPPING_SCOPE = "todocook.shoppingScope";

/** Les coches en attente et les copies locales appartiennent à un compte et à un foyer précis. */
export function scopeShopping(user: number, home: number) {
  const key = user + "/" + home;
  try {
    const target = storage();
    if (!target || target.getItem(SHOPPING_SCOPE) === key) return;
    clearOfflineShopping();
    target.setItem(SHOPPING_SCOPE, key);
  } catch {
    // Stockage local désactivé.
  }
}

export const SHOPPING_SNAPSHOT_KEY = "todocook.shoppingList.v1";
/** Cache du service worker qui garde la page « Liste de courses » (voir public/sw.js). */
export const OFFLINE_PAGES_CACHE = "todocook-pages";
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

/** Liste enregistrée la plus récente (pour proposer de l'ouvrir depuis une autre semaine). */
export function latestSnapshot(store: Store): ShoppingSnapshot | null {
  return Object.values(store).sort((a, b) => b.savedAt.localeCompare(a.savedAt))[0] ?? null;
}

const storage = () => {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
};

export function readShoppingStore(): Store {
  try {
    return parseStore(storage()?.getItem(SHOPPING_SNAPSHOT_KEY) ?? null);
  } catch {
    return {};
  }
}

export function saveShoppingSnapshot(snapshot: ShoppingSnapshot): void {
  try {
    storage()?.setItem(SHOPPING_SNAPSHOT_KEY, JSON.stringify(withSnapshot(readShoppingStore(), snapshot)));
  } catch {
    // stockage plein ou indisponible : la liste ne sera simplement pas disponible hors connexion
  }
}

/** Efface la liste enregistrée, les coches en attente et la page gardée par le service worker (connexion, déconnexion). */
export function clearOfflineShopping(): void {
  clearPendingChecks();
  clearUnsureWrites();
  try {
    storage()?.removeItem(SHOPPING_SNAPSHOT_KEY);
    storage()?.removeItem(SHOPPING_SCOPE);
  } catch {
    // rien à effacer
  }
  if (typeof caches !== "undefined") caches.delete(OFFLINE_PAGES_CACHE).catch(() => undefined);
}

/** Demande au service worker de garder la page pour l'ouvrir hors connexion (sans effet s'il n'y en a pas). */
export function keepPageOffline(path: string): void {
  try {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.ready.then((registration) => registration.active?.postMessage({ type: "keep-page", path })).catch(() => undefined);
  } catch {
    // service worker indisponible
  }
}

export function shoppingScopeMatches(user:number, home:number) {
  try {
    return storage()?.getItem(SHOPPING_SCOPE) === user + "/" + home;
  } catch {
    return false;
  }
}
