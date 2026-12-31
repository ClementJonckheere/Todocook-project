import { makePlate, readPlate } from "./plate";
// Composition locale et déterministe. Seul le nom du plat retenu est envoyé,
// jamais la phrase originale ou les prénoms saisis.
export type DraftLine = { name: string; quantity: number; unit: string };
export type Draft = { name: string; ingredients: DraftLine[]; instructions: string; minutes: number };
const line = (name: string, quantity: number, unit = "g"): DraftLine => ({ name, quantity, unit });
const vegetables = [
  ["carotte", "Carotte"], ["courgette", "Courgette"], ["poivron", "Poivron rouge"],
  ["tomate", "Tomate"], ["champignon", "Champignon"], ["pomme de terre", "Pomme de terre"],
];

export function composeDish(dish: string): Draft | null {
  const text = dish.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (/\b(sans|sauf|allergie|ni|pas|vegetarien|vegan)\b/.test(text)) return null;
  const plate = readPlate(text);
  if (plate && (dish.includes(" · ") || !/\bcurry\b/.test(text) || !/\briz\b/.test(text))) return makePlate(plate);
  const veg = vegetables.filter(([token]) => new RegExp("\\b" + token.replace("pomme ", "pommes? ") + "s?\\b").test(text)).map(([,name]) => name);
  const title = veg.map(name => name.toLowerCase()).join(" et ");
  const oil = line("Huile d'olive", 5, "ml");
  const onion = line("Oignon", 35);
  const garlic = line("Ail", 3);
  const portion = (total: number) => veg.map(name => line(name, Math.round(total / veg.length)));
  if (/\bcurry\b/.test(text) && /\b(poulet|saumon|legumes?|carottes?|courgettes?|champignons?)\b/.test(text)) {
    const meat = text.includes("poulet") ? "Poulet (blanc)" : text.includes("saumon") ? "Saumon" : null;
    if (!meat && !veg.length) return null;
    const base = meat === "Poulet (blanc)" ? "Poulet" : meat ?? "Légumes";
    return {
      name: base + " au curry thaïlandais avec du riz" + (title ? " et " + title : ""),
      minutes: 30,
      ingredients: [...(meat ? [line(meat, 140)] : []), ...portion(meat ? 100 : 200), line("Riz blanc", 75),
        line("Lait de coco", 100), line("Pâte de curry rouge", 12), onion, garlic, oil],
      instructions: "Cuire le riz selon le paquet. Émincer l’oignon et l’ail, les faire revenir dans l’huile. Ajouter la pâte de curry et le lait de coco." +
        (veg.length ? " Ajouter les légumes coupés en petits dés et laisser mijoter jusqu’à ce qu’ils soient tendres." : "") +
        (meat ? " Ajouter le " + base.toLowerCase() + " en morceaux et poursuivre la cuisson jusqu’à cuisson complète à cœur." : "") + " Servir avec le riz.",
    };
  }
  if (!veg.length || /\b(poulet|saumon|boeuf|thon|lardons)\b/.test(text)) return null;
  if (/\b(veloute|soupe|potage)\b/.test(text)) return {
    name: "Soupe de " + title, minutes: 35, ingredients: [...portion(300), onion, oil],
    instructions: "Faire revenir l’oignon émincé dans l’huile. Ajouter les légumes en dés. Couvrir d’eau, laisser mijoter jusqu’à tendreté, puis mixer.",
  };
  if (/\bomelette\b/.test(text)) return {
    name: "Omelette aux légumes · " + title, minutes: 20, ingredients: [line("Oeuf", 2, "pièce"), ...portion(150), oil],
    instructions: "Couper les légumes en petits dés et les cuire dans l’huile jusqu’à tendreté. Verser les œufs battus et cuire jusqu’à ce que l’omelette soit prise.",
  };
  if (/\b(pates|riz)\b/.test(text)) {
    const rice = /\briz\b/.test(text);
    return {
      name: (rice ? "Riz" : "Pâtes") + " aux légumes · " + title, minutes: 25,
      ingredients: [line(rice ? "Riz blanc" : "Pâtes", 80), ...portion(180), garlic, oil],
      instructions: "Cuire " + (rice ? "le riz" : "les pâtes") + " selon le paquet. Faire revenir les légumes en petits dés dans l’huile avec l’ail haché. Mélanger après cuisson.",
    };
  }
  return null;
}
