"use client";
import { useEffect, useMemo, useState } from "react";
import { format, parseISO, startOfWeek } from "date-fns";
import { useKitchenRevision } from "@/lib/use-kitchen-sync";
import { useToday } from "@/lib/use-today";
import { dateHistory } from "@/lib/date-history";
import { ReceiptStock } from "./ReceiptStock";
import { firstSuggestion, nameIndex, productKey, receiptCategories, receiptLinks, suggestion, unlinked, type CatalogItem as Ingredient } from "@/lib/receipt-links";
import { apiUrl } from "@/lib/api";
import { balanced, billKey, euros, foodTotal, measure, parseBills, plain, type Bill, type Budget, type CheckoutSummary, type Entry } from "@/lib/receipt-budget";

const field = "w-full rounded-xl border bg-transparent p-2 text-base";
const button = "w-full min-h-11 rounded-xl bg-primary-600 px-3 font-semibold text-white disabled:opacity-50";

type Write = (payload: object) => Promise<void>;
const date = (d: string) => d.split("-").reverse().join("/");

function Review({bill, catalog, write, busy, edit, links, checkout}: {
  checkout?: {previous:Budget["previous"];dates:ReturnType<typeof dateHistory>;today:string;categories:ReturnType<typeof receiptCategories>};
  edit?: {id:number;revision:number}; bill: Bill;
  catalog: Map<number,Ingredient>; write:Write; busy:boolean; links?:ReturnType<typeof receiptLinks>}) {
  const [expanded,setExpanded] = useState<Record<number,boolean>>({});
  const [edits,setEdits] = useState<Record<number,Entry>>({});
  const names = useMemo(()=>nameIndex(catalog),[catalog]);
  const classified = bill.lines.map(l=>({...l,food:checkout?.categories.get(productKey(bill.shop,l.label)) ?? l.food}));
  const guesses = classified.map((l,i)=>{
    if (!links || edits[i]) return;
    return links.has(productKey(bill.shop,l.label)) ? suggestion(bill.shop,l,links,catalog) : firstSuggestion(l,names);
  });
  const lines = classified.map((l,i)=>{
    const g = guesses[i];
    return edits[i] ?? (g?.automatic ? {...l,ingredient:g.item.id,unit:g.item.unit,amount:g.amount} : l);
  });
  const change = (i: number, entry: Entry) => setEdits(old=>({...old,[i]:entry}));
  if (!balanced(bill)) return <p role="alert">Écart de montant ou d’articles le {date(bill.day)}. Corrigez le texte du ticket avant validation.</p>;
  const ok = lines.every(l => !l.ingredient || (l.amount && l.amount > 0));
  return <fieldset disabled={busy} className="min-w-0 space-y-3 rounded-2xl bg-white p-4 shadow-sm dark:bg-gray-800">
    <h3 className="font-bold">{bill.shop} · {date(bill.day)}</h3>
    <p>{bill.articles} articles · {euros(bill.total)} · {bill.time}</p>
    <p className="text-sm">Vérifiez les cases alimentaires et les quantités. Le foyer retrouve ses corrections pour ce magasin. Ouvrez un produit pour le modifier.</p>
    {lines.map((l,i) => <div key={i} className="flex items-start gap-2 border-t pt-2">
      <input type="checkbox" className="mt-1 size-5 shrink-0" checked={l.food} aria-label={"Alimentaire · "+l.label}
        onChange={e => change(i,unlinked(l,e.target.checked))}/>
      <div className="min-w-0 flex-1 text-sm">
      <details onToggle={e=>{
        const open=e.currentTarget.open;
        setExpanded(old=>({...old,[i]:open}));
      }}>
        <summary className="cursor-pointer py-1"><span className="float-right ml-1 font-semibold">{euros(l.cents)}</span>
          {l.label}{l.count>1 && <span className="block">{l.count} × {euros(l.cents/l.count)}</span>}
          {l.ingredient && <span className="block text-primary-700 dark:text-primary-300">{guesses[i]?.automatic && "Proposition du foyer · "}{catalog.get(l.ingredient)?.name} · {l.amount || "?"} {l.unit}</span>}
          {guesses[i] && !l.ingredient && <span className="block">Suggestion · {guesses[i]?.item.name} · quantité à vérifier</span>}
        </summary>
        {expanded[i] && l.food && <div className="space-y-2 py-2">
          {guesses[i] && !l.ingredient && <button type="button" className="min-h-11 underline" onClick={()=>{
            const g = guesses[i]!;
            change(i,{...l,ingredient:g.item.id,unit:g.item.unit,amount:g.amount});
          }}>Reprendre {guesses[i]?.item.name} {guesses[i]?.amount && "· "+guesses[i]?.amount+" "+guesses[i]?.item.unit}</button>}
          <select className={field} aria-label={"Ingrédient pour "+l.label} value={l.ingredient ?? ""} onChange={e => {
            const item = catalog.get(Number(e.target.value));
            if (!item) return change(i,unlinked(l,true));
            const size = measure(l.label,item.unit);
            change(i,{...l,ingredient:item.id,unit:item.unit,amount:size ? size*l.count : undefined});
          }}>
            <option value="">Sans association</option>
            {Array.from(catalog.values(),c=><option key={c.id} value={c.id}>{c.name} ({c.unit})</option>)}
          </select>
          {l.ingredient && <label className="block">Quantité totale achetée ({l.unit})
            <input key={l.ingredient} className={field} inputMode="decimal" defaultValue={l.amount} onChange={e => {
              const amount = Number(e.target.value.replace(",","."));
              change(i,{...l,amount: Number.isFinite(amount) && amount>0 ? amount : undefined});
            }}/>
          </label>}
        </div>}
      </details>
      {!expanded[i] && !l.ingredient && !!guesses[i]?.amount && <button type="button"
        className="min-h-11 font-semibold text-primary-700 underline dark:text-primary-300" onClick={()=>{
          const g = guesses[i]!;
          change(i,{...l,ingredient:g.item.id,unit:g.item.unit,amount:g.amount});
        }}>Confirmer {guesses[i]?.amount} {guesses[i]?.item.unit}</button>}
      </div>
    </div>)}
    <p>Alimentaire <strong>{euros(foodTotal({...bill,lines}))}</strong></p>
    {!ok && <p role="alert">Complétez la quantité des ingrédients associés.</p>}
    {checkout && <ReceiptStock
      bill={{...bill,lines}} today={checkout.today} dates={checkout.dates} previous={checkout.previous}
      catalog={catalog} busy={busy || !ok} write={write}/>}
    <button type="button" className={edit || !lines.some(l=>l.ingredient) ? button : "w-full min-h-11 underline"} disabled={!ok} onClick={()=>write({action:edit?"edit":"add",...edit,
      bill:{shop:bill.shop,day:bill.day,time:bill.time,articles:bill.articles,total:bill.total,lines}})}>
      {edit ? "Enregistrer les modifications" : "Enregistrer le ticket seul"}
    </button>
  </fieldset>;
}

export function ReceiptBudget({text}: {text:string}) {
  const [data,setData] = useState<Budget>();
  const [ingredients,setCatalog] = useState<Ingredient[]>([]);
  const catalog = useMemo(()=>new Map(ingredients.map(i=>[i.id,i])),[ingredients]);
  const today = useToday();
  const dates = useMemo(()=>dateHistory(data?.bills ?? []),[data]);
  const links = useMemo(()=>receiptLinks(data?.bills ?? []),[data]);
  const categories = useMemo(()=>receiptCategories(data?.bills ?? []),[data]);
  const [synced,setSynced] = useState<Record<number,CheckoutSummary>>({});
  const [editing,setEditing] = useState<number>();
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  const [search,setSearch] = useState("");
  const [refresh,setRefresh] = useState(0);
  const [viewed,setViewed] = useState<Record<number,boolean>>({});
  const [draft,setDraft] = useState<{value:string;base:number|null}>();
  const live = useKitchenRevision("shopping home",busy || !!editing);
  const parsed = useMemo(()=>parseBills(text),[text]);
  const url = apiUrl("/api/budget");
  useEffect(()=>{
    if (busy) return;
    const controller = new AbortController();
    fetch(url,{signal:controller.signal,cache:"no-store"}).then(r=>r.ok?r.json():Promise.reject())
      .then(value=>{if(!controller.signal.aborted) setData(value);})
      .catch(()=>{if(!controller.signal.aborted) setError("Budget indisponible.");});
    return ()=>controller.abort();
  },[url,refresh,live,busy]);
  const hasText = !!text || !!editing || Object.values(viewed).some(Boolean);
  useEffect(()=>{
    if (!hasText || ingredients.length) return;
    const controller = new AbortController();
    fetch(apiUrl("/api/ingredients?view=picker"),{signal:controller.signal}).then(r=>r.ok?r.json():Promise.reject()).then(setCatalog)
      .catch(()=>{if(!controller.signal.aborted) setError("Catalogue indisponible. Rechargez la page.");});
    return ()=>controller.abort();
  },[hasText,refresh,ingredients.length]);
  const write: Write = async payload => {
    if (!data || busy) return;
    setBusy(true);setError("");
    try {
      const r=await fetch(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...payload,home:data.home})});
      if(!r.ok) setError((await r.json()).error || "Vérifiez les lignes.");
      else if ("action" in payload && (payload.action==="store" || payload.action==="checkout")) {
        const result:CheckoutSummary = await r.json();
        setSynced(old=>({...old,[result.id]:result}));
      }
      if (r.ok && "action" in payload && payload.action==="limit") setDraft(undefined);
      if (r.ok || r.status===409) setEditing(undefined);
    } catch { setError("Résultat non confirmé. Actualisez le budget."); }
    finally {setBusy(false);}
  };
  const problem = error && <p role="alert">{error} <button type="button" className="underline" onClick={()=>{setError("");setRefresh(x=>x+1);}}>Actualiser</button></p>;
  if(!data) return problem || <p>Chargement du budget…</p>;
  const weeks = new Map<string,number>();
  for (const bill of data.bills) {
    const monday = format(startOfWeek(parseISO(bill.day),{weekStartsOn:1}),"yyyy-MM-dd");
    weeks.set(monday,(weeks.get(monday) ?? 0)+foodTotal(bill));
  }
  const known = new Map(data.bills.map(b=>[billKey(b),b]));
  const stock = (b:Budget["bills"][number])=><ReceiptStock today={today} dates={dates} key={b.id+"-"+b.revision} bill={b} previous={data.previous}
    synced={synced[b.id]} catalog={catalog} busy={busy} write={write}/>;
  const history = !search.trim() ? [] : data.bills.flatMap(b=>b.lines.map(l=>({...l,shop:b.shop,day:b.day})))
    .filter(l=>search.trim() && plain(l.label+" "+l.shop).includes(plain(search.trim())));
  return <section className="space-y-4">
    {problem}
    {text && <p className="text-sm">Lecture locale · {parsed.receipts.length} ticket(s) · {parsed.duplicates} doublon(s) ignoré(s). Seules les lignes et informations de vente confirmées sont partagées avec le foyer.</p>}
    {text && (!parsed.receipts.length || !!parsed.unreadable) && <p role="alert">Format incomplet ou non reconnu. Vérifiez le magasin, la date, la caisse, le total et le nombre d’articles dans le texte.</p>}
    {parsed.receipts.map((bill,i)=>known.has(billKey(bill)) ?
      <div key={i}>Déjà enregistré · {date(bill.day)} · {euros(bill.total)}
        {stock(known.get(billKey(bill))!)}
      </div> :
      <Review checkout={{dates,previous:data.previous,today,categories}} links={links} key={data.home+JSON.stringify(bill)+i} bill={bill} catalog={catalog} busy={busy} write={write}/>)}
    <details className="space-y-3 rounded-2xl bg-white p-4 shadow-sm dark:bg-gray-800">
      <summary className="cursor-pointer font-bold">Budget du foyer · {data.bills.length} ticket(s)</summary>
      <form className="space-y-2" onSubmit={e=>{
        e.preventDefault();
        const raw=String(new FormData(e.currentTarget).get("limit")).trim().replace(",",".");
        if(raw && !/^\d+([.]\d{1,2})?$/.test(raw)) return setError("Budget invalide.");
        void write({action:"limit",previous:draft ? draft.base : data.limit,limit:raw?Math.round(Number(raw)*100):null});
      }}>
        <label>Objectif hebdomadaire (€)
          <input className={field} name="limit" inputMode="decimal" placeholder="Sans limite" value={draft?.value ?? (data.limit ? data.limit/100 : "")}
            onChange={e=>setDraft({value:e.target.value,base:draft ? draft.base : data.limit})}/>
        </label>
        {draft && draft.base!==data.limit && <p role="alert">Budget du foyer modifié · {data.limit ? euros(data.limit) : "sans limite"}.
          <button type="button" className="ml-1 underline" onClick={()=>setDraft(undefined)}>Reprendre ce montant</button>
        </p>}
        <button disabled={busy || (!!draft && draft.base!==data.limit)} className={button}>Enregistrer le budget</button>
      </form>
      {data.bills.length>0 && <>
        <p>Tickets affichés · {euros(data.bills.reduce((sum,b)=>sum+b.total,0))} dont {euros(data.bills.reduce((sum,b)=>sum+foodTotal(b),0))} alimentaires</p>
        <details><summary>Dépenses alimentaires par semaine</summary>
          {[...weeks].map(([monday,sum])=><p key={monday} className="py-1 text-sm">Du {date(monday)} · {euros(sum)}
            {data.limit && sum > data.limit && " · au-dessus de l’objectif actuel"}</p>)}
        </details>
        <input className={field} type="search" placeholder="Produit ou magasin" aria-label="Historique des prix" value={search} onChange={e=>setSearch(e.target.value)}/>
        {search.trim() ? history.length ? history.map((l,i)=><p key={i} className="text-sm">{date(l.day)} · {l.shop} · {l.label} · {euros(l.cents/l.count)} par article</p>) : <p>Aucun résultat.</p> :
          data.bills.map(b=><details key={b.id} className="border-t py-2 text-sm" onToggle={e=>{
            const open=e.currentTarget.open;
            setViewed(old=>({...old,[b.id]:open}));
            if (!open && editing===b.id) setEditing(undefined);
          }}>
            <summary>{date(b.day)} · {b.shop} · {euros(b.total)}</summary>
            {viewed[b.id] && <>
            {editing !== b.id && stock(b)}
            {editing === b.id && !!b.stored_lines.length && <p>Corrigez les quantités déjà rangées directement dans le garde-manger.</p>}
            {editing === b.id ? <Review key={b.revision} bill={b} edit={{id:b.id,revision:b.revision}} catalog={catalog} write={write} busy={busy}/> :
              b.lines.map((l,i)=><p key={i}>{l.count} × {l.label} · {euros(l.cents)}{!l.food && " · hors budget"}</p>)}
            <button type="button" disabled={busy} className="block py-3 font-semibold" onClick={()=>setEditing(editing===b.id?undefined:b.id)}>
              {editing===b.id?"Annuler":"Modifier les associations et catégories"}
            </button>
            <button type="button" disabled={busy} className="py-3 text-red-600" onClick={()=>{if(confirm("Supprimer ce ticket et ses prix pour tout le foyer ? Les stocks resteront inchangés. Un nouvel import permettra un nouveau rangement.")) void write({action:"remove",id:b.id,revision:b.revision});}}>Supprimer le ticket</button>
            </>}
          </details>)}
        {data.bills.length===200 && <p>Les 200 derniers tickets sont affichés.</p>}
      </>}
    </details>
  </section>;
}
