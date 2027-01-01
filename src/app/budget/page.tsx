"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { addDays, format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { ArrowLeft, ChevronLeft, ChevronRight, ReceiptText } from "lucide-react";
import { displayPrice, type Period, type Summary } from "@/lib/budget-summary";
import { euros, plain } from "@/lib/receipt-budget";
import { useKitchenRevision } from "@/lib/use-kitchen-sync";
import { useToday } from "@/lib/use-today";
import { apiUrl } from "@/lib/api";

const card="min-w-0 space-y-3 rounded-3xl bg-white p-4 shadow-sm dark:bg-gray-800";
const field="w-full min-w-0 rounded-xl border bg-white p-2 text-base dark:bg-gray-900";
const action="min-h-11 rounded-xl bg-primary-600 px-4 font-semibold text-white disabled:opacity-50";
const date=(day:string)=>format(parseISO(day),"dd/MM/yyyy");
const endpoint=apiUrl("/api/budget/summary");

function Prices({rows}:{rows:Summary["prices"]}) {
  const [search,setSearch]=useState("");
  const [rises,setRises]=useState(false);
  const [count,setCount]=useState(15);
  const list=rows.map(row=>({...row,...displayPrice(row)}));
  const jumps=list.filter(r=>(r.change??0)>0);
  const filtered=(rises?jumps:list).filter(r=>plain([r.shop,r.label,r.ingredient].join(" ")).includes(plain(search.trim())));
  return <section className={card}>
    <h2 className="text-lg font-bold">Évolution des prix</h2>
    <p className="text-sm">Comparaison avec le précédent achat du même produit dans le même magasin, y compris avant cette période. Les articles sans quantité associée ne déclenchent pas d’alerte.</p>
    <input type="search" className={field} aria-label="Produit ou magasin" placeholder="Produit ou magasin" value={search}
      onChange={e=>{setSearch(e.target.value);setCount(15);}}/>
    <button className="min-h-11 rounded-xl border px-3 text-sm font-semibold aria-pressed:bg-primary-100 dark:aria-pressed:bg-primary-900"
      aria-pressed={rises} onClick={()=>{setRises(!rises);setCount(15);}}>Hausses uniquement · {jumps.length}</button>
    {!filtered.length && <p>Aucun résultat sur cette période.</p>}
    <ul className="divide-y">
      {filtered.slice(0,count).map((r,i)=><li className="space-y-1 py-3 text-sm" key={i}>
        <div className="flex flex-wrap justify-between gap-1">
          <strong className="break-all">{r.label}</strong><strong>{euros(r.current)}/{r.unit}</strong>
        </div>
        <p className="break-words">{r.ingredient && r.ingredient+" · "}{r.shop} · {date(r.day)}</p>
        {r.previous_day && r.previous!==null && r.change!==null && <p>
          <strong className={r.change>0?"text-orange-700 dark:text-orange-300":"text-primary-700 dark:text-primary-300"}>
            {r.change>0?"+":""}{r.change.toLocaleString("fr-FR")} %</strong>
          {" · "}{euros(r.previous)}/{r.unit} le {date(r.previous_day)}
        </p>}
      </li>)}
    </ul>
    {filtered.length>count && <button className="min-h-11 underline" onClick={()=>setCount(count+15)}>Afficher la suite</button>}
  </section>;
}

function Target({data,refresh}:{data:Summary;refresh:()=>void}) {
  const [draft,setDraft]=useState<{base:number|null;text:string}>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState("");
  const stale=draft && draft.base!==data.limit;
  return <details className={card}>
    <summary className="cursor-pointer py-1 font-semibold">Objectif {data.period==="month"?"mensuel":"hebdomadaire"} · {data.limit?euros(data.limit):"à définir"}</summary>
    <form className="space-y-2" onSubmit={async e=>{
      e.preventDefault();
      if(!draft || busy || stale) return;
      const raw=draft.text.trim();
      const cents=Math.round(Number(raw.replace(",","."))*100);
      if(raw && (!/^\d+([.,]\d{1,2})?$/.test(raw) || cents<1 || cents>10000000)) return setError("Saisissez un montant entre 0,01 et 100 000 €.");
      setBusy(true);setError("");
      try {
        const r=await fetch(endpoint,{method:"PUT",headers:{"Content-Type":"application/json"},
          body:JSON.stringify({home:data.home,period:data.period,previous:draft.base,limit:raw?cents:null})});
        if(!r.ok){setError((await r.json()).error || "Modification refusée.");refresh();return;}
        setDraft(undefined);refresh();
      } catch {setError("Modification non confirmée. Actualisez le budget.");}
      finally {setBusy(false);}
    }}>
      <label className="block text-sm">Montant du foyer en euros
        <input disabled={busy} className={field} inputMode="decimal" value={draft?draft.text:data.limit?data.limit/100:""}
          onChange={e=>setDraft({base:draft?draft.base:data.limit,text:e.target.value})}/>
      </label>
      <p className="text-xs">Cet objectif se répète. Laissez vide pour le retirer.</p>
      {stale && <button className="min-h-11 underline" type="button" onClick={()=>{setDraft(undefined);setError("");}}>Reprendre la valeur du foyer</button>}
      {error && <p role="alert">{error}</p>}
      <button className={action} disabled={busy || !draft || stale}>Enregistrer l’objectif</button>
    </form>
  </details>;
}

export default function BudgetPage() {
  const today=useToday();
  const [period,setPeriod]=useState<Period>("month");
  const [anchor,setAnchor]=useState("");
  const [loaded,setLoaded]=useState<{url:string;data:Summary}>();
  const [failed,setFailed]=useState("");
  const [tick,setTick]=useState(0);
  const live=useKitchenRevision("shopping stock meals recipes home");
  const refresh=()=>setTick(v=>v+1);
  const url=endpoint+"?period="+period+"&day="+(anchor||today);
  useEffect(()=>{
    const controller=new AbortController();
    fetch(url,{signal:controller.signal,cache:"no-store"}).then(r=>r.ok?r.json():Promise.reject())
      .then(data=>{if(!controller.signal.aborted){setLoaded({url,data});setFailed("");}})
      .catch(()=>{if(!controller.signal.aborted)setFailed(url);});
    return ()=>controller.abort();
  },[url,live,tick]);
  const data=loaded?.url===url?loaded.data:undefined;
  const forecast=data?.forecast;
  const balance=data?.limit!=null?data.limit-data.paid:null;
  const current=data && data.start<=today && data.end>=today;
  return <main className="mx-auto max-w-xl space-y-4 px-4 pb-32 pt-6 text-ink dark:text-gray-100">
    <div className="flex items-center justify-between gap-2 text-sm font-semibold">
      <Link href="/liste-courses" className="flex min-h-11 items-center gap-1"><ArrowLeft size={17}/> Courses</Link>
      <Link href="/tickets" className="flex min-h-11 items-center gap-2"><ReceiptText size={17}/> Importer un ticket</Link>
    </div>
    <h1 className="font-display text-3xl font-bold">Budget du foyer</h1>
    <div className="grid grid-cols-2 rounded-2xl bg-warm-100 p-1 dark:bg-gray-800">
      {(["week","month"] as const).map(p=><button key={p} aria-pressed={p===period}
        className="min-h-11 rounded-xl font-semibold aria-pressed:bg-white aria-pressed:shadow-sm dark:aria-pressed:bg-gray-700"
        onClick={()=>{setAnchor("");setPeriod(p);}}>{p==="week"?"Semaine":"Mois"}</button>)}
    </div>
    {failed===url && <p role="alert">Budget indisponible. <button className="underline" onClick={refresh}>Réessayer</button></p>}
    {!data && failed!==url && <p role="status">Calcul du budget…</p>}
    {data && <>
      <div className="flex items-center justify-between">
        <button aria-label="Période précédente" className="grid size-11 place-items-center" onClick={()=>setAnchor(format(addDays(parseISO(data.start),-1),"yyyy-MM-dd"))}><ChevronLeft/></button>
        <button className="min-h-11 font-semibold capitalize" onClick={()=>setAnchor("")}>
          {period==="month"?format(parseISO(data.start),"MMMM yyyy",{locale:fr}):date(data.start)+" – "+date(data.end)}
          {!current && <small className="block normal-case underline">Revenir à aujourd’hui</small>}
        </button>
        <button disabled={current} aria-label="Période suivante" className="grid size-11 place-items-center disabled:opacity-30" onClick={()=>setAnchor(format(addDays(parseISO(data.end),1),"yyyy-MM-dd"))}><ChevronRight/></button>
      </div>
      <section className="space-y-3 rounded-3xl bg-primary-800 p-5 text-white">
        <h2 className="text-sm font-semibold">Achats alimentaires enregistrés</h2>
        <p className="font-display text-4xl font-bold">{euros(data.paid)}</p>
        {data.limit && balance!==null && <>
          <div className="h-2 overflow-hidden rounded-full bg-white/25"><div className={balance<0?"h-full bg-orange-300":"h-full bg-white"} style={{width:Math.min(100,data.paid/data.limit*100)+"%"}}/></div>
          <p>{balance<0?"Dépassement":"Solde"} · {euros(Math.abs(balance))} sur {euros(data.limit)} {!current && "(objectif actuel)"}</p>
        </>}
        {!data.shops.length && <p>Aucun achat alimentaire enregistré sur cette période.</p>}
      </section>
      {current && <Target data={data} key={data.home+period} refresh={refresh}/>}
      {forecast && <section className={card}>
        <h2 className="text-lg font-bold">Reste à acheter pour les repas</h2>
        {!forecast.lines.length ? <p>Aucun achat prévu pour les repas planifiés.</p> :
          forecast.missing===forecast.lines.length ? <p>Prix à renseigner dans les tickets.</p> :
          <><p className="text-xl font-bold">{forecast.missing?"Au moins ":"≈ "}{euros(forecast.cents)}</p>
            <p>Total prévisionnel · {forecast.missing?"au moins ":""}{euros(data.paid+forecast.cents)}</p>
            {balance!==null && forecast.cents>balance && <p className="font-semibold text-orange-700 dark:text-orange-300">Dépassement prévu · {euros(forecast.cents-balance)}</p>}</>}
        {!!forecast.lines.length && <details>
          <summary className="cursor-pointer py-2 font-semibold">{forecast.lines.length} produits · {forecast.missing} sans prix</summary>
          {forecast.lines.map((l,i)=><p key={i} className="py-1 text-sm">{l.name} · {l.quantity.toLocaleString("fr-FR")} {l.unit} · {l.cents===null?"Prix inconnu":euros(l.cents)}</p>)}
        </details>}
        <p className="text-xs">Du jour à la fin de la période, stock déduit, paquets entiers si le format est connu. Hors ajouts manuels. Les achats non rangés ne couvrent pas encore les repas.</p>
        <Link href="/calendrier" className="block py-2 font-semibold underline">Chercher des repas moins chers</Link>
      </section>}
      {!!data.shops.length && <section className={card}>
        <h2 className="text-lg font-bold">Par magasin</h2>
        {data.shops.map(s=><div key={s.shop} className="flex flex-wrap justify-between gap-2 text-sm">
          <span className="break-all">{s.shop} · {s.tickets} ticket(s)</span><strong>{euros(s.cents)}</strong></div>)}
      </section>}
      <section className={card}>
        <h2 className="text-lg font-bold">Gaspillage du foyer</h2>
        <p>{data.waste.priced?euros(data.waste.cents)+" estimés":data.waste.missing?"Prix indisponibles":"Aucune perte enregistrée"}</p>
        <p className="text-xs">{data.waste.priced} pertes chiffrées · {data.waste.missing} sans prix. Montant informatif, non ajouté aux achats.</p>
        <Link href="/gaspillage" className="block py-2 font-semibold underline">Voir le suivi du gaspillage</Link>
      </section>
      <Prices key={data.start+period} rows={data.prices}/>
    </>}
  </main>;
}
