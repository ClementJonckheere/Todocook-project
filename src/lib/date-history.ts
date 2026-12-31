import { addDays, differenceInCalendarDays, format, parseISO } from "date-fns";
import type { Bill, SavedBill } from "./receipt-budget";
import { productKey } from "./receipt-links";

type Sample = { day:string; days:number; kind:"dlc"|"ddm" };
export function dateHistory(bills:SavedBill[]) {
  const history = new Map<string,Sample[]>();
  for (const bill of bills) {
    for (const obs of bill.observations ?? []) {
      const line = bill.lines[obs.index];
      if (!line || line.ingredient !== obs.ingredient || !line.food) continue;
      const days = differenceInCalendarDays(parseISO(obs.date),parseISO(bill.day));
      if (days < 0 || days > 730) continue;
      const key = productKey(bill.shop,line.label)+":"+obs.ingredient;
      const samples = history.get(key) ?? [];
      samples.push({day:bill.day,days,kind:obs.kind});
      history.set(key,samples);
    }
  }
  return history;
}

// Un relevé par jour d'achat. Ne jamais fabriquer une DLC ou une DDM.
export function dateHint(history:ReturnType<typeof dateHistory>,bill:Bill,index:number,today:string) {
  const line = bill.lines[index];
  const samples = history.get(productKey(bill.shop,line.label)+":"+line.ingredient);
  if (!samples || bill.day > today) return;
  const recent = samples.filter(s=>s.day < bill.day).sort((a,b)=>b.day.localeCompare(a.day));
  const distinct = recent.filter((s,i)=>i===0 || recent[i-1].day!==s.day).slice(0,5);
  if (distinct.length < 2 || distinct.some(s=>s.kind!==distinct[0].kind)) return;
  const durations = distinct.map(s=>s.days).sort((a,b)=>a-b);
  const days = durations[Math.floor((durations.length-1)/2)];
  if (durations.at(-1)!-durations[0] > Math.max(2,days*0.3)) return;
  const date = format(addDays(parseISO(bill.day),days),"yyyy-MM-dd");
  if (date < today) return;
  return {date,days,kind:distinct[0].kind,count:distinct.length};
}
