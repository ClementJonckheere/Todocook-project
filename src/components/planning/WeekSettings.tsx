"use client";
import { useState } from "react";
import type { Household } from "@/lib/household";
import { groups, groupNames, neutral, type Preferences, type Tastes } from "@/lib/week-preferences";

const field="mt-1 block w-full min-w-0 rounded-xl border bg-white p-2 text-base dark:bg-gray-900";
const days=["Lundi","Mardi","Mercredi","Jeudi","Vendredi","Samedi","Dimanche"];
const labels={likes:"À privilégier",dislikes:"À éviter si possible",exclude:"À exclure · allergies et restrictions"};

export function WeekSettings({home,me,value,onChange,dirty,save,reset}:{
  home:Household;me:number;value:Preferences;onChange:(p:Preferences)=>void;
  dirty:boolean;save:()=>void;reset:()=>void;
}) {
  const [person,setPerson]=useState("m"+me);
  const {rules,people}=value;
  const tastes=person==="guests"?rules.guests:people[person] ?? neutral;
  const change=(patch:Partial<Tastes>)=>{
    const next={...tastes,...patch};
    onChange(person==="guests"?{...value,rules:{...rules,guests:next}}:{...value,people:{...people,[person]:next}});
  };
  return <details className="rounded-2xl border px-3 text-sm">
    <summary className="cursor-pointer py-3 font-semibold">Goûts, restrictions et temps disponible{dirty && " · à enregistrer"}</summary>
    <div className="space-y-3 pb-3">
      <p>Ces réglages sont visibles par le foyer et concernent les nouvelles propositions de la semaine. Chaque adulte règle ses propres goûts.</p>
      <label className="block font-semibold">Pour qui ?
        <select className={field} value={person} onChange={e=>setPerson(e.target.value)}>
          <option value={"m"+me}>Moi</option>
          {home.profiles.map(p=><option key={p.id} value={"p"+p.id}>{p.name}</option>)}
          <option value="guests">Invités du foyer</option>
        </select>
      </label>
      <label className="block">Régime
        <select className={field} value={tastes.diet} onChange={e=>change({diet:e.target.value as Tastes["diet"]})}>
          <option value="all">Sans restriction</option><option value="noPork">Sans porc</option>
          <option value="noMeat">Sans viande, poisson possible</option><option value="vegetarian">Végétarien</option>
        </select>
      </label>
      <p>Séparez les aliments par des virgules. Indiquez les ingrédients concernés sans ajouter de diagnostic.</p>
      {(["likes","dislikes","exclude"] as const).map(key=><label key={key} className="block">{labels[key]}
        <input className={field} maxLength={400} value={tastes[key]} placeholder={key==="exclude"?"Ex. arachide, noisette":"Ex. poireau, riz"}
          onChange={e=>change({[key]:e.target.value})}/>
      </label>)}
      <p className="rounded-xl bg-amber-50 p-2 text-amber-950">Filtrage indicatif par nom de plat et ingrédients déclarés. En cas d’allergie, vérifiez toujours la composition, les étiquettes et les traces.</p>
      <details>
        <summary className="cursor-pointer py-2 font-semibold">Temps de cuisine par jour</summary>
        <p>Préparation et cuisson par repas. Une limite exclut les recettes de durée inconnue.</p>
        <button type="button" className="min-h-11 underline" onClick={()=>onChange({...value,rules:{...rules,minutes:[30,30,30,30,30,60,60]}})}>30 min en semaine · 1 h le week-end</button>
        {days.map((day,i)=><label className="flex items-center justify-between gap-3" key={day}>{day}
          <select aria-label={day} className={field+" max-w-36"} value={rules.minutes[i]} onChange={e=>onChange({...value,rules:{...rules,minutes:rules.minutes.map((v,j)=>j===i?Number(e.target.value):v)}})}>
            {[0,10,15,20,25,30,40,45,60,75,90,120,180].map(v=><option key={v} value={v}>{v?v+" min":"Libre"}</option>)}
          </select>
        </label>)}
      </details>
      <details>
        <summary className="cursor-pointer py-2 font-semibold">Fréquences souhaitées</summary>
        <p>Objectifs indicatifs pour la semaine. Utilisez le régime ou les exclusions pour interdire un aliment.</p>
        {groups.map(key=><label key={key} className="flex items-center justify-between gap-3">{groupNames[key]}
          <select aria-label={groupNames[key]} className={field+" max-w-32"} value={rules.targets[key]??""} onChange={e=>onChange({...value,rules:{...rules,targets:{...rules.targets,[key]:e.target.value===""?null:Number(e.target.value)}}})}>
            <option value="">Libre</option>{Array.from({length:15},(_,i)=><option key={i} value={i}>{i} repas</option>)}
          </select>
        </label>)}
      </details>
      {dirty && <div className="flex flex-wrap gap-2">
        <button type="button" className="min-h-11 rounded-xl bg-primary-600 px-3 font-semibold text-white" onClick={save}>Enregistrer et recalculer</button>
        <button type="button" className="min-h-11 underline" onClick={reset}>Annuler</button>
      </div>}
    </div>
  </details>;
}
