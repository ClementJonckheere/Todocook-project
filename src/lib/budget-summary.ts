import { addDays, endOfMonth, format, parseISO, startOfMonth, startOfWeek } from "date-fns";
import { purchase } from "./purchase";

export type Period = "week" | "month";
export function periodBounds(day:string,period:Period) {
  const d=parseISO(day);
  const from=period==="month"?startOfMonth(d):startOfWeek(d,{weekStartsOn:1});
  const end=period==="month"?endOfMonth(d):addDays(from,6);
  return {start:format(from,"yyyy-MM-dd"),end:format(end,"yyyy-MM-dd")};
}
export type PriceRow={
  shop:string; day:string; label:string; ingredient:string|null;
  unit:string; cents:number; previous:number|null; previous_day:string|null;
};
export function displayPrice(row:PriceRow) {
  const factor=row.unit==="g" || row.unit==="ml" ? 1000 : 1;
  const unit=row.unit==="g"?"kg":row.unit==="ml"?"L":row.unit;
  const current=Math.round(row.cents*factor);
  const previous=row.previous===null?null:Math.round(row.previous*factor);
  const change=previous && row.previous && row.unit!=="article" ?
    Math.round((row.cents/row.previous-1)*1000)/10 : null;
  return {current,previous,unit,change};
}

type Missing={id:number;name:string;unit:string;to_buy:number;pack_size?:number};
export function forecast(needs:Missing[],prices:Record<string,number>) {
  const lines=needs.map(n=>{
    const quantity=purchase(n.to_buy,n.pack_size)?.quantity ?? n.to_buy;
    const rate=prices[n.id+":"+n.unit];
    return {name:n.name,unit:n.unit,quantity,cents:rate?rate*quantity:null};
  });
  return {lines,missing:lines.filter(l=>l.cents===null).length,
    cents:Math.round(lines.reduce((sum,l)=>sum+(l.cents??0),0))};
}
export type Summary={
  home:number;start:string;end:string;period:Period;limit:number|null;
  shops:{shop:string;cents:number;tickets:number}[];
  paid:number;prices:PriceRow[];waste:{cents:number;priced:number;missing:number};
  forecast:ReturnType<typeof forecast>|null;
};
