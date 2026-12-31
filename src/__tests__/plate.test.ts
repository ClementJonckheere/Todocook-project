import { bases, greens, makePlate, proteins, sauces } from "@/lib/plate";
import { composeDish } from "@/lib/meal-draft";

it("reconstruit toutes les assiettes à l'identique, quel que soit l'ordre de sélection", () => {
  const unique = new Set<string>();
  for (const base of bases) for (const protein of proteins) for (const sauce of sauces) {
    for (let mask = 0; mask < 2 ** greens.length; mask++) {
      const vegetables = greens.filter((_, n) => mask & (1 << n)).reverse();
      const draft = makePlate({ base, protein, sauce, vegetables });
      if (protein === "Légumes" && !mask) {
        expect(draft).toBeNull();
        continue;
      }
      expect(composeDish(draft!.name)).toEqual(draft);
      unique.add(draft!.name);
    }
  }
  expect(unique.size).toBe(1143);
});

it("reconnaît une association en français et respecte les exclusions explicites", () => {
  const draft = composeDish("pâtes au saumon avec des champignons et de la crème");
  expect(draft?.name).toBe("Pâtes · Saumon · Champignon · Crème");
  expect(draft?.ingredients).toContainEqual({ name: "Crème fraîche", quantity: 45, unit: "g" });
  expect(composeDish("pâtes au saumon sans crème")).toBeNull();
  expect(composeDish("riz poulet et saumon")).toBeNull();
});
