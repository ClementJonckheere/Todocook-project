import { compareExpiry, expiryInfo, expiryShortcuts } from "@/lib/expiry";

describe("dates de péremption", () => {
  const today = "2026-03-10";
  it("qualifie chaque situation", () => {
    expect(expiryInfo(null, today)).toEqual({ status: "none", days: null, label: "" });
    expect(expiryInfo("2026-03-07", today)).toMatchObject({ status: "expired", days: -3, label: "Périmé depuis 3 jours" });
    expect(expiryInfo("2026-03-09", today).label).toBe("Périmé depuis hier");
    expect(expiryInfo("2026-03-10", today)).toMatchObject({ status: "soon", label: "Expire aujourd'hui" });
    expect(expiryInfo("2026-03-11", today).label).toBe("Expire demain");
    expect(expiryInfo("2026-03-13", today)).toMatchObject({ status: "soon", days: 3 });
    expect(expiryInfo("2026-03-14", today)).toMatchObject({ status: "ok", label: "À consommer avant le 14/03/2026" });
  });
  it("compte en jours calendaires, sans effet du changement d'heure", () => {
    expect(expiryInfo("2026-03-30", "2026-03-28").days).toBe(2); // passage à l'heure d'été le 29 mars
  });
  it("trie les dates proches en premier et les aliments sans date à la fin", () => {
    expect([null, "2026-04-01", "2026-03-12"].sort(compareExpiry)).toEqual(["2026-03-12", "2026-04-01", null]);
  });
  it("propose des raccourcis", () => {
    expect(expiryShortcuts("2026-01-31").map((s) => s.date)).toEqual(["2026-02-03", "2026-02-07", "2026-02-28"]);
  });
});

import { freshness } from "@/lib/expiry";

describe("fraîcheur selon le type de date", () => {
  const today = "2026-12-02";
  it("date dépassée : DLC interdite, DDM tolérée, type inconnu à vérifier", () => {
    expect(freshness("2026-11-30", today, "dlc")).toMatchObject({ tone: "danger", canFreeze: false, label: "Date limite dépassée" });
    expect(freshness("2026-11-30", today, "dlc").message).toContain("depuis 2 jours");
    expect(freshness("2026-11-30", today, "ddm")).toMatchObject({ tone: "ok", canFreeze: true, label: "Date de préférence dépassée" });
    expect(freshness("2026-12-01", today, null)).toMatchObject({ tone: "warning", canFreeze: false, label: "Date dépassée · à vérifier" });
    expect(freshness("2026-12-01", today, null).message).toContain("depuis hier");
  });
  it("date à venir ou absente : congelable", () => {
    expect(freshness("2026-12-03", today, "dlc")).toMatchObject({ tone: "warning", canFreeze: true, label: "Expire demain" });
    expect(freshness("2027-01-15", today, null)).toMatchObject({ tone: "ok", canFreeze: true });
    expect(freshness(null, today, null)).toMatchObject({ label: "", canFreeze: true });
  });
});
