import { addDays, format, differenceInCalendarDays, parseISO } from "date-fns";

export type Sample = {day:string; amount:number};
export type Habit = {
  id:number; name:string; unit:string; minimum:number|null; enabled:boolean; revision:number;
  weekly:number|null; source:"cooking"|"receipts"|null; days:number|null;
  wasteReduction?:number;
  stock:number; listed:number; uncertain:boolean; quantity:number;
};
export type Habits = { today:string; week:string; home:number; rows:Habit[] };

const gap = (a:string,b:string)=>differenceInCalendarDays(parseISO(a),parseISO(b));
function daily(samples:Sample[],today:string,window:number) {
  const sums = new Map<string,number>();
  for (const {day,amount} of samples) {
    const age=gap(today,day);
    if (age>=0 && age<window && amount>0) sums.set(day,(sums.get(day) ?? 0)+amount);
  }
  return [...sums].sort(([a],[b])=>a.localeCompare(b));
}

// Les tickets couvrent aussi les usages hors recettes. Ne jamais additionner les deux sources.
export function rhythm(today:string,cooked:Sample[],bought:Sample[]) {
  const orders=daily(bought,today,90);
  if (orders.length>=3) {
    const last=orders[orders.length-1][0];
    const span=gap(last,orders[0][0]);
    const interval=span/(orders.length-1);
    if (span>=14 && gap(today,last)<=Math.max(14,interval*2)) {
      // Le dernier achat ouvre un cycle encore incomplet.
      const total=orders.slice(0,-1).reduce((sum,[,n])=>sum+n,0);
      return {source:"receipts" as const,weekly:7*total/span};
    }
  }
  const meals=daily(cooked,today,28);
  if (meals.length>=3 && gap(meals[meals.length-1][0],meals[0][0])>=14)
    return {source:"cooking" as const,weekly:meals.reduce((sum,[,n])=>sum+n,0)/4};
  return {source:null,weekly:null};
}

// Même période que les cycles d’achat terminés. La cuisine est déjà nette des pertes.
export function wasteReduction(today:string,bought:Sample[],discarded:Sample[],weekly:number) {
  const orders=daily(bought,today,90);
  if (orders.length<3) return 0;
  const first=orders[0][0],last=orders[orders.length-1][0];
  const losses=daily(discarded,today,90).filter(([day])=>day>=first && day<last);
  if (losses.length<2) return 0;
  const average=7*losses.reduce((sum,[,amount])=>sum+amount,0)/gap(last,first);
  return Math.min(average,weekly/4);
}

export function estimate(input:Omit<Habit,"days"|"quantity">):Habit {
  const {minimum,weekly,enabled,stock,listed,uncertain,unit}=input;
  const target=minimum ?? ((weekly ?? 0)-(input.wasteReduction ?? 0));
  const missing=Math.max(0,target-stock-listed);
  const rounded=/^(pièces?|pieces?|unités?|oeufs?|œufs?)$/i.test(unit)
    ? Math.ceil(missing-1e-8) : Math.round(missing*1000)/1000;
  return {...input,days:weekly ? Math.floor(stock*7/weekly) : null,
    quantity:enabled && !uncertain && rounded>0 && rounded<=100000 ? rounded : 0};
}

// Projection à stock constant, avant de ranger les achats de la liste.
export function depletion(today:string,row:Pick<Habit,"uncertain"|"days"|"stock"|"enabled">) {
  if (!row.enabled || row.uncertain) return null;
  if (row.stock===0) return "Stock épuisé";
  if (row.days===null) return null;
  if (row.days===0) return "Rupture estimée aujourd’hui";
  if (row.days===1) return "Rupture estimée demain";
  if (row.days>90) return "Plus de 90 jours de stock estimés";
  return "Rupture estimée le "+format(addDays(parseISO(today),row.days),"dd/MM/yyyy");
}
