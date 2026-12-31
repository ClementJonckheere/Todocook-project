import type { Draft, DraftLine } from "./meal-draft";

export const bases = ["Riz", "Pâtes", "Pommes de terre"] as const;
export const proteins = ["Poulet", "Saumon", "Thon", "Légumes"] as const;
export const sauces = ["Ail et huile", "Crème", "Curry coco"] as const;
export const greens = ["Carotte", "Champignon", "Courgette", "Tomate", "Poivron rouge"] as const;
export type Plate = {
  base: typeof bases[number];
  protein: typeof proteins[number];
  sauce: typeof sauces[number];
  vegetables: (typeof greens[number])[];
};

export const initialPlate: Plate = { base: "Riz", protein: "Poulet", sauce: "Ail et huile", vegetables: [] };
const food = (name: string, quantity: number, unit = "g"): DraftLine => ({ name, quantity, unit });

// L'ordre canonique ne dépend pas de l'ordre des clics. Portions pour une personne.
export function makePlate({ base, protein, sauce, vegetables }: Plate): Draft | null {
  const veg = greens.filter(v => vegetables.includes(v));
  const vegetarian = protein === "Légumes";
  if (vegetarian && !veg.length) return null;
  const potatoes = base === "Pommes de terre";
  const ingredients = [potatoes ? food("Pomme de terre", 250) :
    base === "Riz" ? food("Riz blanc", 75) : food("Pâtes", 90)];
  if (!vegetarian) ingredients.push(protein === "Thon" ? food("Thon en boîte", 110) :
    food(protein === "Poulet" ? "Poulet (blanc)" : "Saumon", 140));
  for (const v of veg) ingredients.push(food(v, Math.round((vegetarian ? 240 : 150) / veg.length)));
  ingredients.push(food("Huile d'olive", 5, "ml"), food("Ail", 3));
  if (sauce === "Crème") ingredients.push(food("Crème fraîche", 45));
  if (sauce === "Curry coco") ingredients.push(food("Lait de coco", 100), food("Pâte de curry rouge", 12));

  const steps = [potatoes ? "Couper les pommes de terre en dés et les cuire à l’eau jusqu’à tendreté. Égoutter." :
    "Cuire " + (base === "Riz" ? "le riz" : "les pâtes") + " selon le paquet."];
  if (veg.length) steps.push("Faire revenir les légumes en petits dés dans l’huile jusqu’à tendreté. Ajouter l’ail haché en fin de cuisson.");
  else steps.push("Faire revenir doucement l’ail haché dans l’huile.");
  if (protein === "Poulet" || protein === "Saumon") steps.push("Ajouter le " + protein.toLowerCase() + " en morceaux et cuire complètement à cœur.");
  if (protein === "Thon") steps.push("Incorporer le thon égoutté.");
  if (sauce === "Crème") steps.push("Ajouter la crème et réchauffer à feu doux.");
  if (sauce === "Curry coco") steps.push("Délayer la pâte de curry dans le lait de coco, verser et laisser mijoter 5 min.");
  steps.push("Mélanger avec " + (potatoes ? "les pommes de terre" : base === "Riz" ? "le riz" : "les pâtes") + " et servir.");
  return {
    name: [base, vegetarian ? "" : protein, veg.join(" et "), sauce].filter(Boolean).join(" · "),
    minutes: (potatoes || veg.length ? 30 : 20) + (sauce === "Curry coco" ? 5 : 0),
    ingredients, instructions: steps.join(" "),
  };
}

// Une demande ambiguë reste dans la recherche classique.
export function readPlate(text: string): Plate | null {
  const basesFound = bases.filter((_, i) => [/\briz\b/, /\bpates?\b/, /\bpommes? de terre\b/][i].test(text));
  const meat = proteins.slice(0, 3).filter(p => new RegExp("\\b" + p.toLowerCase() + "\\b").test(text));
  if (basesFound.length !== 1 || meat.length > 1 || /\b(boeuf|porc|lardons?|tofu|oeufs?|soupe|gratin|omelette|salade|pizza)\b/.test(text)) return null;
  const vegetables = greens.filter(v => new RegExp("\\b" + v.split(" ")[0].toLowerCase() + "s?\\b").test(text));
  return { base: basesFound[0], protein: meat[0] ?? "Légumes", vegetables,
    sauce: /\b(curry|coco)\b/.test(text) ? "Curry coco" : /\bcreme\b/.test(text) ? "Crème" : "Ail et huile" };
}
