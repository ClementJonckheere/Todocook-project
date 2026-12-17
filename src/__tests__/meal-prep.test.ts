import { readFileSync } from "fs";
import { join } from "path";
import { mealAtHour, prepPortions, prepState, prepSummary, limitFor, limitLabel } from "@/lib/meal-prep";

describe("plats cuisinés en avance", () => {
  it("calcule les portions restantes, prévues et libres", () => {
    const plans = [
      { planned_portions: 2, consumed_portions: 2 }, // repas d'origine, mangé
      { planned_portions: 1, consumed_portions: 0 }, // prévu demain
      { planned_portions: 1, consumed_portions: 1.5 }, // mangé un peu plus que prévu
    ];
    expect(prepPortions(6, 0, plans)).toEqual({ remaining: 2.5, reserved: 1, available: 1.5 });
    expect(prepPortions(6, 2.5, plans)).toEqual({ remaining: 0, reserved: 1, available: 0 });
    // Repas passé sans être mangé : ses portions ne sont plus réservées
    const dated = [{ planned_portions: 2, consumed_portions: 0, date: "2026-12-15" }, { planned_portions: 1, consumed_portions: 0, date: "2026-12-17" }];
    expect(prepPortions(4, 0, dated, "2026-12-17")).toEqual({ remaining: 4, reserved: 1, available: 3 });
    expect(prepPortions(4, 0, dated)).toEqual({ remaining: 4, reserved: 3, available: 1 });
  });

  it("fixe la date limite selon la conservation", () => {
    expect(limitFor("frais", "2026-12-17")).toBe("2026-12-20");
    expect(limitFor("congelateur", "2026-12-17")).toBe("2027-03-17");
  });

  it("dit jusqu'à quand finir le plat", () => {
    const today = "2026-12-17"; // jeudi
    expect(prepState({ use_by: "2026-12-16" }, today)).toBe("expired");
    expect(limitLabel({ use_by: "2026-12-16", storage: "frais" }, today)).toBe("Date dépassée");
    expect(limitLabel({ use_by: "2026-12-17", storage: "frais" }, today)).toBe("À finir aujourd’hui");
    expect(limitLabel({ use_by: "2026-12-18", storage: "frais" }, today)).toBe("À finir demain");
    expect(limitLabel({ use_by: "2026-12-20", storage: "frais" }, today)).toBe("À finir d’ici dimanche");
    expect(prepState({ use_by: "2026-12-19" }, today)).toBe("soon");
    expect(limitLabel({ use_by: "2027-03-17", storage: "congelateur" }, today)).toBe("Au congélateur jusqu’au 17 mars");
    expect(limitLabel({ use_by: "2026-12-30", storage: "frais" }, today)).toBe("À finir d’ici le 30 déc.");
  });

  it("résume les portions", () => {
    expect(prepSummary({ remaining: 4, reserved: 0 })).toBe("4 portions restantes");
    expect(prepSummary({ remaining: 3, reserved: 1 })).toBe("3 portions restantes, dont 1 prévue");
    expect(prepSummary({ remaining: 2, reserved: 2 })).toBe("2 portions restantes, toutes prévues");
    expect(prepSummary({ remaining: 1, reserved: 0 })).toBe("1 portion restante");
    expect(mealAtHour(12)).toBe("dejeuner");
    expect(mealAtHour(20)).toBe("diner");
  });

  it("copie mobile identique (hors en-tête)", () => {
    const strip = (text: string) => text.replace(/^\/\*\*[\s\S]*?\*\/\n/, "");
    const web = readFileSync(join(__dirname, "../lib/meal-prep.ts"), "utf8");
    const mobile = readFileSync(join(__dirname, "../../mobile/src/lib/meal-prep.ts"), "utf8");
    expect(strip(mobile)).toBe(strip(web));
  });
});
