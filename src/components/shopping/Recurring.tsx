"use client";
import { useEffect, useState } from "react";
import { apiUrl } from "@/lib/api";
import { quantityText } from "@/lib/units";
import { depletion, type Habit, type Habits } from "@/lib/recurring";

type Product=Pick<Habit,"id"|"name"|"unit">;
type Save=(payload:object)=>Promise<void>;
const field="w-full rounded-xl border bg-transparent p-2 text-base";
const button="min-h-11 rounded-xl bg-primary-600 px-3 font-semibold text-white disabled:opacity-50";

function Settings({product,row,save}:{product:Product;row?:Habit;save:Save}) {
  const [value,setValue]=useState(String(row?.minimum ?? ""));
  const [enabled,setEnabled]=useState(row?.enabled ?? true);
  const minimum=value.trim() ? Number(value.replace(",",".")) : null;
  const valid=minimum===null ? !!row : minimum>=0.001 && minimum<=100000;
  return <form className="space-y-2 py-2" onSubmit={e=>{
    e.preventDefault();
    if (valid) void save({action:"settings",ingredient:product.id,unit:product.unit,revision:row?.revision ?? 0,enabled,minimum});
  }}>
    <label className="block">Stock minimum de {product.name} ({product.unit})
      <input inputMode="decimal" className={field} placeholder={row?"Automatique":"Quantité souhaitée"}
        value={value} onChange={e=>setValue(e.target.value)}/>
    </label>
    {row && <p className="text-xs">Ce seuil remplace la cible automatique. Effacez-le pour revenir à l’estimation.</p>}
    <label className="flex items-center gap-2"><input type="checkbox" className="size-5" checked={enabled}
      onChange={e=>setEnabled(e.target.checked)}/>Proposer ce produit au foyer</label>
    <button className={button} disabled={!valid}>Enregistrer</button>
  </form>;
}

function Refill({rows,today,week,save}:{rows:Habit[];today:string;week:string;save:Save}) {
  const [picked,setPicked]=useState<number[]>([]);
  const items=rows.filter(r=>picked.includes(r.id)).map(r=>({
    ingredient:r.id,revision:r.revision,quantity:r.quantity,unit:r.unit,
  }));
  return <details className="rounded-xl bg-primary-50 px-3 dark:bg-primary-950">
    <summary className="cursor-pointer py-3 font-semibold">Choisir plusieurs produits</summary>
    <button type="button" className="min-h-11 underline" onClick={()=>setPicked(picked.length ? [] : rows.slice(0,50).map(r=>r.id))}>
      {picked.length ? "Tout désélectionner" : rows.length>50 ? "Sélectionner les 50 premiers" : "Tout sélectionner"}
    </button>
    {rows.map(r=>{
      const checked=picked.includes(r.id);
      return <label key={r.id} className="flex min-h-12 items-center gap-3 border-t py-2">
        <input type="checkbox" className="size-5 shrink-0" checked={checked} disabled={!checked && picked.length>=50}
          onChange={()=>setPicked(checked ? picked.filter(id=>id!==r.id) : [...picked,r.id])}/>
        <span className="min-w-0 break-words">{r.name} · <strong>{quantityText(r.quantity,r.unit)}</strong>
          <span className="block text-xs">{depletion(today,r)}</span>
        </span>
      </label>;
    })}
    <button type="button" className={button+" mb-3 w-full"} disabled={!items.length}
      onClick={()=>save({action:"batch",week,items})}>
      {items.length ? "Ajouter la sélection ("+items.length+")" : "Choisissez vos produits"}
    </button>
  </details>;
}

export function Recurring({week,revision,refresh}:{week:string;revision:number;refresh:()=>void}) {
  const [data,setData]=useState<Habits>();
  const [catalog,setCatalog]=useState<Product[]>();
  const [choose,setChoose]=useState(false);
  const [selected,setSelected]=useState(0);
  const [busy,setBusy]=useState(false);
  const [retry,setRetry]=useState(0);
  const [error,setError]=useState("");
  const [message,setMessage]=useState("");
  useEffect(()=>{
    const controller=new AbortController();
    fetch(apiUrl("/api/recurring"),{signal:controller.signal,cache:"no-store"})
      .then(r=>r.ok?r.json():Promise.reject()).then(value=>{if(!controller.signal.aborted) setData(value);})
      .catch(()=>{if(!controller.signal.aborted) setError("Habitudes indisponibles.");});
    return ()=>controller.abort();
  },[revision,retry]);
  useEffect(()=>{
    if (!choose || catalog) return;
    const controller=new AbortController();
    fetch(apiUrl("/api/ingredients?view=picker"),{signal:controller.signal})
      .then(r=>r.ok?r.json():Promise.reject()).then(setCatalog)
      .catch(()=>{if(!controller.signal.aborted) setError("Catalogue indisponible.");});
    return ()=>controller.abort();
  },[choose,catalog,retry]);
  const save:Save=async payload=>{
    if (!data || busy) return;
    setBusy(true);setError("");setMessage("");
    try {
      const res=await fetch(apiUrl("/api/recurring"),{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...payload,home:data.home})});
      if(!res.ok) setError((await res.json()).error || "Modification impossible.");
      else {
        const added="action" in payload && (payload.action==="add" || payload.action==="batch");
        setMessage(added?"Ajouté à la liste du foyer.":"Réglages enregistrés.");
        setSelected(0);setChoose(false);
        if(added) { setData(undefined); refresh(); }
      }
    } catch {setError("Résultat incertain. Vérifiez la liste avant de réessayer.");refresh();}
    finally {setBusy(false);setRetry(n=>n+1);}
  };
  if(data && data.week!==week) return null;
  const rows=data?.rows ?? [];
  const suggestions=rows.filter(r=>r.quantity>0);
  const count=suggestions.length;
  const urgent=suggestions.filter(r=>r.days!==null && r.days<=2 && r.stock>0).length;
  const selectionKey=JSON.stringify([data?.home,...suggestions.map(r=>[r.id,r.unit,r.revision,r.quantity])]);
  const product=catalog?.find(p=>p.id===selected);
  return <details className="mb-4 rounded-2xl bg-white p-4 text-sm dark:bg-gray-800">
    <summary className="cursor-pointer font-semibold">Achats récurrents {count>0 && "· "+count+" à prévoir"}
      {urgent>0 && <span className="mt-1 block text-xs text-accent-800 dark:text-accent-200">
        Risque de rupture sous 3 jours · {urgent} produit{urgent>1?"s":""}
      </span>}
    </summary>
    {error && <p role="alert">{error} <button type="button" className="underline" onClick={()=>{setError("");setRetry(n=>n+1);}}>Actualiser</button></p>}
    {message && <p role="status" className="py-2">{message}</p>}
    {data && <fieldset disabled={busy} className="min-w-0 space-y-3 pt-3">
      <p>Objectif de 7 jours, sauf minimum choisi. Les quantités proposées tiennent compte du stock et de la liste.</p>
      {count>1 && <Refill key={selectionKey} rows={suggestions} today={data.today} week={week} save={save}/>}
      <details>
        <summary className="cursor-pointer py-2 underline">Comment lire les estimations ?</summary>
        <p>La date estime la fin du stock actuel au rythme des achats sur 90 jours ou, à défaut, des quantités cuisinées sur 4 semaines. Elle exclut les courses à venir et ne remplace pas la date de péremption.</p>
      </details>
      <button type="button" className="min-h-11 font-semibold underline" onClick={()=>setChoose(!choose)}>
        {choose?"Fermer le catalogue":"Définir un minimum"}
      </button>
      {choose && <>
        <select className={field} aria-label="Produit du catalogue" value={selected} onChange={e=>setSelected(Number(e.target.value))}>
          <option value={0}>{catalog?"Choisir un produit":"Chargement…"}</option>
          {catalog?.filter(p=>p.unit).map(p=><option key={p.id} value={p.id}>{p.name} ({p.unit})</option>)}
        </select>
        {product && <Settings key={product.id} product={product} row={rows.find(r=>r.id===selected)} save={save}/>}
      </>}
      {!rows.length && <p>Pas encore d’habitude repérée. Définissez un seuil ou enregistrez trois achats ou préparations sur au moins deux semaines.</p>}
      {rows.map(r=><div key={r.id} className="space-y-1 border-t pt-3">
        <p className="font-bold">{r.name} {!r.enabled && "· désactivé"}</p>
        <p>Stock · {quantityText(r.stock,r.unit)}</p>
        {depletion(data.today,r) && <p className="font-semibold">{depletion(data.today,r)}</p>}
        {r.weekly!==null && <p>{r.source==="receipts"?"Achats":"Cuisine"} · {quantityText(r.weekly,r.unit)}/semaine</p>}
        {!!r.wasteReduction && <p className="text-sm text-primary-800 dark:text-primary-200">
          Pertes répétées · objectif réduit de {quantityText(r.wasteReduction,r.unit)}/semaine (25 % maximum). Un minimum personnalisé remplace cet ajustement.
        </p>}
        {r.minimum!==null && <p>Minimum · {quantityText(r.minimum,r.unit)}</p>}
        {r.listed>0 && <p>Déjà sur la liste · {quantityText(r.listed,r.unit)}</p>}
        {r.uncertain && <p>Vérifiez les unités, les dates ou les articles saisis à la main.</p>}
        {r.quantity>0 && <button type="button" className={button} onClick={()=>save({action:"add",ingredient:r.id,revision:r.revision,week,unit:r.unit,quantity:r.quantity})}>
          Ajouter {quantityText(r.quantity,r.unit)}
        </button>}
        <details><summary className="cursor-pointer py-2 underline">Réglages de {r.name}</summary>
          <Settings key={r.revision} product={r} row={r} save={save}/>
        </details>
      </div>)}
    </fieldset>}
  </details>;
}
