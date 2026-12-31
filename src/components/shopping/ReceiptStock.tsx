"use client";
import { useState } from "react";
import type { SavedBill } from "@/lib/receipt-budget";
import type { CatalogItem } from "@/lib/receipt-links";

type Choice = { skip?: boolean; amount?: string; storage?: string; date?: string; type?: string };

export function ReceiptStock({bill, catalog, busy, write}: {
  bill: SavedBill; catalog: Map<number,CatalogItem>; busy:boolean; write:(payload:object)=>Promise<void>;
}) {
  const [choices,setChoices] = useState<Record<number,Choice>>({});
  const [open,setOpen] = useState(false);
  const rows = bill.lines.flatMap((line,index)=>{
    const item = line.ingredient && catalog.get(line.ingredient);
    if (!line.food || !item || item.unit !== line.unit || !line.amount || bill.stored_lines.includes(index)) return [];
    return [{index,item,label:line.label,max:line.amount}];
  });
  const items = rows.filter(r=>!choices[r.index]?.skip).map(({index,max})=>{
    const c = choices[index];
    return {index, quantity:Number(c?.amount?.replace(",",".") ?? max), storage:c?.storage ?? "frais",
      expires_at:c?.date || null, date_type:c?.date && c.type || null};
  });
  const valid = items.every(i=>i.quantity>0 && i.quantity<=Math.min(100000,bill.lines[i.index].amount!));
  const field = "block w-full min-w-0 rounded-xl border bg-transparent p-2 text-base";
  return <div className="my-2 text-sm">
    {!!bill.stored_lines.length && <p role="status">{bill.stored_lines.length} ligne(s) déjà rangée(s). Les modifications du ticket ne changent pas le stock.</p>}
    {rows.length ? <details onToggle={e=>setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer py-3 font-semibold">Ranger au garde-manger · {rows.length} ligne(s)</summary>
      {open && <fieldset disabled={busy} className="min-w-0 space-y-3">
        <p>Décochez les achats déjà ajoutés autrement. Même avec une quantité réduite, la ligne sera marquée comme rangée.</p>
        {rows.map(({index,item,label,max})=>{
          const c = choices[index] ?? {};
          const update = (patch:Choice)=>setChoices(old=>({...old,[index]:{...old[index],...patch}}));
          return <div key={index} className="space-y-2 border-t pt-2">
            <label className="flex items-center gap-2"><input className="size-5 shrink-0" type="checkbox" checked={!c.skip}
              onChange={e=>update({skip:!e.target.checked})}/>{item.name} · {label}</label>
            {!c.skip && <>
              <label className="block">Quantité sur {max} {item.unit}
                <input className={field} inputMode="decimal" value={c.amount ?? max} onChange={e=>update({amount:e.target.value})}/>
              </label>
              <select className={field} aria-label={"Rangement de "+label} value={c.storage ?? "frais"} onChange={e=>update({storage:e.target.value})}>
                <option value="frais">Frais / placard</option><option value="congelateur">Congélateur</option>
              </select>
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
          disabled={!valid || !items.length} onClick={()=>write({action:"store",id:bill.id,revision:bill.revision,items})}>
          Confirmer le rangement ({items.length})
        </button>
      </fieldset>}
    </details> : bill.lines.some((l,i)=>l.food && !l.ingredient && !bill.stored_lines.includes(i)) &&
      <p>Associez les produits à des ingrédients dans « Budget du foyer » pour les ranger.</p>}
  </div>;
}
