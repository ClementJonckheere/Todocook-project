import { readFileSync } from "fs";
import { join } from "path";
import {
  analyzeWaste, foodAmountText, formatShare, formatWeight, wasteHeadline, wastePeriodStart, wasteTips, wasteTrendText,
  type WasteEntry, type WasteRisk,
} from "@/lib/waste";

const nbsp = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
let next = 1;
const entry = (fields: Partial<WasteEntry>): WasteEntry => ({
  id: next++, date: "2026-12-14", source: "garde-manger", reason: "perime", ingredient_id: 1, recipe_id: null,
  name: "Lait", quantity: 500, unit: "ml", grams: 515, calories: 240, ...fields,
});

describe("analyse du gaspillage", () => {
  const today = "2026-12-17"; // jeudi

  it("période : du lundi de la semaine la plus ancienne à aujourd'hui", () => {
    expect(wastePeriodStart(today, 4)).toBe("2026-11-23");
    const analysis = analyzeWaste([entry({ date: "2026-11-22" }), entry({ date: "2026-12-18" })], today, 4, 0);
    expect(analysis.totals.count).toBe(0);
    expect(analysis.share).toBeNull();
    expect(analysis.weeks.map((w) => w.start)).toEqual(["2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"]);
  });

  it("regroupe par semaine, par produit et par motif", () => {
    const entries = [
      entry({ date: "2026-11-24", grams: 1030, calories: 480, quantity: 1000 }),
      entry({ date: "2026-12-15", reason: "trop" }),
      entry({ date: "2026-12-16", ingredient_id: 2, name: "Oeuf", unit: "pièce", quantity: 2, grams: 100, calories: 145, reason: "perime" }),
      entry({ date: "2026-12-16", ingredient_id: 3, name: "Yaourt marque", unit: "pièce", quantity: 3, grams: null, calories: null, reason: "abime" }),
      entry({ date: "2026-12-10", source: "plat", ingredient_id: null, recipe_id: 9, name: "Chili", quantity: 2, unit: "portion", grams: 800, calories: 900, reason: "reste" }),
    ];
    const a = analyzeWaste(entries, today, 4, 60000);
    expect(a.weeks.map((w) => w.grams)).toEqual([1030, 0, 800, 615]);
    expect(a.weeks.map((w) => w.count)).toEqual([1, 0, 1, 3]);
    expect(a.totals).toEqual({ count: 5, grams: 2445, calories: 1765, unweighed: 1 });
    expect(a.foods.map((f) => [f.name, f.count, f.grams, f.reason])).toEqual([
      ["Lait", 2, 1545, "trop"], ["Chili", 1, 800, "reste"], ["Oeuf", 1, 100, "perime"], ["Yaourt marque", 1, 0, "abime"],
    ]);
    expect(a.foods[3].unweighed).toEqual([{ quantity: 3, unit: "pièce" }]);
    expect(a.reasons.map((r) => [r.reason, r.count])).toEqual([["perime", 2], ["reste", 1], ["trop", 1], ["abime", 1]]);
    expect(a.share).toBeCloseTo(1765 / 61765, 4);
    expect(a.trend).toEqual({ recent: 1415, previous: 1030 });
  });

  it("textes : titre, poids, part, évolution, quantité d'un produit", () => {
    const a = analyzeWaste([entry({ date: "2026-12-15", grams: 1250 })], today, 4, 0);
    expect(nbsp(wasteHeadline(a, 4))).toBe("1,3 kg jetés en 4 semaines (1 fois)");
    expect(wasteHeadline(analyzeWaste([], today, 4, 0), 4)).toBe("Rien jeté depuis 4 semaines. Bravo !");
    expect(nbsp(formatWeight(850))).toBe("850 g");
    expect(nbsp(formatShare(0.034))).toBe("3,4 %");
    expect(nbsp(formatShare(0.12))).toBe("12 %");
    expect(wasteTrendText(a)).toBe("Plus jeté que les deux semaines d’avant.");
    const down = analyzeWaste([entry({ date: "2026-11-24", grams: 2000 }), entry({ date: "2026-12-15", grams: 500 })], today, 4, 0);
    expect(nbsp(wasteTrendText(down)!)).toBe("En baisse : 500 g ces deux dernières semaines, contre 2 kg avant.");
    // Un lundi, la semaine en cours n'est pas finie : 200 g chaque semaine reste « stable »
    const weekly = ["2026-11-17", "2026-11-24", "2026-12-01", "2026-12-08"].map((date) => entry({ date, grams: 200 }));
    const monday = analyzeWaste(weekly, "2026-12-14", 4, 0);
    expect(monday.trend).toEqual({ recent: 400, previous: 400 });
    expect(wasteTrendText(monday)).toBe("Stable par rapport aux deux semaines d’avant.");
    expect(nbsp(foodAmountText({ grams: 400, unweighed: [{ quantity: 2, unit: "pièce" }] }, (q, u) => `${q} ${u}s`))).toBe("400 g + 2 pièces");
  });

  it("conseils : aliment récurrent, restes de plats, motif dominant, aliments à sauver", () => {
    const risks: WasteRisk[] = [
      { id: 1, ingredient_id: 1, name: "Crème", quantity: 20, unit: "cl", expires_at: "2026-12-18", storage: "frais", expired: false },
      { id: 2, ingredient_id: 2, name: "Jambon", quantity: 4, unit: "tranche", expires_at: "2026-12-15", storage: "frais", expired: true },
    ];
    expect(wasteTips(analyzeWaste([], today, 4, 0), [])).toEqual([]);
    expect(wasteTips(analyzeWaste([], today, 4, 0), risks)).toEqual([
      "À sauver d’abord : crème. À cuisiner dans les prochains jours.",
    ]);
    const a = analyzeWaste([
      entry({ date: "2026-12-01" }), entry({ date: "2026-12-15" }),
      entry({ date: "2026-12-10", source: "plat", ingredient_id: null, recipe_id: 9, name: "Chili", unit: "portion", quantity: 1, reason: "reste" }),
    ], today, 4, 0);
    expect(wasteTips(a, [])).toEqual([
      "Lait : jeté 2 fois. Achetez un format plus petit, ou congelez-en une partie dès l’achat.",
      "Un reste de plat est parti à la poubelle : pensez au congélateur dès que vous cuisinez plus que prévu.",
      "La plupart des pertes sont des dates dépassées : placez devant ce qui expire bientôt et prévoyez-le dans le planning.",
    ]);
  });

  it("pas de motif « dominant » à égalité", () => {
    const tie = analyzeWaste([entry({ date: "2026-12-15" }), entry({ date: "2026-12-16", ingredient_id: 2, name: "Oeuf", reason: "abime" })], today, 4, 0);
    expect(wasteTips(tie, [])).toEqual([]);
  });

  it("copie mobile identique (hors en-tête)", () => {
    const strip = (text: string) => text.replace(/^\/\*\*[\s\S]*?\*\/\n/, "");
    const web = readFileSync(join(__dirname, "../lib/waste.ts"), "utf8");
    const mobile = readFileSync(join(__dirname, "../../mobile/src/lib/waste.ts"), "utf8");
    expect(strip(mobile)).toBe(strip(web));
  });
});
