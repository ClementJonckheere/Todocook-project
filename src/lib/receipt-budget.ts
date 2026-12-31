import { isMatch } from "date-fns";

export type Entry = { label: string; count: number; cents: number; food: boolean; ingredient?: number; amount?: number; unit?: string };
export type Bill = { shop: string; day: string; time: string; total: number; articles: number; lines: Entry[] };
export type SavedBill = Bill & { id: number; revision: number; stored_lines: number[]; observations?: {index:number;ingredient:number;date:string;kind:"dlc"|"ddm"}[] };
export type PriorStorage = {week:string; ingredient:number; version:number; quantity:number; unit:string};
export type Budget = { previous:PriorStorage[]; home: number; limit: number | null; bills: SavedBill[] };
export const euros = (cents: number) => (cents / 100).toLocaleString("fr-FR", { style: "currency", currency: "EUR" });
export const foodTotal = (bill: Bill) => bill.lines.reduce((sum,l) => sum + (l.food ? l.cents : 0), 0);
export const billKey = (b: Bill) => [b.shop.trim().toUpperCase(), b.day, b.time, b.total].join("|");
export const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
const months = "janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre".split(" ");
const cents = (s: string) => Number(s.replace(/[.,]/,""));
const two = (n: number) => String(n).padStart(2,"0");
export function balanced(b: Bill) {
  return b.lines.reduce((n,l) => n+l.count,0) === b.articles && b.lines.reduce((n,l) => n+l.cents,0) === b.total;
}

// Unité vendue et contenu du paquet sont deux mesures différentes.
export function readLine(line: string): Entry | null {
  // L’OCR peut fusionner le multiplicateur et le prix. Exiger une décomposition unique qui reproduit le montant.
  line = line.replace(/\s(\d{2,5})([.,]\d{2})\s+(\d+[.,]\d{2})\s*$/, (original, digits: string, fraction: string, sum: string) => {
    const choices = [];
    for (let i=1;i<digits.length;i++) {
      const n = Number(digits.slice(0,i)), price = digits.slice(i)+fraction;
      if (n > 1 && n <= 999 && n*cents(price) === cents(sum)) choices.push(" "+n+"*"+price+" "+sum);
    }
    return choices.length === 1 ? choices[0] : original;
  });
  const match = line.trim().match(/^\*?\s*(.+?)\s+(?:(\d{1,3})\s*[*×xX+]\s*(\d{1,5}[.,]\d{2})\s+)?(\d{1,6}[.,]\d{2})\s*€?$/);
  if (!match) return null;
  const label = match[1].replace(/[.\s]+$/,"").trim();
  const count = Number(match[2] ?? 1), total = cents(match[4]);
  if (!/[a-zÀ-ÿ]/i.test(label) || /\d{8}|carte|paiement|ticket|waao|bancaire|compte|tva|fid[eé]lit[eé]/i.test(label) ||
    !count || (match[3] && count * cents(match[3]) !== total)) return null;
  return { label, count, cents: total, food: !/\b(film aluminium|less(?:ive)?|adouc|soupline|javel|essuie tout|liquide vaiss)/.test(plain(label)) };
}

export function parseBills(text: string) {
  const rows = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const receipts: Bill[] = [];
  let duplicates = 0, unreadable = 0;
  const seen = new Set<string>();
  for (let i=0; i<rows.length; i++) {
    if (!/^caisse\s*:?\s*\d+.*ticket/i.test(rows[i])) continue;
    const header = rows.slice(Math.max(0,i-18), i);
    const shop = header.slice().reverse().find(s => /^(auchan|carrefour|intermarche|e\.?\s*leclerc|lidl|aldi|super u|monoprix)\b/i.test(plain(s)));
    const date = plain(header.join(" ")).match(/\ble (\d{1,2}) ([a-z]+) (\d{4}) a (\d{2}:\d{2}:\d{2})/);
    const body = rows.slice(i+1,i+505);
    const end = body.findIndex(s => /^(total\b|tva|caisse|reçu|votre compte|carte bancaire)/i.test(s));
    const total = body[end]?.match(/^total\s+(\d{1,6}[.,]\d{2})\s*(?:€|eur|e)?$/i);
    const articles = body.slice(end+1,end+25).join("\n").match(/^(\d+)\s+articles?\b/im);
    if (!shop || !date || !total || !articles) { unreadable++; continue; }
    const day = date[3]+"-"+two(months.indexOf(date[2])+1)+"-"+two(+date[1]);
    if (!isMatch(day,"yyyy-MM-dd") || !isMatch(date[4],"HH:mm:ss")) { unreadable++; continue; }
    const lines = body.slice(0,end).map(readLine).filter((l): l is Entry => !!l);
    const bill = { shop: shop.toUpperCase().replace(/\s+/g," "), day, time: date[4], total:cents(total[1]), articles:+articles[1], lines };
    if (seen.has(billKey(bill))) { duplicates++; continue; }
    if (balanced(bill)) seen.add(billKey(bill));
    receipts.push(bill);
  }
  return { receipts, duplicates, unreadable };
}

export function measure(label: string, unit: string) {
  const part = label.match(/\b(\d+(?:[.,]\d+)?)\s*(kg|g|l|cl|ml)\b/i);
  if (!part) return;
  const size = Number(part[1].replace(",","."));
  const u = part[2].toLowerCase();
  if (unit === "g" && ["kg","g"].includes(u)) return size * (u === "kg" ? 1000 : 1);
  if (unit === "ml" && ["ml","cl","l"].includes(u)) return size * (u === "l" ? 1000 : u === "cl" ? 10 : 1);
}

export type CheckoutSummary = {
  id: number;
  week: string;
  stored: number;
  remaining: {name:string; quantity:number|null; unit:string|null; checked?:boolean}[];
  surplus: {name:string; quantity:number; unit:string}[];
};
