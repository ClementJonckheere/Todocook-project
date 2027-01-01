import type { Diners } from "./family-meal";

export type Tastes = {
  likes:string; dislikes:string; exclude:string;
  diet:"all"|"vegetarian"|"noMeat"|"noPork";
};
export const neutral:Tastes = {likes:"",dislikes:"",exclude:"",diet:"all"};
export const groups = ["meat","fish","vegetarian"] as const;
export type Group = typeof groups[number];
export const groupNames = {meat:"Viande",fish:"Poisson et fruits de mer",vegetarian:"Végétarien"};
export type Rules = { minutes:number[]; targets:Record<Group,number|null>; guests:Tastes };
export const defaults:Rules = {minutes:[0,0,0,0,0,0,0],targets:{meat:null,fish:null,vegetarian:null},guests:neutral};
export type Preferences = {home:number;revision:number;rules:Rules; people:Record<string,Tastes>};
export type Attendance = {portions:number;solo:boolean;tastes:Tastes[]};
export function participants(prefs:Preferences, people:Diners) {
  return [
    ...people.members.map(m=>prefs.people["m"+m.id]),
    ...people.profiles.map(p=>prefs.people["p"+p.id]),
    ...(people.guests ? [prefs.rules.guests] : []),
  ].filter((v):v is Tastes=>!!v);
}
const normalize = (s:string)=>s.toLowerCase().replace(/œ/g,"oe").normalize("NFD")
  .replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g," ").trim().replace(/\b([a-z]{3,})s\b/g,"$1");
const terms = (s:string)=>s.split(/[,;\n]/).map(normalize).filter(Boolean);
const pork = /\b(porc|cochon|lardon|jambon|bacon|chorizo|pancetta|saucisson|saucisse|saindoux|andouillette)\b/;
const meat = /\b(boeuf|veau|viande|volaille|poulet|poule|dinde|canard|steak|agneau|mouton|lapin|merguez|gibier|boudin|bacon|foie gra|magret|caille|pintade|chapon|oie|rillettes?|entrecote|bavette|roti|chipolata|paupiette|charcuterie|gelatine|escalope|filet mignon)\b/;
const fish = /\b(poisson|thon|saumon|cabillaud|colin|merlu|sardine|anchois|anchoi|maquereau|crevette|moule|huitre|crabe|surimi|truite|lieu noir|fruits? de mer|calamar|coquillage|saint jacque|haddock|morue|dorade|bar|hareng|lotte|sole|raie|merlan|bonite|langouste|homard|gamba|seiche|poulpe|hoki|sandre|fletan|tilapia)\b/;
export type FoodInfo = {group:Group; text:string; pork:boolean; meat:boolean; fish:boolean};
export function foodInfo(title:string,foods:string[]):FoodInfo {
  const text = " "+[title,...foods].map(normalize).join(" | ")+" ";
  const hasMeat = pork.test(text) || meat.test(text);
  return {text,meat:hasMeat,pork:pork.test(text),fish:fish.test(text),group:hasMeat?"meat":fish.test(text)?"fish":"vegetarian"};
}
const families:Record<string,string[]> = {
  cacahuete:["arachide","cacahouete"], cacahouete:["arachide","cacahuete"],
  arachide:["cacahuete","cacahouete"], lait:["beurre","creme","fromage","yaourt","mozzarella","parmesan","emmental","lactose","chevre","feta"],
  gluten:["ble","farine","orge","seigle","semoule","pain","pate","spaghetti","penne","boulgour"],
  "fruit a coque":["noix","noisette","amande","pistache","pecan","cajou","macadamia"],
  oeuf:["mayonnaise"], soja:["tofu","tempeh"], sesame:["tahini"],
};
export function criteria(tastes:Tastes[]) {
  const people = tastes.map(t=>({...t,yes:terms(t.likes),no:terms(t.dislikes),banned:terms(t.exclude)}));
  const strict = people.some(p=>p.diet!=="all" || p.banned.length>0);
  const match = (info:FoodInfo,key:string)=>info.text.includes(" "+key+" ");
  const allows = (info:FoodInfo)=>people.every(p=>
    !(p.diet==="vegetarian" && (info.meat||info.fish)) && !(p.diet==="noMeat" && info.meat) &&
    !(p.diet==="noPork" && info.pork) &&
    !p.banned.some(k=>match(info,k) || (Object.prototype.hasOwnProperty.call(families,k) && families[k].some(alias=>match(info,alias))) ||
      (k==="poisson" && info.fish) || (k==="viande" && info.meat) || (k==="porc" && info.pork)));
  const points = (info:FoodInfo)=>people.reduce((n,p)=>n+(p.yes.some(k=>match(info,k))?14:0)-(p.no.some(k=>match(info,k))?32:0),0);
  return {strict,allows,points};
}
export function timeLimit(rules:Rules,date:string) {
  return rules.minutes[(new Date(date+"T00:00:00Z").getUTCDay()+6)%7];
}
