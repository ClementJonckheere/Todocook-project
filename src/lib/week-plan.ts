import { remainingPack, purchase } from "./purchase";
import type { MealPrep } from "./meal-prep";
import { EXPIRY_SOON_DAYS, stockUsability, type DateType } from "./expiry";
import { outOfSeason } from "./season";

export type Slot = { date: string; meal_type: "diner" | "dejeuner" };
export type Need = { key: string; quantity: number; pack?: number };
export type Lot = Need & { expiry: string | null; kind: DateType };
export type Dish = { id: number; name: string; favorite: boolean; foods: string[]; needs: Need[] };
export type Leftover = Pick<MealPrep, "id" | "recipe_id" | "recipe_name" | "available" | "cooked_on" | "use_by">;
export type WeekData = {
  budget?: { cap: number | null; prices: Record<string,number>; bookedCost: number; incomplete: boolean };
  preps?: Leftover[];
  carry?: [string, number][];
  recipes: Dish[];
  lots: Lot[];
  booked: (Slot & { name: string })[];
};
export type Picked = Slot & { recipe: Dish; covered: number; urgent: boolean; cost?: number; incomplete?: boolean; shared?: number; prep?: Leftover };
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
  let left = amount, priority = 0;
  for (const lot of stock.get(need.key) ?? []) {
    if (left <= 0) break;
    if (lot.quantity <= 0 || stockUsability(lot.expiry, date, lot.kind) !== "usable") continue;
    const used = Math.min(left, lot.quantity);
    if (apply) lot.quantity -= used;
    if (used > 0 && lot.expiry && lot.expiry >= date) {
      const days = (Date.parse(lot.expiry) - Date.parse(date)) / 86400000;
      if (days <= EXPIRY_SOON_DAYS) priority = Math.max(priority, 16 + (EXPIRY_SOON_DAYS-days)*6 + (lot.kind==="dlc" ? 5 : 0));
    }
    left -= used;
  }
  return { ratio: amount > 0 ? 1 - left / amount : 0, urgent:priority>0, priority };
}

const staple = /^(sel|poivre|ail|oignon|huile|beurre|eau)\b/i;
const nameKey = (name: string) => name.toLowerCase().trim();
export function generateWeek(data: WeekData, slots: Slot[], portions: number,
  fixed: Picked[] = [], previous: Picked[] = []) {
  const stock = inventory(data.lots);
  // Solde prévisionnel des achats, distinct des quantités réellement en stock.
  const carry = new Map(data.carry);
  const budget = data.budget;
  let spent = budget?.bookedCost ?? 0;
  const preps = (data.preps ?? []).map(p => ({ ...p })).sort((a,b) => a.use_by.localeCompare(b.use_by));
  const usable = (prep: Leftover, date: string) => portions > 0 && prep.available + 1e-8 >= portions &&
    prep.cooked_on <= date && date <= prep.use_by;
  const reserve = (slot: Slot, prep: Leftover) => {
    prep.available -= portions;
    used.add(nameKey(prep.recipe_name));
    result.push({ date: slot.date, meal_type: slot.meal_type, prep: { ...prep }, covered: 0, urgent: false,
      recipe: { id: prep.recipe_id, name: prep.recipe_name, foods: [], needs: [], favorite: false } });
    taken.add(slotKey(slot));
  };
  const taken = new Set(data.booked.map(slotKey));
  const used = new Set(data.booked.map(m => nameKey(m.name)));
  const frequency = new Map<string, number>();
  const result: Picked[] = [];
  const score = (recipe: Dish, date: string, apply: boolean) => {
    const lines = recipe.needs.map(n => take(stock, n, date, portions, apply));
    const priorities = lines.filter(l=>l.urgent).map(l=>l.priority);
    const urgent = priorities.length>0;
    const rescue = urgent ? Math.max(...priorities)+Math.min(10,5*(priorities.length-1)) : 0;
    const covered = lines.filter(l => l.ratio >= 0.999999).length;
    const availability = lines.reduce((s,l) => s + l.ratio, 0) / lines.length;
    const repeated = recipe.foods.reduce((sum, food) => sum + (frequency.get(food) ?? 0), 0);
    let shared = 0, cost = 0, incomplete = false;
    for (const [i, need] of recipe.needs.entries()) {
      const missing = (1 - lines[i].ratio) * portions * need.quantity;
      if (missing <= 1e-8) continue;
      const balance = carry.get(need.key) ?? 0;
      if (missing > balance + 1e-8 && budget) {
        const amount = missing - balance;
        const price = budget.prices[need.key];
        if (price) cost += (purchase(amount, need.pack)?.quantity ?? amount) * price;
        else incomplete = true;
      }
      if (!need.pack) continue;
      if (balance > 1e-8 && balance + 1e-8 >= missing) shared++;
      if (apply) carry.set(need.key, remainingPack(balance, missing, need.pack));
    }
    // L'objectif reste indicatif. Une recette entièrement chiffrée dans le budget
    // prime sur les estimations partielles, puis sur les dépassements connus.
    const penalty = !budget?.cap ? 0 : spent + cost > budget.cap + 1e-6 ? 500 : incomplete ? 150 :
      Math.min(50, cost / budget.cap * 100);
    if (apply) spent += cost;
    const points = -penalty + Math.min(20, 12 * shared) + 50 * availability + rescue + (recipe.favorite ? 5 : 0) - 6 * repeated;
    return { points, urgent, covered, shared, cost, incomplete };
  };
  const save = ({date, meal_type}: Slot, recipe: Dish) => {
    const { urgent, covered, shared, cost, incomplete } = score(recipe, date, true);
    result.push({date, meal_type, recipe, urgent, covered, shared, cost, incomplete});
    used.add(nameKey(recipe.name));
    for (const food of recipe.foods) if (!staple.test(food)) frequency.set(food, (frequency.get(food) ?? 0) + 1);
  };
  const ordered = [...slots].sort((a,b) => slotKey(a).localeCompare(slotKey(b)));
  // Réserver d'abord les plats épinglés pour que la relance ne les déplace pas.
  for (const slot of ordered) {
    const locked = fixed.find(f => slotKey(f) === slotKey(slot));
    if (locked && !taken.has(slotKey(slot))) {
      if (locked.prep) {
        const prep = preps.find(p => p.id === locked.prep!.id);
        if (prep && usable(prep, slot.date)) reserve(slot, prep);
        continue;
      }
      save(slot, locked.recipe);
      taken.add(slotKey(slot));
    }
  }
  for (const slot of ordered) {
    if (taken.has(slotKey(slot))) continue;
    const old = previous.find(p => slotKey(p) === slotKey(slot));
    const rest = preps.find(p => usable(p, slot.date) && p.id !== old?.prep?.id);
    if (rest) { reserve(slot, rest); continue; }
    let best: Dish | undefined, top = -Infinity;
    for (const recipe of data.recipes) {
      if (!recipe.needs.length || used.has(nameKey(recipe.name)) || outOfSeason(recipe.foods, slot.date).length) continue;
      const points = score(recipe, slot.date, false).points - (old?.recipe.id === recipe.id ? 10000 : 0);
      if (points > top) { top = points; best = recipe; }
    }
    if (best) save(slot, best);
    else {
      const fallback = preps.find(p => usable(p, slot.date));
      if (fallback) reserve(slot, fallback);
    }
  }
  return result.sort((a,b) => slotKey(a).localeCompare(slotKey(b)));
}
