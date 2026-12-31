// Fenêtres indicatives pour les produits frais en France métropolitaine.
// Les bornes sont inclusives. Une saison peut traverser le 1er janvier.
const windows: [RegExp, number, number][] = [
  [/\b(tomates?|aubergines?|courgettes?|poivrons?|haricots? verts?)\b/, 6, 9],
  [/\bconcombres?\b/, 4, 9],
  [/\basperges?\b/, 3, 6],
  [/\bpetits? pois\b/, 4, 7],
  [/\b(poireaux?|endives?)\b/, 9, 4],
  [/\b(courges?|potirons?|potimarrons?|butternuts?)\b/, 9, 2],
  [/\b(fraises?|abricots?)\b/, 5, 8],
  [/\bcerises?\b/, 5, 7],
  [/\b(melons?|pasteques?|peches?|nectarines?|framboises?)\b/, 6, 9],
];

export function outOfSeason(names: string[], date: string) {
  const month = Number(date.slice(5, 7));
  return names.filter(name => {
    const food = name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    if (/\b(conserves?|boites?|bocaux|bocal|surgeles?|surgelees?|congelees?|congeles?|sechees?|seches?|deshydr[a-z]*|sauces?|concentres?|coulis|passata|pulpe|purees?|concassees?|pelees?|confitures?|jus|sirop|poudre|ketchup)\b/.test(food)) return false;
    const window = windows.find(([pattern]) => pattern.test(food));
    if (!window) return false;
    const [, from, to] = window;
    return from <= to ? month < from || month > to : month < from && month > to;
  });
}

export const mainDish = (name: string) => !/\b(dessert|gateau|gâteau|cookies?|smoothie|pancakes?|compote|crêpes?|porridge|muffins?|gaufres?|brioche|brownie|tiramisu)\b/i.test(name);

type Choice = { id: number; name: string; foods?: string[]; is_favorite: boolean; can_share?: boolean };
export function weekIdeas<T extends Choice>(choices: T[], days: string[]) {
  const used = new Set<string>();
  const pool = choices.filter(r => r.can_share && (r.foods?.length ?? 0) >= 2 && mainDish(r.name))
    .sort((a,b) => Number(b.is_favorite) - Number(a.is_favorite) || a.id - b.id);
  return days.flatMap(date => {
    const available = pool.filter(r => !used.has(r.name) && !outOfSeason(r.foods!, date).length);
    if (!available.length) return [];
    const recipe = available.find(r => r.is_favorite) ?? available[Math.abs(Math.floor(Date.parse(date) / 86400000)) % available.length];
    used.add(recipe.name);
    return [{ date, recipe }];
  });
}
