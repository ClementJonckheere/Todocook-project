"use client";
import { useState } from "react";
import { format, parseISO, startOfWeek } from "date-fns";
import { dateHint, type dateHistory } from "@/lib/date-history";
import Link from "next/link";
import type { Bill, SavedBill, PriorStorage, CheckoutSummary } from "@/lib/receipt-budget";
import type { CatalogItem } from "@/lib/receipt-links";

type Choice = { decision?:string; skip?: boolean; amount?: string; storage?: string; date?: string; type?: string };

export function ReceiptStock({bill, catalog, busy, write, previous, synced, dates, today}: {
  today:string;
  dates:ReturnType<typeof dateHistory>;
  previous:PriorStorage[]; synced?:CheckoutSummary; bill: Bill | SavedBill; catalog: Map<number,CatalogItem>; busy:boolean; write:(payload:object)=>Promise<void>;
}) {
  const [choices,setChoices] = useState<Record<string,Choice>>({});
  const [open,setOpen] = useState(false);
  const [day,setDay] = useState(today);
  const week = format(startOfWeek(parseISO(day),{weekStartsOn:1}),"yyyy-MM-dd");
  const saved = "id" in bill ? bill : undefined;
  const rows = bill.lines.flatMap((line,index)=>{
    const item = line.ingredient && catalog.get(line.ingredient);
    if (!line.food || !item || item.unit !== line.unit || !line.amount || saved?.stored_lines.includes(index)) return [];
    const prior = previous.find(p=>p.ingredient===item.id && p.week===week);
    return [{index,item,prior,label:line.label,max:line.amount}];
  });
  const keyFor = (index:number)=>index+":"+bill.lines[index].ingredient+":"+bill.lines[index].amount;
  const selected = rows.filter(r=>!choices[keyFor(r.index)]?.skip);
  const decided = selected.every(r=>!r.prior || [r.prior.version+"-same",r.prior.version+"-new"].includes(choices[keyFor(r.index)]?.decision ?? ""));
  const items = selected.map(({index,max,prior})=>{
    const c = choices[keyFor(index)];
    return {index, prior:prior ? {version:prior.version,already:c?.decision===prior.version+"-same"} : undefined,
      quantity:prior && c?.decision===prior.version+"-same" ? Math.min(max,100000) : Number(c?.amount?.replace(",",".") ?? max), storage:c?.storage ?? "frais",
      expires_at:c?.date || null, date_type:c?.date && c.type || null};
  });
  const hints = selected.filter(({index})=>!choices[keyFor(index)]?.date && choices[keyFor(index)]?.storage!=="congelateur" && dateHint(dates,bill,index,today));
  const valid = items.every(i=>i.prior?.already || (i.quantity>0 && i.quantity<=Math.min(100000,bill.lines[i.index].amount!)));
  const field = "block w-full min-w-0 rounded-xl border bg-transparent p-2 text-base";
  return <div className="my-2 text-sm">
    {synced && <div role="status" className="space-y-2 rounded-xl bg-primary-50 p-3 dark:bg-gray-900">
      <p className="font-semibold">Ticket enregistré · {synced.stored} ligne(s) ajoutée(s) au stock</p>
      <p>Bilan au rangement · semaine du {format(parseISO(synced.week),"dd/MM/yyyy")}</p>
      <p className="font-semibold">Encore sur la liste ({synced.remaining.length})</p>
      {synced.remaining.map((r,i)=><p key={i}>{r.name} {r.quantity?.toLocaleString("fr-FR")} {r.unit}{r.checked && " · coché, à ranger"}</p>)}
      {!!synced.surplus.length && <>
        <p className="font-semibold">En plus des besoins du catalogue</p>
        {synced.surplus.map((r,i)=><p key={i}>{r.name} · {r.quantity.toLocaleString("fr-FR")} {r.unit}</p>)}
      </>}
      <Link className="block py-2 font-semibold underline" href={"/liste-courses?semaine="+synced.week}>Voir la liste à jour</Link>
    </div>}
    {saved && !!saved.stored_lines.length && <p role="status">{saved.stored_lines.length} ligne(s) traitée(s). Les modifications du ticket ne changent pas le stock.</p>}
    {rows.length ? <>
    {!open && hints.length>0 && <p>{hints.length} date(s) estimée(s) à vérifier dans le détail avant rangement.</p>}
    <details onToggle={e=>setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer py-3 font-semibold">{saved ? "Ranger au garde-manger" : "Ajuster les quantités, dates et rangements"} · {rows.length} ligne(s)</summary>
      {open && <fieldset disabled={busy} className="min-w-0 space-y-3">
        <label className="block">Liste de la semaine du {format(parseISO(week),"dd/MM/yyyy")}
          <input type="date" className={field} value={day} onChange={e=>{if(e.target.value) {
            setDay(e.target.value);
            setChoices(old=>Object.fromEntries(Object.entries(old).map(([k,c])=>[k,{...c,decision:undefined}])));
          }}}/>
        </label>
        <p>Les repas sont prioritaires. Le surplus réduit les ajouts manuels du catalogue. Décochez les achats déjà ajoutés autrement. Même avec une quantité réduite, la ligne sera marquée comme rangée.</p>
        {rows.map(({index,item,label,max,prior})=>{
          const c = choices[keyFor(index)] ?? {};
          const hint = c.storage !== "congelateur" && !c.date && dateHint(dates,bill,index,today);
          const update = (patch:Choice)=>setChoices(old=>({...old,[keyFor(index)]:{...old[keyFor(index)],...patch}}));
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
      </fieldset>}
    </details>
    {!saved && <p className="mb-2">Semaine du {format(parseISO(week),"dd/MM")} · {items.length} ligne(s) sélectionnée(s) sur {bill.lines.filter(l=>l.food).length} alimentaires. Par défaut, frais ou placard sans date. Les produits sans association restent sur le ticket.</p>}
    {!decided && <p role="alert">Ouvrez les rangements pour vérifier les achats déjà en stock.</p>}
    {!valid && <p role="alert">Vérifiez les quantités dans le détail du rangement.</p>}
    {(!saved || open) && <button type="button" className="w-full min-h-11 rounded-xl bg-primary-600 font-semibold text-white disabled:opacity-50"
      disabled={busy || !valid || !decided || !items.length} onClick={()=>write(saved ?
        {action:"store",week,id:saved.id,revision:saved.revision,items} : {action:"checkout",week,bill,items})}>
      {saved ? "Confirmer le rangement" : "Enregistrer et ranger"} ({items.length})
    </button>}
    </> : !!saved && bill.lines.some((l,i)=>l.food && !l.ingredient && !saved?.stored_lines.includes(i)) &&
      <p>Associez les produits à des ingrédients dans « Budget du foyer » pour les ranger.</p>}
  </div>;
}
