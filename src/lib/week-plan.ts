import { criteria, foodInfo, timeLimit, type Attendance, type Preferences, type Group } from "./week-preferences";
import { remainingPack, purchase } from "./purchase";
import type { MealPrep } from "./meal-prep";
import { EXPIRY_SOON_DAYS, stockUsability, type DateType } from "./expiry";
import { outOfSeason } from "./season";

export type Slot = { date: string; meal_type: "diner" | "dejeuner" };
export type Need = { key: string; quantity: number; pack?: number };
export type Lot = Need & { expiry: string | null; kind: DateType };
export type Dish = { minutes?:number|null; id: number; name: string; favorite: boolean; foods: string[]; needs: Need[] };
export type Leftover = Pick<MealPrep, "id" | "recipe_id" | "recipe_name" | "available" | "cooked_on" | "use_by"> & {shareable?:boolean};
export type WeekData = {
  preferences?:Preferences;
  attendance?:Record<string,Attendance>;
  recent?: string[];
  budget?: { paid?:number; cap: number | null; prices: Record<string,number>; bookedCost: number; incomplete: boolean };
  preps?: Leftover[];
  carry?: [string, number][];
  recipes: Dish[];
  lots: Lot[];
  booked: (Slot & { name: string; recipe_id?:number })[];
};
export type Picked = Slot & { recipe: Dish; covered: number; urgent: boolean; cost?: number; incomplete?: boolean; shared?: number; purchases?:string[]; urgentKeys?:string[]; prep?: Leftover };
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
  if (!data.attendance && (!(portions > 0) || portions > 100)) return [];
  const menu = simulate(data,slots,portions,fixed,previous,false);
  const budget = data.budget;
  const cost = (items:Picked[]) => items.reduce((sum,p)=>sum+(p.cost ?? 0),0);
  // Deux simulations au maximum. Ne pas annoncer une économie en remplaçant
  // des prix connus par des inconnus, ni en supprimant des créneaux.
  if (!budget?.cap || previous.length ||
      cost(menu)+budget.bookedCost+(budget.paid ?? 0)<=budget.cap) return menu;
  const economy = simulate(data,slots,portions,fixed,previous,true);
  if (economy.length!==menu.length || economy.some(p=>p.incomplete) ||
      economy.some((p,i)=>slotKey(p)!==slotKey(menu[i])) || cost(economy)>=cost(menu)) return menu;
  return economy;
}

function simulate(data:WeekData, slots:Slot[], portions:number, fixed:Picked[], previous:Picked[], economy:boolean,
  info = new Map(data.recipes.map(r=>[r.id,foodInfo(r.name,r.foods)]))) {
  const stock = inventory(data.lots);
  // Solde prévisionnel des achats, distinct des quantités réellement en stock.
  const carry = new Map(data.carry);
  const budget = data.budget;
  let spent = (budget?.paid ?? 0) + (budget?.bookedCost ?? 0);
  const recent = new Set(data.recent?.map(nameKey));
  const preps = (data.preps ?? []).map(p => ({ ...p })).sort((a,b) => a.use_by.localeCompare(b.use_by));
  const counts:Record<Group,number>={meat:0,fish:0,vegetarian:0};
  const count = (id:number|undefined) => {
    const group=id && info.get(id)?.group;
    if (group) counts[group]++;
  };
  for (const booked of data.booked) count(booked.recipe_id);
  const settings = (slot:Slot)=>{
    const present=data.attendance?.[slotKey(slot)];
    const amount=present?.portions ?? portions;
    const valid=amount>0 && amount<=100;
    const filter=criteria(present?.tastes ?? []);
    const limit=data.preferences && timeLimit(data.preferences.rules,slot.date);
    const allowed=(r:Dish)=>{
      const food=info.get(r.id);
      return valid && food && filter.allows(food) && (!limit || (!!r.minutes && r.minutes<=limit));
    };
    const usable=(prep:Leftover)=>valid && !filter.strict && (present?.solo!==false || prep.shareable) &&
      prep.available+1e-8>=amount && prep.cooked_on<=slot.date && slot.date<=prep.use_by;
    const bonus=(r:Dish)=>{
      const food=info.get(r.id)!;
      const goal=data.preferences?.rules.targets[food.group];
      return filter.points(food)+(goal==null ? 0 : counts[food.group]<goal ? 35 : -25);
    };
    return {amount,allowed,usable,bonus};
  };
  const reserve = (slot: Slot, prep: Leftover) => {
    prep.available -= settings(slot).amount;
    count(prep.recipe_id);
    used.add(nameKey(prep.recipe_name));
    result.push({ date: slot.date, meal_type: slot.meal_type, prep: { ...prep }, covered: 0, urgent: false,
      recipe: { id: prep.recipe_id, name: prep.recipe_name, foods: [], needs: [], favorite: false } });
    taken.add(slotKey(slot));
  };
  const taken = new Set(data.booked.map(slotKey));
  const used = new Set(data.booked.map(m => nameKey(m.name)));
  const frequency = new Map<string, number>();
  const result: Picked[] = [];
  const score = (recipe: Dish, date: string, apply: boolean, portions:number) => {
    const lines = recipe.needs.map(n => take(stock, n, date, portions, apply));
    const priorities = lines.filter(l=>l.urgent).map(l=>l.priority);
    const urgent = priorities.length>0;
    const rescue = urgent ? Math.max(...priorities)+Math.min(10,5*(priorities.length-1)) : 0;
    const covered = lines.filter(l => l.ratio >= 0.999999).length;
    const availability = lines.reduce((s,l) => s + l.ratio, 0) / lines.length;
    const repeated = recipe.foods.reduce((sum, food) => sum + (frequency.get(food) ?? 0), 0);
    const purchases:string[] = [];
    let shared = 0, cost = 0, incomplete = false;
    for (const [i, need] of recipe.needs.entries()) {
      const missing = (1 - lines[i].ratio) * portions * need.quantity;
      if (missing <= 1e-8) continue;
      const balance = carry.get(need.key) ?? 0;
      if (missing > balance + 1e-8) purchases.push(need.key);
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
    const headroom = Math.max(0,(budget?.cap ?? 0)-spent);
    const over = Math.max(0,cost-headroom);
    const penalty = !budget?.cap ? 0 : over>1e-6 ? 500+Math.min(400,over/10)+(incomplete?50:0) :
      incomplete ? 150 : Math.min(60, cost / Math.max(1,headroom) * 60);
    if (apply) spent += cost;
    const points = -penalty + Math.min(20,12*shared) + 50*availability + rescue + (recipe.favorite ? 5 : 0)
      - 6*repeated - 7*purchases.length - (recent.has(nameKey(recipe.name)) ? 18 : 0);
    const urgentKeys = apply ? recipe.needs.filter((_,i)=>lines[i].urgent).map(n=>n.key) : [];
    return { points, urgent, covered, shared, cost, incomplete, purchases, urgentKeys };
  };
  const save = ({date, meal_type}: Slot, recipe: Dish) => {
    const { urgent, covered, shared, cost, incomplete, purchases, urgentKeys } = score(recipe, date, true,settings({date,meal_type}).amount);
    count(recipe.id);
    result.push({date, meal_type, recipe, urgent, covered, shared, cost, incomplete, purchases, urgentKeys});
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
        if (prep && settings(slot).usable(prep)) reserve(slot, prep);
        continue;
      }
      if (!settings(slot).allowed(locked.recipe)) continue;
      save(slot, locked.recipe);
      taken.add(slotKey(slot));
    }
  }
  const reservedCount=result.length;
  for (const slot of ordered) {
    if (taken.has(slotKey(slot))) continue;
    const {amount,allowed,usable,bonus}=settings(slot);
    const old = previous.find(p => slotKey(p) === slotKey(slot));
    const available = preps.filter(p=>usable(p) && p.id!==old?.prep?.id);
    const rest = available.find(p=>p.use_by===slot.date || !used.has(nameKey(p.recipe_name))) ?? available[0];
    if (rest) { reserve(slot, rest); continue; }
    let best: Dish | undefined, top = -Infinity, cheapest = Infinity;
    for (const recipe of data.recipes) {
      if (!recipe.needs.length || !allowed(recipe) || used.has(nameKey(recipe.name)) || outOfSeason(recipe.foods, slot.date).length) continue;
      const candidate = score(recipe,slot.date,false,amount);
      const points = candidate.points + bonus(recipe) - (old?.recipe.id === recipe.id ? 10000 : 0);
      const price = economy ? (candidate.incomplete ? Infinity : candidate.cost) : 0;
      if (price<cheapest || (price===cheapest && points>top)) {
        cheapest=price; top=points; best=recipe;
      }
    }
    if (best) save(slot, best);
    else {
      const fallback = preps.find(p => usable(p));
      if (fallback) reserve(slot, fallback);
    }
  }
  // Après le choix des plats, recalculer les coûts dans l’ordre réel des repas.
  // Un verrou tardif ne doit pas faire compter un paquet avant son achat.
  result.sort((a,b)=>slotKey(a).localeCompare(slotKey(b)));
  if (reservedCount && reservedCount<result.length) {
    stock.clear();
    for (const [k,v] of inventory(data.lots)) stock.set(k,v);
    carry.clear();
    for (const [k,v] of data.carry ?? []) carry.set(k,v);
    for (const pick of result) {
      if (pick.prep) continue;
      const {covered,urgent,shared,cost,incomplete,purchases,urgentKeys} = score(pick.recipe,pick.date,true,settings(pick).amount);
      Object.assign(pick,{covered,urgent,shared,cost,incomplete,purchases,urgentKeys});
    }
  }
  return result;
}

// Comparer les paniers complets avec le même stock et les mêmes convives.
// Réserver les autres créneaux avant de tester le remplacement évite de
// promettre des économies sur un paquet qui reste nécessaire ailleurs.
export function cheaperMeal(data:WeekData,picks:Picked[],key:string,portions:number) {
  const original=picks.find(p=>slotKey(p)===key);
  if (!data.budget || !original || original.prep || picks.some(p=>p.incomplete)) return;
  const fixed=picks.filter(p=>slotKey(p)!==key);
  const options={...data,recipes:data.recipes.filter(r=>r.id!==original.recipe.id)};
  const next=simulate(options,picks,portions,fixed,[],true);
  const replacement=next.find(p=>slotKey(p)===key);
  if (!replacement || next.length!==picks.length || next.some(p=>p.incomplete)) return;
  const total=(menu:Picked[])=>Math.round(menu.reduce((sum,p)=>sum+(p.cost??0),0));
  const saving=total(picks)-total(next);
  if(saving>0) return {next,replacement,saving};
}

function basket(menu:Picked[], data:WeekData) {
  const keys=new Set(menu.flatMap(p=>p.purchases ?? []));
  const urgent=new Set(menu.flatMap(p=>p.urgentKeys ?? []));
  const uses=new Map<string,number>();
  for (const p of menu) for (const n of p.recipe.needs) {
    if (keys.has(n.key)) uses.set(n.key,(uses.get(n.key) ?? 0)+1);
  }
  const singles=[...uses.values()].filter(n=>n===1).length;
  const cost=Math.round((data.budget?.bookedCost ?? 0)+menu.reduce((sum,p)=>sum+(p.cost ?? 0),0));
  const partial=!data.budget || data.budget.incomplete || menu.some(p=>p.incomplete);
  return {keys,urgent,singles,cost,partial};
}

// Recherche locale à la demande. Les propositions restent modifiables avant validation.
export function optimizeWeek(data:WeekData,picks:Picked[],portions:number,locked:string[]) {
  const info=new Map(data.recipes.map(r=>[r.id,foodInfo(r.name,r.foods)]));
  const recent=new Set(data.recent?.map(nameKey));
  const initial=basket(picks,data);
  let current=initial, next=picks;
  for (const original of picks) {
    const key=slotKey(original);
    if (locked.includes(key) || original.prep) continue;
    const present=data.attendance?.[key];
    const filter=criteria(present?.tastes ?? []);
    const limit=data.preferences && timeLimit(data.preferences.rules,original.date);
    const old=info.get(original.recipe.id);
    if (!old) continue;
    const names=new Set([...data.booked.map(b=>nameKey(b.name)),...next.map(p=>nameKey(p.recipe.name))]);
    const pool=data.recipes.filter(r=>{
      const food=info.get(r.id)!;
      if (!r.needs.length || names.has(nameKey(r.name)) || recent.has(nameKey(r.name)) ||
          (limit && (!r.minutes || r.minutes>limit)) || !filter.allows(food) ||
          filter.points(food)<filter.points(old) || outOfSeason(r.foods,original.date).length) return false;
      const goals=data.preferences?.rules.targets;
      return food.group===old.group || (goals?.[food.group]==null && goals?.[old.group]==null);
    });
    // Borner les simulations complètes sur mobile. Sélectionner des plats qui réemploient
    // les courses, puis des plats peu coûteux et ceux utilisant les lots proches de leur date.
    const stock=inventory(data.lots);
    const ranked=pool.map(recipe=>{
      let extra=0, cost=0, priority=0;
      for (const n of recipe.needs) {
        const amount=present?.portions ?? portions;
        const line=take(stock,n,original.date,amount,false);
        priority+=line.priority;
        const missing=(1-line.ratio)*amount*n.quantity;
        if (missing<=1e-8) continue;
        if (!current.keys.has(n.key)) extra++;
        const price=data.budget?.prices[n.key];
        cost+=price ? price*(purchase(missing,n.pack)?.quantity ?? missing) : Infinity;
      }
      return {recipe,extra,cost,priority};
    });
    const candidates=new Set([
      ...ranked.sort((a,b)=>a.extra-b.extra || b.priority-a.priority).slice(0,5),
      ...ranked.sort((a,b)=>a.cost-b.cost).slice(0,5),
      ...ranked.sort((a,b)=>b.priority-a.priority).slice(0,3),
    ]);
    const base=next;
    for (const {recipe} of candidates) {
      const proposed=base.map(p=>slotKey(p)===key ? {...p,recipe} : p);
      // Tous les créneaux sont fixés pour rejouer exactement le panier dans l'ordre des dates.
      const trial=simulate(data,proposed,portions,proposed,[],false,info);
      if (trial.length!==base.length || trial.some((p,i)=>slotKey(p)!==slotKey(base[i]) ||
          p.recipe.id!==proposed[i].recipe.id || p.prep?.id!==base[i].prep?.id)) continue;
      const after=basket(trial,data);
      if (after.cost>current.cost || after.keys.size>current.keys.size || after.singles>current.singles ||
          [...current.urgent].some(k=>!after.urgent.has(k)) || (!current.partial && after.partial)) continue;
      if ((after.partial || current.partial) &&
          [...after.keys].some(k=>!data.budget?.prices[k] && !current.keys.has(k))) continue;
      const cheaper=!after.partial && !current.partial && after.cost<current.cost;
      if (!cheaper && after.keys.size===current.keys.size && after.singles===current.singles &&
          after.urgent.size===current.urgent.size) continue;
      current=after;
      next=trial;
    }
  }
  if (next===picks) return null;
  return {next, before:initial, after:current,
    saving:initial.partial || current.partial ? null : initial.cost-current.cost};
}
