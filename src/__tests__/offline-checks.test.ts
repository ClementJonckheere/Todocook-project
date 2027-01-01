import {
  applyPending, clearPendingChecks, flushPendingChecks, parsePending, pendingCount, queueCheck, readPending, withPending, withoutPending,
  type PendingCheck,
} from "@/lib/offline-checks";
import { clearOfflineShopping } from "@/lib/offline-shopping";

// Stockage du navigateur simulé
const memory = new Map<string, string>();
beforeAll(() => {
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => void memory.set(key, value),
    removeItem: (key: string) => void memory.delete(key),
  };
});
afterAll(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });
beforeEach(() => memory.clear());

const WEEK = "2026-12-14";
const item = (ingredient_id: number, checked: boolean, at = "2026-12-16T10:00:00.000Z#1"): PendingCheck =>
  ({ kind: "item", week: WEEK, ingredient_id, unit: "g", name: `Article ${ingredient_id}`, quantity: 300, checked, at });
const extra = (id: number, checked: boolean, at = "2026-12-16T10:00:00.000Z#2"): PendingCheck =>
  ({ kind: "extra", week: WEEK, id, name: `Ajout ${id}`, checked, at });

describe("coches hors connexion : file d'attente", () => {
  it("ignore un contenu illisible et ne garde que le dernier état de chaque article", () => {
    expect(parsePending("pas du json")).toEqual({});
    expect(parsePending(JSON.stringify({ "extra:1": { kind: "extra", id: 1 } }))).toEqual({});
    let pending = withPending({}, item(5, true));
    pending = withPending(pending, item(5, false, "2026-12-16T10:01:00.000Z#3"));
    pending = withPending(pending, extra(9, true));
    expect(pendingCount(pending)).toBe(2);
    expect(pendingCount(pending, "2026-12-07")).toBe(0);
    expect(parsePending(JSON.stringify(pending))).toEqual(pending);
  });

  it("n'oublie pas une coche remplacée pendant son envoi", () => {
    const sent = item(5, true);
    const later = item(5, false, "2026-12-16T10:05:00.000Z#4");
    expect(withoutPending(withPending({}, later), sent)).toEqual({ "item:2026-12-14:5:g": later });
    expect(withoutPending(withPending({}, sent), sent)).toEqual({});
  });

  it("applique les coches en attente à la liste de la semaine", () => {
    const pending = withPending(withPending(withPending({}, item(5, true)), item(6, false)), extra(9, true));
    const shown = applyPending(WEEK, [{ ingredient_id: 6, unit: "g", quantity: 100 }, { ingredient_id: 6, unit: "pièce", quantity: 1 }],
      [{ id: 9, checked: false }, { id: 10, checked: false }], pending);
    expect(shown.checks).toEqual([{ ingredient_id: 6, unit: "pièce", quantity: 1 }, { ingredient_id: 5, unit: "g", quantity: 300 }]);
    expect(shown.extras).toEqual([{ id: 9, checked: true }, { id: 10, checked: false }]);
    // Une autre semaine n'est pas touchée
    expect(applyPending("2026-12-07", [], [{ id: 9, checked: false }], pending).extras).toEqual([{ id: 9, checked: false }]);
  });
});

describe("coches hors connexion : envoi au retour du réseau", () => {
  const body = (init: RequestInit) => JSON.parse(String(init.body));

  it("ne confirme pas une coche si le stockage est saturé",()=>{
    const failed=jest.spyOn(localStorage,"setItem").mockImplementation(()=>{throw Error("quota");});
    try {
      expect(queueCheck(extra(9,true))).toBeNull();
      expect(readPending()).toEqual({});
    } finally { failed.mockRestore(); }
  });

  it("interrompt la reprise si la file a été effacée pendant le premier envoi",async()=>{
    queueCheck(extra(9,true));
    queueCheck(extra(10,true));
    const send=jest.fn(async()=>{clearPendingChecks();return {status:200};});
    await flushPendingChecks(send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("envoie dans l'ordre, abandonne une coche refusée et vide la file", async () => {
    queueCheck({ kind: "item", week: WEEK, ingredient_id: 5, unit: "g", name: "Riz", quantity: 300, checked: true });
    queueCheck({ kind: "extra", week: WEEK, id: 9, name: "Lessive", checked: true });
    queueCheck({ kind: "extra", week: WEEK, id: 12, name: "Article retiré", checked: true });
    const calls: { path: string; method?: string; body: unknown }[] = [];
    const result = await flushPendingChecks(async (path, init) => {
      calls.push({ path, method: init.method, body: body(init) });
      return { status: path.endsWith("/12") ? 404 : 200 };
    });
    expect(calls).toEqual([
      { path: "/api/shopping-list/checks", method: "PUT", body: { week: WEEK, ingredient_id: 5, unit: "g", quantity: 300, checked: true } },
      { path: "/api/shopping-list/extras/9", method: "PATCH", body: { checked: true } },
      { path: "/api/shopping-list/extras/12", method: "PATCH", body: { checked: true } },
    ]);
    expect(result.sent.map((check) => check.name)).toEqual(["Riz", "Lessive"]);
    expect(result.rejected.map((check) => check.name)).toEqual(["Article retiré"]);
    expect(result.remaining).toBe(0);
    expect(readPending()).toEqual({});
  });

  it("garde les coches tant que le réseau ou le serveur manque", async () => {
    queueCheck({ kind: "extra", week: WEEK, id: 9, name: "Lessive", checked: true });
    queueCheck({ kind: "extra", week: WEEK, id: 10, name: "Éponges", checked: false });
    let sends = 0;
    const offline = await flushPendingChecks(async () => { sends++; throw new TypeError("Failed to fetch"); });
    expect(sends).toBe(1); // s'arrête au premier échec
    expect(offline).toMatchObject({ sent: [], rejected: [], remaining: 2 });
    const down = await flushPendingChecks(async () => ({ status: 503 }));
    expect(down.remaining).toBe(2);
    const expired = await flushPendingChecks(async () => ({ status: 401 }));
    expect(expired.remaining).toBe(2);
    const back = await flushPendingChecks(async () => ({ status: 200 }));
    expect(back).toMatchObject({ remaining: 0 });
    expect(back.sent).toHaveLength(2);
  });

  it("un seul envoi à la fois", async () => {
    queueCheck({ kind: "extra", week: WEEK, id: 9, name: "Lessive", checked: true });
    let sends = 0;
    const send = async () => { sends++; await new Promise((resolve) => setTimeout(resolve, 5)); return { status: 200 }; };
    const [a, b] = await Promise.all([flushPendingChecks(send), flushPendingChecks(send)]);
    expect(sends).toBe(1);
    expect(a).toBe(b);
  });

  it("effacées à la déconnexion avec la liste enregistrée", () => {
    queueCheck({ kind: "extra", week: WEEK, id: 9, name: "Lessive", checked: true });
    clearOfflineShopping();
    expect(readPending()).toEqual({});
    queueCheck({ kind: "extra", week: WEEK, id: 9, name: "Lessive", checked: true });
    clearPendingChecks();
    expect(memory.size).toBe(0);
  });
});
