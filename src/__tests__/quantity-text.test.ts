import { quantityText } from "@/lib/units";

describe("quantityText", () => {
  it("garde les décimales (0,25 kg n'est pas « 0 kg »)", () => {
    expect(quantityText(0.25, "kg")).toBe("0,25 kg");
    expect(quantityText(1.5, "L")).toBe("1,5 L");
    expect(quantityText(250, "g")).toBe("250 g");
    expect(quantityText(0.3333333, "kg")).toBe("0,333 kg");
  });
  it("accorde l'unité au pluriel", () => {
    expect(quantityText(3, "pièce")).toBe("3 pièces");
    expect(quantityText(1, "pièce")).toBe("1 pièce");
  });
});
