import { setDeviceStore } from "../../mobile/src/lib/device-storage";
import * as mobileUnsure from "../../mobile/src/lib/unsure-writes";
import * as mobileShopping from "../../mobile/src/lib/offline-shopping";
import {
  clearUnsure, parseUnsure, pantryScope, readUnsure, repeatScope, saveUnsure, UNSURE_WRITES_KEY, withUnsure, withoutUnsure,
} from "@/lib/unsure-writes";
import { clearOfflineShopping } from "@/lib/offline-shopping";
import { withoutPutAway, type PendingCheck } from "@/lib/offline-checks";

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
// Stockage du téléphone simulé
const phone = new Map<string, string>();
setDeviceStore({
  get: async (key) => phone.get(key) ?? null,
  set: async (key, value) => void phone.set(key, value),
  remove: async (key) => void phone.delete(key),
});
beforeEach(() => { memory.clear(); phone.clear(); });

const body = { ingredient_id: 12, quantity: 500, unit: "g" };

describe("écritures sans réponse gardées sur l'appareil", () => {
  it("garde l'ajout jusqu'à la réponse, puis l'oublie (seulement le même envoi)", () => {
    saveUnsure(pantryScope(12), "req-1", { body, label: "500 g" });
    expect(readUnsure(pantryScope(12))).toMatchObject({ id: "req-1", data: { body, label: "500 g" } });
    expect(readUnsure(pantryScope(13))).toBeNull();
    clearUnsure(pantryScope(12), "autre");
    expect(readUnsure(pantryScope(12))).not.toBeNull();
    clearUnsure(pantryScope(12), "req-1");
    expect(readUnsure(pantryScope(12))).toBeNull();
    expect(memory.has(UNSURE_WRITES_KEY)).toBe(false);
  });

  it("ignore un contenu illisible et les entrées trop anciennes (le serveur oublie les identifiants)", () => {
    expect(parseUnsure("pas du json")).toEqual({});
    const now = Date.parse("2026-12-16T12:00:00Z");
    const store = withUnsure(withUnsure({}, "a", { id: "1", at: "2026-12-15T12:00:00Z", data: {} }), "b", { id: "2", at: "2026-12-01T12:00:00Z", data: {} });
    expect(Object.keys(parseUnsure(JSON.stringify(store), now))).toEqual(["a"]);
    expect(withoutUnsure(store, "a", "1")).toEqual({ b: store.b });
  });

  it("est effacé à la connexion et à la déconnexion, sur le web et sur le téléphone", async () => {
    saveUnsure(repeatScope("2026-12-16", "collation"), "r", { lines: [] });
    clearOfflineShopping();
    expect(readUnsure(repeatScope("2026-12-16", "collation"))).toBeNull();

    await mobileUnsure.saveUnsure(pantryScope(12), "req-1", { body, label: "500 g" });
    expect(await mobileUnsure.readUnsure(pantryScope(12))).toMatchObject({ id: "req-1" });
    await mobileUnsure.clearUnsure(pantryScope(12), "req-1");
    expect(await mobileUnsure.readUnsure(pantryScope(12))).toBeNull();
    await mobileUnsure.saveUnsure(pantryScope(12), "req-2", { body, label: "500 g" });
    await mobileShopping.clearOfflineShopping();
    expect(phone.has(UNSURE_WRITES_KEY)).toBe(false);
  });
});

describe("rangement : coches en attente devenues obsolètes", () => {
  it("retire les coches des articles rangés, garde les autres", () => {
    const WEEK = "2026-12-14";
    const riz: PendingCheck = { kind: "item", week: WEEK, ingredient_id: 5, unit: "g", name: "Riz", quantity: 180, checked: true, at: "1" };
    const lait: PendingCheck = { kind: "item", week: WEEK, ingredient_id: 6, unit: "ml", name: "Lait", quantity: 1000, checked: true, at: "2" };
    const lessive: PendingCheck = { kind: "extra", week: WEEK, id: 9, name: "Lessive", checked: true, at: "3" };
    const pending = { "item:2026-12-14:5:g": riz, "item:2026-12-14:6:ml": lait, "extra:9": lessive };
    const left = withoutPutAway(pending, WEEK, [{ source: "check", ingredient_id: 5, list_unit: "g" }, { source: "extra", extra_id: 9 }]);
    expect(Object.values(left)).toEqual([lait]);
    // Autre semaine : rien n'est retiré
    expect(withoutPutAway(pending, "2026-12-21", [{ source: "check", ingredient_id: 5, list_unit: "g" }])).toHaveProperty(["item:2026-12-14:5:g"]);
  });
});
