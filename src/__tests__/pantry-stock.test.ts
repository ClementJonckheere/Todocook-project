import { freshStockLine, stockSettled } from "@/lib/pantry-stock";

describe("freshStockLine", () => {
  const items = [
    { ingredient_id: 7, quantity: "300", unit: "g", storage: "congele" },
    { ingredient_id: 7, quantity: "120", unit: "g", storage: "frais" },
    { ingredient_id: 8, quantity: 0, unit: "g" },
  ];

  it("trouve la ligne au frais avec du stock", () => {
    expect(freshStockLine(items, 7)).toEqual({ quantity: 120, unit: "g" });
  });

  it("renvoie null si l'aliment n'est pas en stock", () => {
    expect(freshStockLine(items, 8)).toBeNull();
    expect(freshStockLine(items, 9)).toBeNull();
  });

  it("refuse une réponse illisible au lieu de conclure « pas en stock »", () => {
    expect(() => freshStockLine({ error: "panne" }, 7)).toThrow();
    expect(() => freshStockLine(null, 7)).toThrow();
  });
});

describe("stockSettled", () => {
  it("attend la lecture du stock", () => {
    expect(stockSettled({ status: "loading" }, false)).toBe(false);
    expect(stockSettled({ status: "loading" }, true)).toBe(false);
  });

  it("exige un choix explicite quand le stock est impossible à vérifier", () => {
    expect(stockSettled({ status: "error" }, false)).toBe(false);
    expect(stockSettled({ status: "error" }, true)).toBe(true);
  });

  it("laisse passer une fois le stock connu", () => {
    expect(stockSettled({ status: "ready", line: null }, false)).toBe(true);
  });
});
