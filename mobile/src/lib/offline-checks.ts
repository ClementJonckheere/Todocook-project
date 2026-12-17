/**
 * Coches de la liste de courses faites sans réseau (copie de src/lib/offline-checks.ts, stockage de
 * l'appareil, asynchrone) : gardées sur l'appareil, puis envoyées au retour de la connexion. Seul le
 * dernier état voulu de chaque article est gardé ; l'envoi est idempotent (« coché » ou « décoché »).
 * Effacées avec la liste enregistrée, à la connexion et à la déconnexion (voir clearOfflineShopping).
 */
import { deviceStore } from "./device-storage";
import type { ShoppingCheck } from "./shopping-checks";

export const PENDING_CHECKS_KEY = "todocook.shoppingChecks.pending.v1";

export type PendingCheck =
  | { kind: "item"; week: string; ingredient_id: number; unit: string; name: string; quantity: number; checked: boolean; at: string }
  | { kind: "extra"; week: string; id: number; name: string; checked: boolean; at: string };

/** Ce que l'appelant décrit ; l'horodatage unique est ajouté à l'enregistrement. */
export type PendingCheckInput = PendingCheck extends infer P ? (P extends PendingCheck ? Omit<P, "at"> : never) : never;

type Pending = Record<string, PendingCheck>;

export const pendingKey = (check: PendingCheckInput | PendingCheck): string =>
  check.kind === "item" ? `item:${check.week}:${check.ingredient_id}:${check.unit}` : `extra:${check.id}`;

const WEEK = /^\d{4}-\d{2}-\d{2}$/;
const isPending = (value: unknown): value is PendingCheck => {
  const check = value as PendingCheck;
  if (!check || typeof check !== "object" || typeof check.checked !== "boolean" || typeof check.at !== "string"
    || typeof check.name !== "string" || typeof check.week !== "string" || !WEEK.test(check.week)) return false;
  if (check.kind === "item") return Number.isInteger(check.ingredient_id) && typeof check.unit === "string" && Number.isFinite(check.quantity);
  return check.kind === "extra" && Number.isInteger(check.id);
};

/** Contenu enregistré, débarrassé de toute entrée illisible. */
export function parsePending(raw: string | null): Pending {
  if (!raw) return {};
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== "object" || Array.isArray(data)) return {};
    return Object.fromEntries(Object.entries(data).filter(([key, check]) => isPending(check) && pendingKey(check) === key)) as Pending;
  } catch {
    return {};
  }
}

/** Ajoute une coche ; elle remplace la précédente du même article. */
export function withPending(pending: Pending, check: PendingCheck): Pending {
  return { ...pending, [pendingKey(check)]: check };
}

/** Retire une coche envoyée, seulement si elle n'a pas été remplacée entre-temps. */
export function withoutPending(pending: Pending, check: PendingCheck): Pending {
  const key = pendingKey(check);
  if (pending[key]?.at !== check.at) return pending;
  const { [key]: _sent, ...rest } = pending;
  return rest;
}

/** Applique les coches en attente d'une semaine à la liste affichée. */
export function applyPending<E extends { id: number; checked: boolean }>(
  week: string, checks: ShoppingCheck[], extras: E[], pending: Pending,
): { checks: ShoppingCheck[]; extras: E[] } {
  let nextChecks = checks;
  let nextExtras = extras;
  for (const check of Object.values(pending)) {
    if (check.week !== week) continue;
    if (check.kind === "item") {
      nextChecks = nextChecks.filter((other) => other.ingredient_id !== check.ingredient_id || other.unit !== check.unit);
      if (check.checked) nextChecks = [...nextChecks, { ingredient_id: check.ingredient_id, unit: check.unit, quantity: check.quantity }];
    } else {
      nextExtras = nextExtras.map((extra) => (extra.id === check.id ? { ...extra, checked: check.checked } : extra));
    }
  }
  return { checks: nextChecks, extras: nextExtras };
}

/** Article rangé au garde-manger (même forme que la demande de rangement). */
export type PutAwayRef = { source: "check"; ingredient_id: number; list_unit: string } | { source: "extra"; extra_id: number };

/**
 * Retire les coches en attente des articles rangés : le rangement a effacé leur coche sur le serveur,
 * la renvoyer recréerait un achat déjà rangé (le reste à acheter paraîtrait coché).
 */
export function withoutPutAway(pending: Pending, week: string, refs: PutAwayRef[]): Pending {
  const gone = new Set(refs.map((ref) => (ref.source === "check" ? `item:${week}:${ref.ingredient_id}:${ref.list_unit}` : `extra:${ref.extra_id}`)));
  return Object.fromEntries(Object.entries(pending).filter(([key]) => !gone.has(key)));
}

export const pendingCount = (pending: Pending, week?: string): number =>
  Object.values(pending).filter((check) => week === undefined || check.week === week).length;

/** Requête qui enregistre la coche (le même appel que la coche en ligne). */
export function pendingRequest(check: PendingCheck): { path: string; init: RequestInit } {
  if (check.kind === "item") {
    const { week, ingredient_id, unit, quantity, checked } = check;
    return {
      path: "/api/shopping-list/checks",
      init: { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ week, ingredient_id, unit, quantity, checked }) },
    };
  }
  return {
    path: `/api/shopping-list/extras/${check.id}`,
    init: { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ checked: check.checked }) },
  };
}

/** Réponse qui vaut « à renvoyer plus tard » : pas de réseau, serveur en panne, session à rouvrir. */
export const shouldRetry = (status: number | null): boolean => status === null || status === 401 || status === 408 || status === 429 || status >= 500;

export interface FlushResult {
  sent: PendingCheck[];
  /** Refusées par le serveur (article retiré, ingrédient supprimé) : abandonnées */
  rejected: PendingCheck[];
  /** Toujours en attente (réseau absent ou serveur en panne) */
  remaining: number;
}

// Lectures et écritures à la suite : une coche faite pendant un envoi n'est jamais écrasée
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

async function load(): Promise<Pending> {
  try {
    return parsePending(await deviceStore.get(PENDING_CHECKS_KEY));
  } catch {
    return {};
  }
}

async function store(pending: Pending): Promise<void> {
  try {
    if (Object.keys(pending).length === 0) await deviceStore.remove(PENDING_CHECKS_KEY);
    else await deviceStore.set(PENDING_CHECKS_KEY, JSON.stringify(pending));
  } catch {
    // stockage plein ou indisponible
  }
}

export const readPending = (): Promise<Pending> => serial(load);

let sequence = 0;
/** Garde une coche à envoyer plus tard ; renvoie la coche enregistrée. */
export function queueCheck(input: PendingCheckInput): Promise<PendingCheck> {
  const check = { ...input, at: `${new Date().toISOString()}#${++sequence}` } as PendingCheck;
  return serial(async () => {
    await store(withPending(await load(), check));
    return check;
  });
}

/** Oublie la coche en attente d'un article (elle vient d'être enregistrée en ligne). */
export function dropPending(input: PendingCheckInput): Promise<void> {
  return serial(async () => {
    const pending = await load();
    const key = pendingKey(input);
    if (!pending[key]) return;
    const { [key]: _done, ...rest } = pending;
    await store(rest);
  });
}

export function dropPutAway(week: string, refs: PutAwayRef[]): Promise<void> {
  return serial(async () => {
    const pending = await load();
    const next = withoutPutAway(pending, week, refs);
    if (Object.keys(next).length !== Object.keys(pending).length) await store(next);
  });
}

export function clearPendingChecks(): Promise<void> {
  return serial(() => deviceStore.remove(PENDING_CHECKS_KEY).catch(() => undefined));
}

let flushing: Promise<FlushResult> | null = null;

/**
 * Envoie les coches en attente, dans l'ordre où elles ont été faites. S'arrête au premier échec réseau
 * (les suivantes échoueraient aussi) ; une coche refusée par le serveur est abandonnée.
 * Un seul envoi à la fois : un second appel attend le premier.
 */
export function flushPendingChecks(send: (path: string, init: RequestInit) => Promise<{ status: number }>): Promise<FlushResult> {
  if (flushing) return flushing;
  flushing = (async () => {
    const sent: PendingCheck[] = [];
    const rejected: PendingCheck[] = [];
    const ordered = Object.values(await readPending()).sort((a, b) => a.at.localeCompare(b.at));
    for (const check of ordered) {
      const { path, init } = pendingRequest(check);
      let status: number | null;
      try {
        status = (await send(path, init)).status;
      } catch {
        status = null;
      }
      if (shouldRetry(status)) break;
      (status! < 300 ? sent : rejected).push(check);
      await serial(async () => store(withoutPending(await load(), check)));
    }
    return { sent, rejected, remaining: pendingCount(await readPending()) };
  })().finally(() => { flushing = null; });
  return flushing;
}
