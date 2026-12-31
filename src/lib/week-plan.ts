import { stockUsability, type DateType } from "./expiry";
import { outOfSeason } from "./season";

export type Slot = { date: string; meal_type: "diner" | "dejeuner" };
export type Need = { key: string; quantity: number };
export type Lot = Need & { expiry: string | null; kind: DateType };
export type Dish = { id: number; name: string; favorite: boolean; foods: string[]; needs: Need[] };
export type WeekData = {
  recipes: Dish[];
  lots: Lot[];
  booked: (Slot & { name: string })[];
};
export type Picked = Slot & { recipe: Dish; covered: number; urgent: boolean };
export const slotKey = (s: Slot) => s.date + "/" + s.meal_type;

// Les lots arrivent déjà triés par échéance. Chaque simulation possède son propre solde.
export function inventory(lots: Lot[]) {
  const stock = new Map<string, Lot[]>();
  for (const lot of lots) {
    if (!stock.has(lot.key)) stock.set(lot.key, []);
    stock.get(lot.key)!.push({ ...lot });
  }
  return stock;
}

export function take(stock: ReturnType<typeof inventory>, need: Need, date: string, portions: number, apply: boolean) {
  const amount = need.quantity * portions;
  let left = amount, urgent = false;
  for (const lot of stock.get(need.key) ?? []) {
    if (left <= 0) break;
    if (lot.quantity <= 0 || stockUsability(lot.expiry, date, lot.kind) !== "usable") continue;
    const used = Math.min(left, lot.quantity);
    if (apply) lot.quantity -= used;
    if (lot.expiry && lot.expiry >= date && Date.parse(lot.expiry) - Date.parse(date) <= 2 * 86400000) urgent = true;
    left -= used;
  }
  return { ratio: amount > 0 ? 1 - left / amount : 0, urgent };
}

const staple = /^(sel|poivre|ail|oignon|huile|beurre|eau)\b/i;
const nameKey = (name: string) => name.toLowerCase().trim();
export function generateWeek(data: WeekData, slots: Slot[], portions: number,
  fixed: Picked[] = [], previous: Picked[] = []) {
  const stock = inventory(data.lots);
  const taken = new Set(data.booked.map(slotKey));
  const used = new Set(data.booked.map(m => nameKey(m.name)));
  const frequency = new Map<string, number>();
  const result: Picked[] = [];
  const score = (recipe: Dish, date: string, apply: boolean) => {
    const lines = recipe.needs.map(n => take(stock, n, date, portions, apply));
    const urgent = lines.some(l => l.urgent);
    const covered = lines.filter(l => l.ratio >= 0.999999).length;
    const availability = lines.reduce((s,l) => s + l.ratio, 0) / lines.length;
    const repeated = recipe.foods.reduce((sum, food) => sum + (frequency.get(food) ?? 0), 0);
    const points = 50 * availability + (urgent ? 25 : 0) + (recipe.favorite ? 5 : 0) - 6 * repeated;
    return { points, urgent, covered };
  };
  const save = ({date, meal_type}: Slot, recipe: Dish) => {
    const { urgent, covered } = score(recipe, date, true);
    result.push({date, meal_type, recipe, urgent, covered});
    used.add(nameKey(recipe.name));
    for (const food of recipe.foods) if (!staple.test(food)) frequency.set(food, (frequency.get(food) ?? 0) + 1);
  };
  const ordered = [...slots].sort((a,b) => slotKey(a).localeCompare(slotKey(b)));
  // Réserver d'abord les plats épinglés pour que la relance ne les déplace pas.
  for (const slot of ordered) {
    const locked = fixed.find(f => slotKey(f) === slotKey(slot));
    if (locked && !taken.has(slotKey(slot))) {
      save(slot, locked.recipe);
      taken.add(slotKey(slot));
    }
  }
  for (const slot of ordered) {
    if (taken.has(slotKey(slot))) continue;
    const old = previous.find(p => slotKey(p) === slotKey(slot));
    let best: Dish | undefined, top = -Infinity;
    for (const recipe of data.recipes) {
      if (!recipe.needs.length || used.has(nameKey(recipe.name)) || outOfSeason(recipe.foods, slot.date).length) continue;
      const points = score(recipe, slot.date, false).points - (old?.recipe.id === recipe.id ? 10000 : 0);
      if (points > top) { top = points; best = recipe; }
    }
    if (best) save(slot, best);
  }
  return result.sort((a,b) => slotKey(a).localeCompare(slotKey(b)));
}
