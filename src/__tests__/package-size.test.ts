import { parsePackageSize } from "@/lib/open-food-facts";
import { describePackage, pantryAddition, parseAmount } from "@/lib/package-size";

describe("taille d'emballage Open Food Facts", () => {
  it("lit les champs normalisés et ramène tout en g ou ml", () => {
    expect(parsePackageSize({ product_quantity: 500, product_quantity_unit: "g" })).toEqual({ quantity: 500, unit: "g" });
    expect(parsePackageSize({ product_quantity: "1.5", product_quantity_unit: "kg" })).toEqual({ quantity: 1500, unit: "g" });
    expect(parsePackageSize({ product_quantity: 75, product_quantity_unit: "cl" })).toEqual({ quantity: 750, unit: "ml" });
    expect(parsePackageSize({ product_quantity: 1, product_quantity_unit: "L" })).toEqual({ quantity: 1000, unit: "ml" });
  });
  it("se rabat sur le texte libre", () => {
    expect(parsePackageSize({ quantity: "500 g" })).toEqual({ quantity: 500, unit: "g" });
    expect(parsePackageSize({ quantity: "1,5 L" })).toEqual({ quantity: 1500, unit: "ml" });
    expect(parsePackageSize({ quantity: "4 x 125 g" })).toEqual({ quantity: 500, unit: "g" });
    expect(parsePackageSize({ quantity: "33cl" })).toEqual({ quantity: 330, unit: "ml" });
  });
  it("renvoie null quand la taille est inconnue ou absurde", () => {
    expect(parsePackageSize({})).toBeNull();
    expect(parsePackageSize({ quantity: "6 œufs" })).toBeNull();
    expect(parsePackageSize({ quantity: "un paquet" })).toBeNull();
    expect(parsePackageSize({ product_quantity: 0, product_quantity_unit: "g" })).toBeNull();
    expect(parsePackageSize({ product_quantity: 500, product_quantity_unit: "pièces" })).toBeNull();
    expect(parsePackageSize({ quantity: "999 kg" })).toBeNull();
  });
});

describe("ajout au garde-manger depuis le scanner", () => {
  const paquet = { package_quantity: 500, package_unit: "g" as const };
  const inconnu = { package_quantity: null, package_unit: null };
  it("multiplie par le nombre d'emballages", () => {
    expect(describePackage(paquet)).toBe("500 g");
    expect(pantryAddition(paquet, 2)).toEqual({ quantity: 1000, unit: "g" });
    expect(pantryAddition(paquet, 0.5)).toEqual({ quantity: 250, unit: "g" });
  });
  it("prend la quantité saisie quand l'emballage est inconnu", () => {
    expect(describePackage(inconnu)).toBeNull();
    expect(pantryAddition(inconnu, 330, "ml")).toEqual({ quantity: 330, unit: "ml" });
    expect(pantryAddition(inconnu, 120)).toEqual({ quantity: 120, unit: "g" });
  });
  it("refuse une saisie vide, nulle ou trop grande", () => {
    expect(pantryAddition(paquet, NaN)).toBeNull();
    expect(pantryAddition(paquet, 0)).toBeNull();
    expect(pantryAddition(paquet, 1000)).toBeNull(); // 500 kg
  });
});

describe("parseAmount", () => {
  it("lit les milliers affichés par toLocaleString (« 1 500 ») et la virgule décimale", () => {
    expect(parseAmount((1500).toLocaleString("fr-FR"))).toBe(1500);
    expect(parseAmount("1 000,5")).toBe(1000.5);
    expect(parseAmount(" 2,5 ")).toBe(2.5);
    expect(parseAmount("abc")).toBeNaN();
  });
});
