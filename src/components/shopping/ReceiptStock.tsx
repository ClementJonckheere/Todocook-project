"use client";
import { useState } from "react";
import { format, parseISO, startOfWeek } from "date-fns";
import { dateHint, type dateHistory } from "@/lib/date-history";
import Link from "next/link";
import type { SavedBill, PriorStorage } from "@/lib/receipt-budget";
import type { CatalogItem } from "@/lib/receipt-links";

type Choice = { decision?:string; skip?: boolean; amount?: string; storage?: string; date?: string; type?: string };

export function ReceiptStock({bill, catalog, busy, write, previous, synced, dates, today}: {
  today:string;
  dates:ReturnType<typeof dateHistory>;
  previous:PriorStorage[]; synced?:string; bill: SavedBill; catalog: Map<number,CatalogItem>; busy:boolean; write:(payload:object)=>Promise<void>;
}) {
  const [choices,setChoices] = useState<Record<number,Choice>>({});
  const [open,setOpen] = useState(false);
  const [day,setDay] = useState(today);
  const week = format(startOfWeek(parseISO(day),{weekStartsOn:1}),"yyyy-MM-dd");
  const rows = bill.lines.flatMap((line,index)=>{
    const item = line.ingredient && catalog.get(line.ingredient);
    if (!line.food || !item || item.unit !== line.unit || !line.amount || bill.stored_lines.includes(index)) return [];
    const prior = open && previous.find(p=>p.ingredient===item.id && p.week===week);
    return [{index,item,prior,label:line.label,max:line.amount}];
  });
  const selected = rows.filter(r=>!choices[r.index]?.skip);
  const decided = selected.every(r=>!r.prior || [r.prior.version+"-same",r.prior.version+"-new"].includes(choices[r.index]?.decision ?? ""));
  const items = selected.map(({index,max,prior})=>{
    const c = choices[index];
    return {index, prior:prior ? {version:prior.version,already:c?.decision===prior.version+"-same"} : undefined,
      quantity:prior && c?.decision===prior.version+"-same" ? Math.min(max,100000) : Number(c?.amount?.replace(",",".") ?? max), storage:c?.storage ?? "frais",
      expires_at:c?.date || null, date_type:c?.date && c.type || null};
  });
  const valid = items.every(i=>i.prior?.already || (i.quantity>0 && i.quantity<=Math.min(100000,bill.lines[i.index].amount!)));
  const field = "block w-full min-w-0 rounded-xl border bg-transparent p-2 text-base";
  return <div className="my-2 text-sm">
    {synced && <Link className="block py-3 font-semibold underline" href={"/liste-courses?semaine="+synced}>
      Voir les courses restantes du {format(parseISO(synced),"dd/MM/yyyy")}
    </Link>}
    {!!bill.stored_lines.length && <p role="status">{bill.stored_lines.length} ligne(s) traitée(s). Les modifications du ticket ne changent pas le stock.</p>}
    {rows.length ? <details onToggle={e=>setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer py-3 font-semibold">Ranger au garde-manger · {rows.length} ligne(s)</summary>
      {open && <fieldset disabled={busy} className="min-w-0 space-y-3">
        <label className="block">Liste de la semaine du {format(parseISO(week),"dd/MM/yyyy")}
          <input type="date" className={field} value={day} onChange={e=>{if(e.target.value) setDay(e.target.value);}}/>
        </label>
        <p>Les repas sont prioritaires. Le surplus réduit les ajouts manuels du catalogue. Décochez les achats déjà ajoutés autrement. Même avec une quantité réduite, la ligne sera marquée comme rangée.</p>
        {rows.map(({index,item,label,max,prior})=>{
          const c = choices[index] ?? {};
          const hint = c.storage !== "congelateur" && !c.date && dateHint(dates,bill,index,today);
          const update = (patch:Choice)=>setChoices(old=>({...old,[index]:{...old[index],...patch}}));
          return <div key={index} className="space-y-2 border-t pt-2">
            <label className="flex items-center gap-2"><input className="size-5 shrink-0" type="checkbox" checked={!c.skip}
              onChange={e=>update({skip:!e.target.checked})}/>{item.name} · {label}</label>
            {!c.skip && prior && <label className="block rounded-xl border p-2">
              Dernier rangement depuis la liste · {prior.quantity} {prior.unit}
              <select className={field} value={c.decision ?? ""} onChange={e=>update({decision:e.target.value})}>
                <option value="">Est-ce le même achat ?</option>
                <option value={prior.version+"-same"}>Oui, déjà en stock</option>
                <option value={prior.version+"-new"}>Ajouter une quantité au stock</option>
              </select>
            </label>}
            {!c.skip && (!prior || c.decision===prior.version+"-new") && <>
              <label className="block">Quantité sur {max} {item.unit}
                <input className={field} inputMode="decimal" value={c.amount ?? max} onChange={e=>update({amount:e.target.value})}/>
              </label>
              <select className={field} aria-label={"Rangement de "+label} value={c.storage ?? "frais"} onChange={e=>update({storage:e.target.value,date:"",type:""})}>
                <option value="frais">Frais / placard</option><option value="congelateur">Congélateur</option>
              </select>
              {hint && <div className="rounded-xl border p-3">
                <p>Estimation sur {hint.count} achats · {hint.days} j après achat. Vérifiez la date et le type sur l’emballage.</p>
                <button className="min-h-11 underline" type="button" onClick={()=>update({date:hint.date,type:hint.kind})}>
                  Je confirme la {hint.kind.toUpperCase()} du {format(parseISO(hint.date),"dd/MM/yyyy")}
                </button>
              </div>}
              {bill.day===today && c.storage!=="congelateur" && /^(pain|baguette|brioche)\b/i.test(item.name) &&
                <div className="rounded-xl border p-3">
                  <p>Du pain en trop ? Si l’emballage le permet, congelez le surplus dès l’achat. Ne recongelez pas un produit décongelé.</p>
                  <button type="button" className="min-h-11 underline" onClick={()=>update({storage:"congelateur",date:"",type:""})}>Choisir le congélateur</button>
                </div>}
              <label className="block">Date de conservation (facultative)
                <input className={field} type="date" value={c.date ?? ""} onChange={e=>update({date:e.target.value})}/>
              </label>
              {c.date && <select className={field} aria-label={"Type de date de "+label} value={c.type ?? ""} onChange={e=>update({type:e.target.value})}>
                <option value="">Type inconnu</option><option value="dlc">DLC</option><option value="ddm">DDM</option>
              </select>}
            </>}
          </div>;
        })}
        {!valid && <p role="alert">Entrez une quantité positive sans dépasser la quantité achetée ni 100 000 unités.</p>}
        <button type="button" className="w-full min-h-11 rounded-xl bg-primary-600 font-semibold text-white disabled:opacity-50"
          disabled={!valid || !decided || !items.length} onClick={()=>write({action:"store",week,id:bill.id,revision:bill.revision,items})}>
          Confirmer le rangement ({items.length})
        </button>
      </fieldset>}
    </details> : bill.lines.some((l,i)=>l.food && !l.ingredient && !bill.stored_lines.includes(i)) &&
      <p>Associez les produits à des ingrédients dans « Budget du foyer » pour les ranger.</p>}
  </div>;
}
