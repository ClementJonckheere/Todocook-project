import { latestSnapshot, parseStore, withSnapshot, type ShoppingSnapshot } from "@/lib/offline-shopping";

const snap = (week: string, savedAt: string): ShoppingSnapshot => ({ week, savedAt, items: [{ id: 1 }], extras: [], checks: [] });

describe("liste de courses hors connexion", () => {
  it("ignore un contenu illisible ou incomplet", () => {
    expect(parseStore(null)).toEqual({});
    expect(parseStore("pas du json")).toEqual({});
    expect(parseStore("[]")).toEqual({});
    const good = snap("2026-12-14", "2026-12-15T18:42:00.000Z");
    const raw = JSON.stringify({ "2026-12-14": good, "2026-12-21": { week: "2026-12-21" }, "2026-12-28": snap("2026-12-07", "2026-12-15T10:00:00.000Z") });
    expect(parseStore(raw)).toEqual({ "2026-12-14": good });
  });

  it("garde les 4 semaines enregistrées le plus récemment et retrouve la dernière", () => {
    let store = {};
    ["2026-11-16", "2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"].forEach((week, i) => {
      store = withSnapshot(store, snap(week, `2026-12-1${i}T10:00:00.000Z`));
    });
    expect(Object.keys(store).sort()).toEqual(["2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"]);
    // Recharger une semaine plus ancienne la remet en tête
    store = withSnapshot(store, snap("2026-11-23", "2026-12-16T09:00:00.000Z"));
    expect(latestSnapshot(store)?.week).toBe("2026-11-23");
    expect(latestSnapshot({})).toBeNull();
  });
});
