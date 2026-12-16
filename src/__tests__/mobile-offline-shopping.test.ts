// Copies mobiles de la liste et des coches hors connexion : même logique que le web, stockage asynchrone
import { setDeviceStore } from "../../mobile/src/lib/device-storage";
import * as mobileChecks from "../../mobile/src/lib/offline-checks";
import * as mobileShopping from "../../mobile/src/lib/offline-shopping";
import * as webChecks from "@/lib/offline-checks";
import * as webShopping from "@/lib/offline-shopping";

// Stockage du téléphone simulé
const memory = new Map<string, string>();
setDeviceStore({
  get: async (key) => memory.get(key) ?? null,
  set: async (key, value) => void memory.set(key, value),
  remove: async (key) => void memory.delete(key),
});
beforeEach(() => memory.clear());
const WEEK = "2026-12-14";

describe("liste de courses hors connexion : copie mobile", () => {
  it("garde les mêmes règles que le web", () => {
    const pending = webChecks.withPending({}, { kind: "extra", week: WEEK, id: 9, name: "Lessive", checked: true, at: "a#1" });
    expect(mobileChecks.parsePending(JSON.stringify(pending))).toEqual(webChecks.parsePending(JSON.stringify(pending)));
    expect(mobileChecks.applyPending(WEEK, [], [{ id: 9, checked: false }], pending)).toEqual(webChecks.applyPending(WEEK, [], [{ id: 9, checked: false }], pending));
    const snap = { week: WEEK, savedAt: "2026-12-16T10:00:00.000Z", items: [], extras: [], checks: [] };
    expect(mobileShopping.withSnapshot({}, snap)).toEqual(webShopping.withSnapshot({}, snap));
    expect(mobileChecks.pendingRequest(pending["extra:9"])).toEqual(webChecks.pendingRequest(pending["extra:9"]));
  });

  it("enregistre la liste sur le téléphone, sans perdre une semaine enregistrée en même temps", async () => {
    const snap = (week: string) => ({ week, savedAt: `${week}T10:00:00.000Z`, items: [{ id: 1 }], extras: [], checks: [] });
    await Promise.all([mobileShopping.saveShoppingSnapshot(snap("2026-12-07")), mobileShopping.saveShoppingSnapshot(snap(WEEK))]);
    expect(Object.keys(await mobileShopping.readShoppingStore()).sort()).toEqual(["2026-12-07", WEEK]);
  });

  it("garde les coches faites pendant un envoi, puis les envoie", async () => {
    await mobileChecks.queueCheck({ kind: "item", week: WEEK, ingredient_id: 5, unit: "g", name: "Riz", quantity: 300, checked: true });
    let release!: () => void;
    const flushing = mobileChecks.flushPendingChecks(() => new Promise((resolve) => { release = () => resolve({ status: 200 }); }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    // Décoché pendant que la coche part : le dernier état reste à envoyer
    await mobileChecks.queueCheck({ kind: "item", week: WEEK, ingredient_id: 5, unit: "g", name: "Riz", quantity: 300, checked: false });
    release();
    const first = await flushing;
    expect(first.sent).toHaveLength(1);
    expect(first.remaining).toBe(1);
    expect(Object.values(await mobileChecks.readPending())[0]).toMatchObject({ checked: false });

    const offline = await mobileChecks.flushPendingChecks(async () => { throw new TypeError("Network request failed"); });
    expect(offline.remaining).toBe(1);
    const back = await mobileChecks.flushPendingChecks(async () => ({ status: 200 }));
    expect(back.remaining).toBe(0);
    expect(memory.size).toBe(0);
  });

  it("efface la liste et les coches en attente (connexion, déconnexion)", async () => {
    await mobileShopping.saveShoppingSnapshot({ week: WEEK, savedAt: "2026-12-16T10:00:00.000Z", items: [], extras: [], checks: [] });
    await mobileChecks.queueCheck({ kind: "extra", week: WEEK, id: 9, name: "Lessive", checked: true });
    await mobileShopping.clearOfflineShopping();
    expect(memory.size).toBe(0);
  });
});
