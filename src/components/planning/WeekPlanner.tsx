"use client";

import { useRef, useState } from "react";
import { format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { Lock, LockOpen, RefreshCw, CalendarDays } from "lucide-react";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { euros } from "@/lib/receipt-budget";
import { apiUrl } from "@/lib/api";
import { timeoutSignal } from "@/lib/abort";
import { newRequestId } from "@/lib/request-id";
import { totalPortions, type Diners } from "@/lib/family-meal";
import type { Household } from "@/lib/household";
import { cheaperMeal, optimizeWeek, generateWeek, slotKey, type Picked, type Slot, type WeekData } from "@/lib/week-plan";
import { WeekSettings } from "./WeekSettings";
import { criteria, foodInfo, groupNames, groups, participants, type Preferences } from "@/lib/week-preferences";
import { DinersPicker, everyone } from "./DinersPicker";

const modes = ["Dîners", "Déjeuners", "Les deux"] as const;
type Mode = typeof modes[number];
function schedule(days: string[], mode: Mode) {
  const slots: Slot[] = [];
  for (const date of days) {
    if (mode !== "Dîners") slots.push({ date, meal_type: "dejeuner" });
    if (mode !== "Déjeuners") slots.push({ date, meal_type: "diner" });
  }
  return slots;
}
const toggle = (list: string[], key: string) => list.includes(key) ? list.filter(k => k !== key) : [...list, key];
const action = "min-h-11 rounded-full px-3 text-sm font-semibold text-primary-700 dark:text-primary-300";

export function WeekPlanner({ days, today, home, me, saved }: {
  days: string[]; today: string; home: Household; me?: number; saved: (message: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<WeekData>();
  const [mode, setMode] = useState<Mode>("Dîners");
  const [diners, setDiners] = useState<Diners>(() => everyone(home));
  const [custom,setCustom]=useState<Record<string,Diners>>({});
  const [draft,setDraft]=useState<Preferences>();
  const [picks, setPicks] = useState<Picked[]>([]);
  const [locked, setLocked] = useState<string[]>([]);
  const [skip, setSkip] = useState<string[]>([]);
  const [reuse, setReuse] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [compare,setCompare]=useState("");
  const [notice, setNotice] = useState("");
  const attempt = useRef<{ key: string; ids: string[] } | null>(null);
  const reading = useRef(0);
  const future = days.filter(day => day >= today);
  const slots = schedule(future, mode);
  const portions = totalPortions(diners);
  const budget = data?.budget;
  const estimated = (budget?.bookedCost ?? 0) + picks.reduce((total,p)=>total+(p.cost ?? 0),0);
  const paid = budget?.paid ?? 0;
  const projected = paid + estimated;
  const products = new Map<string,string>();
  for (const pick of picks) {
    for (const key of pick.purchases ?? []) products.set(key,pick.recipe.foods[pick.recipe.needs.findIndex(n=>n.key===key)]);
  }
  const counts={meat:0,fish:0,vegetarian:0};
  const known=new Map(data?.recipes.map(dish=>[dish.id,dish]));
  for (const id of [...(data?.booked.map(b=>b.recipe_id) ?? []),...picks.map(p=>p.recipe.id)]) {
    const dish=id && known.get(id);
    if (dish) counts[foodInfo(dish.name,dish.foods).group]++;
  }
  const partial = budget?.incomplete || picks.some(p=>p.incomplete);
  const url = apiUrl("/api/week-plan");

  const solo = (people: Diners) => people.members.length === 1 && people.members[0].id === me && !people.guests && !people.profiles.length;
  const options = (value:WeekData,people:Diners,useRest:boolean,overrides:Record<string,Diners>,scope:Slot[])=>({
    ...value,preps:useRest?value.preps:[],
    attendance:Object.fromEntries(scope.map(slot=>{
      const present=overrides[slotKey(slot)] ?? people;
      return [slotKey(slot),{portions:totalPortions(present),solo:solo(present),
        tastes:value.preferences ? participants(value.preferences,present) : []}];
    })),
  });
  const load = async () => {
    const id = ++reading.current;
    const people = everyone(home);
    setOpen(true); setData(undefined); setError(""); setNotice(""); setDiners(people);
    setCompare(""); setSkip([]); setLocked([]); setPicks([]); setDraft(undefined); setCustom({});
    try {
      const res = await fetch(url + "?start=" + days[0], { signal: timeoutSignal(15000) });
      if (!res.ok) throw Error();
      const value: WeekData = await res.json();
      if (id !== reading.current) return;
      if(value.preferences?.home!==home.id) throw Error();
      setData(value);
      setPicks(generateWeek(options(value,people,reuse,{},slots), slots, totalPortions(people)));
    } catch { if (id === reading.current) setError("Impossible de charger la semaine."); }
  };
  function update(nextMode: Mode, people: Diners, omitted: string[], only?: string, renew = false, reuseNext = reuse, overrides = custom, current = data) {
    if (!current) return;
    const scope = schedule(future, nextMode).filter(s => !omitted.includes(slotKey(s)));
    const fixed = picks.filter(p => locked.includes(slotKey(p)) || (only && slotKey(p) !== only));
    const next = generateWeek(options(current,people,reuseNext,overrides,scope), scope, totalPortions(people), fixed, renew ? picks : []);
    setCompare(""); setPicks(next); setDiners(people); setMode(nextMode); setSkip(omitted);
    setLocked(locked.filter(k => next.some(p => slotKey(p) === k &&
      picks.some(old => slotKey(old) === k && old.prep?.id === p.prep?.id && old.recipe.id === p.recipe.id))));
    setNotice(fixed.some(p=>locked.includes(slotKey(p)) && !next.some(n=>slotKey(n)===slotKey(p) && n.prep?.id===p.prep?.id && n.recipe.id===p.recipe.id)) ? "Un repas verrouillé est devenu incompatible avec vos choix. Vérifiez la sélection." : renew && next.every(n => picks.some(p => slotKey(n) === slotKey(p) && n.recipe.id === p.recipe.id && n.prep?.id === p.prep?.id))
      ? "Aucune autre combinaison disponible avec ces choix." : "");
  }
  const changePeople=(key:string,next?:Diners)=>{
    const overrides={...custom};
    if (next) overrides[key]=next;
    else delete overrides[key];
    setCustom(overrides);
    update(mode,diners,skip,undefined,false,reuse,overrides);
  };
  const saveSettings=async()=>{
    if(!draft || !me || !data || busy) return;
    setBusy(true);setError("");
    try {
      const res=await fetch(url,{method:"PUT",headers:{"Content-Type":"application/json"},signal:timeoutSignal(15000),
        body:JSON.stringify({home:home.id,revision:draft.revision,rules:draft.rules,mine:draft.people["m"+me],
          profiles:home.profiles.map(p=>({id:p.id,tastes:draft.people["p"+p.id]}))})});
      if(!res.ok){setError((await res.json()).error || "Vérifiez les réglages.");return;}
      const next={...data,preferences:await res.json() as Preferences};
      setData(next);setDraft(undefined);
      update(mode,diners,skip,undefined,false,reuse,custom,next);
    } catch {setError("Réglages non confirmés. Actualisez la semaine.");}
    finally {setBusy(false);}
  };
  const submit = async () => {
    if (busy || !picks.length || draft) return;
    const meals = picks.map(({ date, meal_type, recipe, prep }) => {
      const present=custom[slotKey({date,meal_type})] ?? diners;
      return {date,meal_type,prep_id:prep?.id,family_prep:prep && !solo(present)?true:undefined,
        recipe_id:recipe.id,...present,home:home.id};
    });
    const key = JSON.stringify(meals);
    if (attempt.current?.key !== key) attempt.current = { key, ids: meals.map(() => newRequestId()) };
    const ids = attempt.current.ids;
    setBusy(true); setError("");
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, signal: timeoutSignal(25000),
        body: JSON.stringify({ start: days[0], meals: meals.map((m,i) => ({ ...m, request_id: ids[i] })) }) });
      if (!res.ok) { setError((await res.json()).error || "Vérifiez les repas."); return; }
      attempt.current = null;
      setOpen(false);
      saved(meals.length + " repas ajouté" + (meals.length > 1 ? "s" : "") + (picks.some(p => p.prep) ? " au planning." : " au planning du foyer."));
    } catch { setError("Enregistrement non confirmé. Réessayez sans modifier la sélection."); }
    finally { setBusy(false); }
  };
  const free = slots.filter(s => !data?.booked.some(b => slotKey(b) === slotKey(s)));
  const optimized=data && compare==="week" && !draft
    ? optimizeWeek(options(data,diners,reuse,custom,slots),picks,portions,locked) : null;
  const alternative=data && compare && compare!=="week" && !draft ? cheaperMeal(options(data,diners,reuse,custom,slots),picks,compare,portions) : undefined;
  return <>
    <button type="button" onClick={load} className="mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-full bg-primary-500 font-semibold text-white">
      <CalendarDays size={18} aria-hidden /> Organiser ma semaine
    </button>
    <BottomSheet open={open} title="Organiser ma semaine" onClose={() => { if (!busy) { reading.current++; setOpen(false); } }}>
      {!data && !error && <p role="status">Calcul des repas de saison…</p>}
      {data && <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
        <div className="flex flex-wrap gap-1">
          {modes.map(m => <button type="button" key={m} aria-pressed={mode === m} onClick={() => update(m, diners, skip)}
            className={action + " aria-pressed:bg-primary-100 dark:aria-pressed:bg-primary-900"}>{m}</button>)}
        </div>
        {data.preferences && me && <WeekSettings home={home} me={me} value={draft??data.preferences}
          onChange={setDraft} dirty={!!draft} save={saveSettings} reset={()=>setDraft(undefined)}/>}
        {draft && <p role="status">Enregistrez les réglages pour actualiser les propositions.</p>}
        {data.preferences && slots.some(s=>criteria(participants(data.preferences!,custom[slotKey(s)]??diners)).strict) &&
          <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-950">Restrictions actives. Les restes sont écartés pour les convives concernés. Vérifiez les recettes, les étiquettes et les traces, y compris pour les repas déjà prévus.</p>}
        <div className="space-y-1 rounded-2xl bg-primary-50 p-3 text-sm dark:bg-primary-950">
          <strong>{picks.length} repas · {picks.filter(p=>p.prep).length} avec des restes · {picks.filter(p=>p.urgent).length} avec des produits à finir</strong>
          {groups.map(key=>{
            const goal=data.preferences?.rules.targets[key];
            return goal!=null && <p key={key}>{groupNames[key]} · {counts[key]} repas classé(s) sur {goal} souhaité(s)</p>;
          })}
          {products.size ? <details>
            <summary className="cursor-pointer py-2 font-semibold">{products.size} ingrédient(s) à acheter pour ces propositions</summary>
            <p>{[...products.values()].join(", ")}</p>
          </details> : !!picks.length && <p>Aucun achat supplémentaire pour ces propositions.</p>}
          {budget && <>
            <p>Déjà payé · {euros(paid)} · Achats prévus · {partial && estimated===0 ? "Prix à renseigner" : (partial ? "au moins " : "")+euros(estimated)}</p>
            {budget.cap && <p className="font-semibold">Objectif · {euros(budget.cap)} · {projected>budget.cap ?
              "Dépassement estimé de "+euros(projected-budget.cap) :
              partial ? "Solde avant achats "+euros(budget.cap-paid) : "Marge estimée "+euros(budget.cap-projected)}</p>}
            <p className="text-xs">{partial ? "Des prix manquent. Le total est partiel." : "Selon les prix de vos tickets."} Repas déjà prévus inclus, hors ajouts manuels à acheter.</p>
          </>}
        </div>
        {!draft && picks.some(p=>!p.prep && !locked.includes(slotKey(p))) && (
          <div className="space-y-2 text-sm">
            <button type="button" className={action+" w-full border"} aria-expanded={compare==="week"}
              onClick={()=>{setNotice("");setCompare(compare==="week"?"":"week");}}>
              {compare==="week" ? "Fermer la comparaison" : "Optimiser la semaine"}
            </button>
            {compare==="week" && (optimized ? (
              <div role="status" className="space-y-2 rounded-2xl bg-primary-50 p-3 dark:bg-primary-950">
                <strong>{optimized.saving===null ? "Prix incomplets · économie non chiffrée" :
                  optimized.saving>0 ? euros(optimized.saving)+" d’économie estimée" : "Même coût estimé"}</strong>
                {optimized.saving!==null && <p>Achats prévus · {euros(optimized.before.cost)} → {euros(optimized.after.cost)}</p>}
                <p>Ingrédients à acheter · {optimized.before.keys.size} → {optimized.after.keys.size}<br/>
                  Pour un seul repas · {optimized.before.singles} → {optimized.after.singles}<br/>
                  Produits à finir utilisés · {optimized.before.urgent.size} → {optimized.after.urgent.size}</p>
                <p className="text-xs">Mêmes convives et portions. Repas verrouillés et restes conservés.</p>
                {optimized.next.map((p,i)=>p.recipe.id!==picks[i].recipe.id &&
                  <p key={slotKey(p)} className="break-words border-t pt-2">
                    <strong>{format(parseISO(p.date),"EEE d MMM",{locale:fr})} · {p.meal_type==="diner"?"Soir":"Midi"}</strong><br/>
                    {picks[i].recipe.name} → {p.recipe.name}
                  </p>)}
                <button type="button" className="min-h-11 w-full rounded-xl bg-primary-600 px-3 font-semibold text-white"
                  onClick={()=>{setPicks(optimized.next);setCompare("");setNotice("Proposition appliquée. Vérifiez les repas avant de les ajouter au planning.");}}>
                  Appliquer à la proposition
                </button>
              </div>
            ) : <p role="status">Aucune amélioration trouvée avec ces choix. Votre proposition reste inchangée.</p>)}
          </div>
        )}
        <details>
          <summary className="cursor-pointer py-2 font-semibold">Convives par défaut · {portions.toLocaleString("fr-FR")} {portions > 1 ? "portions" : "portion"} par repas</summary>
          <DinersPicker home={home} me={me} value={diners} onChange={d => update(mode, d, skip)} disabled={busy} />
        </details>
        {!!data.preps?.length &&
          <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" checked={reuse}
            onChange={event => { setReuse(event.target.checked); update(mode, diners, skip, undefined, false, event.target.checked); }} />
            Utiliser les restes au frais si les portions suffisent à tous
          </label>}
        {(!portions || portions > 100) && <p role="alert">Choisissez entre 0,01 et 100 portions dans « Convives ».</p>}
        <p className="text-sm">Les repas prévus sont conservés. Verrouillez vos idées avant de relancer. Les verrous sont valables pendant cette sélection.</p>
        <button type="button" disabled={!picks.some(p => !locked.includes(slotKey(p)))} className={action + " border disabled:opacity-40"}
          onClick={() => update(mode, diners, skip, undefined, true)}>Relancer les propositions</button>
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {slots.map(s => {
          const key = slotKey(s), pin = locked.includes(key), off = skip.includes(key);
          const booked = data.booked.filter(b => slotKey(b) === key);
          const item = picks.find(p => slotKey(p) === key);
          const present=custom[key] ?? diners;
          const amount=totalPortions(present);
          const label = format(parseISO(s.date), "EEE d MMM", { locale: fr }) + (s.meal_type === "diner" ? " · Soir" : " · Midi");
          return <div key={key} className="rounded-2xl bg-warm-50 px-3 py-2 dark:bg-gray-800">
            <div className="flex items-center justify-between gap-1 text-sm">
              <strong className="capitalize">{label}</strong>
              {booked.length ? <span>Déjà prévu</span> :
                <button className={action+" disabled:opacity-40"} disabled={pin} type="button" onClick={() => update(mode, diners, toggle(skip,key), key)}>{off ? "Inclure" : "Passer"}</button>}
            </div>
            {!booked.length && !off && <details className="text-sm">
              <summary className="cursor-pointer py-2">{custom[key]?"Convives modifiés":"Convives"} · {amount.toLocaleString("fr-FR")} {amount>1?"portions":"portion"}</summary>
              <DinersPicker home={home} me={me} value={present} onChange={d=>changePeople(key,d)} disabled={busy}/>
              {custom[key] && <button type="button" className={action} onClick={()=>changePeople(key)}>Reprendre les convives par défaut</button>}
            </details>}
            {booked.length ? booked.map((b,i) => <p key={i}>{b.name}</p>) : item ?
              <div className="flex items-center gap-1">
                <div className="min-w-0 flex-1"><p className="break-words font-semibold">{item.recipe.name}</p>
                  {!item.prep && <details className="text-xs">
                    <summary className="cursor-pointer py-2">{groupNames[foodInfo(item.recipe.name,item.recipe.foods).group]} · {item.recipe.minutes ? item.recipe.minutes+" min" : "Durée inconnue"} · Ingrédients</summary>
                    <p>{item.recipe.foods.join(", ")}</p>
                  </details>}
                  {budget && !item.prep && item.recipe.needs.some(n=>budget.prices[n.key]) && (() => {
                    const total = item.recipe.needs.reduce((sum,n)=>sum+(budget.prices[n.key] ?? 0)*n.quantity,0);
                    const unknown = item.recipe.needs.some(n=>!budget.prices[n.key]);
                    return <p className="text-xs">{unknown ? "Prix partiel" : "Ingrédients"} · {euros(total*amount)} · {euros(total)}/portion</p>;
                  })()}
                  {item.prep ? <p className="text-xs font-semibold text-primary-700 dark:text-primary-300">Reste au frais · à finir le {format(parseISO(item.prep.use_by), "dd/MM")} · aucun achat</p> :
                    <p className="text-xs">{item.covered}/{item.recipe.needs.length} ingrédients en stock{item.urgent && " · À utiliser vite"}
                      {!!item.shared && " · Paquet partagé avec un autre repas"}</p>}</div>
                <button type="button" aria-label={"Changer " + label} className="grid size-11 shrink-0 place-items-center disabled:opacity-30" disabled={pin}
                  onClick={() => update(mode, diners, skip, key, true)}><RefreshCw size={17} /></button>
                <button type="button" aria-label={(pin ? "Déverrouiller " : "Verrouiller ") + label} aria-pressed={pin} onClick={() => {setCompare("");setLocked(toggle(locked,key));}}
                  className="grid size-11 shrink-0 place-items-center rounded-full aria-pressed:bg-primary-100 aria-pressed:text-primary-800">
                  {pin ? <Lock size={18} /> : <LockOpen size={18} />}</button>
              </div> : <p className="text-sm">{off ? "Créneau ignoré" : "Aucun autre plat de saison compatible. Vérifiez les convives et les réglages."}</p>}
            {item && !item.prep && !pin && !draft && <div className="text-sm">
              <button type="button" className="min-h-11 font-semibold text-primary-700 underline dark:text-primary-300"
                onClick={()=>setCompare(compare===key?"":key)}>{compare===key?"Fermer la comparaison":"Chercher moins cher"}</button>
              {compare===key && (alternative ? <div className="rounded-xl border p-3" role="status">
                <strong>{alternative.replacement.recipe.name} · {euros(alternative.saving)} de moins sur les achats prévus</strong>
                <p>{alternative.replacement.prep?"Reste au frais":alternative.replacement.recipe.foods.join(", ")}</p>
                <button type="button" className="mt-2 min-h-11 rounded-xl bg-primary-600 px-3 text-white" onClick={()=>{
                  setPicks(alternative.next);setCompare("");setNotice("Économie estimée sur les achats de la semaine · "+euros(alternative.saving));
                }}>Choisir ce plat</button>
              </div> : <p role="status">{picks.some(p=>p.incomplete)?"Des prix manquent pour comparer les paniers. Complétez les associations sur vos tickets.":"Aucun plat compatible moins cher trouvé avec les prix connus."}</p>)}
            </div>}
          </div>;
        })}
        {!free.length && <p>Ces créneaux sont déjà remplis.</p>}
        <button type="button" disabled={!picks.length || !!draft || free.some(s=>!skip.includes(slotKey(s)) && (totalPortions(custom[slotKey(s)]??diners)<=0 || totalPortions(custom[slotKey(s)]??diners)>100))} onClick={submit}
          className="sticky bottom-0 min-h-12 rounded-full bg-primary-500 font-semibold text-white disabled:opacity-50">
          {busy ? "Enregistrement…" : "Ajouter " + picks.length + " repas au planning"}
        </button>
      </fieldset>}
      {error && <p role="alert">{error} <button type="button" onClick={load} className={action}>Actualiser</button></p>}
    </BottomSheet>
  </>;
}
