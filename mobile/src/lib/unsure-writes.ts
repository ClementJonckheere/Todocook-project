/**
 * Copie de src/lib/unsure-writes.ts (stockage de l'appareil, asynchrone).
 * Écritures envoyées dont la réponse s'est perdue (ajout au garde-manger, repas repris…) : gardées sur
 * l'appareil, avec leur identifiant et leur contenu, jusqu'à la réponse du serveur. Rouvrir la fiche
 * propose alors de vérifier cet ajout (même identifiant : jamais compté deux fois) au lieu d'en créer un
 * nouveau. Une entrée par « portée » (par exemple `pantry:12` pour un aliment, `repeat:2026-12-16:petit_dej`).
 * Effacées à la connexion et à la déconnexion (voir clearOfflineShopping).
 */
import { deviceStore } from "./device-storage";

export const UNSURE_WRITES_KEY = "todocook.unsureWrites.v1";
/** Le serveur garde les identifiants 30 jours : au-delà de 7, l'entrée n'est plus proposée. */
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;

export interface UnsureWrite<T = unknown> {
  id: string;
  at: string;
  data: T;
}

type Store = Record<string, UnsureWrite>;

const isWrite = (value: unknown, now: number): value is UnsureWrite => {
  const write = value as UnsureWrite;
  if (!write || typeof write !== "object" || typeof write.id !== "string" || !write.id || typeof write.at !== "string") return false;
  const at = Date.parse(write.at);
  return !Number.isNaN(at) && now - at < MAX_AGE_MS && write.data !== undefined;
};

/** Contenu enregistré, sans entrée illisible ni trop ancienne. */
export function parseUnsure(raw: string | null, now = Date.now()): Store {
  if (!raw) return {};
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    return Object.fromEntries(Object.entries(data).filter(([, write]) => isWrite(write, now))) as Store;
  } catch {
    return {};
  }
}

export function withUnsure(store: Store, scope: string, write: UnsureWrite): Store {
  return { ...store, [scope]: write };
}

/** Retire l'écriture confirmée, seulement si c'est bien elle (pas une plus récente de la même portée). */
export function withoutUnsure(store: Store, scope: string, id: string): Store {
  if (store[scope]?.id !== id) return store;
  const { [scope]: _done, ...rest } = store;
  return rest;
}

// Lectures et écritures à la suite : deux enregistrements rapprochés ne s'écrasent pas
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

async function load(): Promise<Store> {
  try {
    return parseUnsure(await deviceStore.get(UNSURE_WRITES_KEY));
  } catch {
    return {};
  }
}

async function store(next: Store): Promise<void> {
  try {
    if (Object.keys(next).length) await deviceStore.set(UNSURE_WRITES_KEY, JSON.stringify(next));
    else await deviceStore.remove(UNSURE_WRITES_KEY);
  } catch {
    // stockage indisponible : l'écriture reste vérifiable tant que la fiche est ouverte
  }
}

export function readUnsure<T>(scope: string): Promise<UnsureWrite<T> | null> {
  return serial(async () => ((await load())[scope] as UnsureWrite<T> | undefined) ?? null);
}

export function saveUnsure<T>(scope: string, id: string, data: T): Promise<void> {
  return serial(async () => store(withUnsure(await load(), scope, { id, at: new Date().toISOString(), data })));
}

export function clearUnsure(scope: string, id: string): Promise<void> {
  return serial(async () => store(withoutUnsure(await load(), scope, id)));
}

export function clearUnsureWrites(): Promise<void> {
  return serial(() => deviceStore.remove(UNSURE_WRITES_KEY).catch(() => undefined));
}

/** Ajout au garde-manger (scanner ou catalogue) : corps envoyé et quantité lisible (« 500 g »). */
export interface PantryWrite {
  body: Record<string, unknown>;
  label: string;
}

export const pantryScope = (ingredientId: number) => `pantry:${ingredientId}`;
export const repeatScope = (day: string, mealType: string) => `repeat:${day}:${mealType}`;
