"use client";

import { Minus, Plus } from "lucide-react";
import type { Household } from "@/lib/household";
import { shareText, stepShare, totalPortions, type Diners } from "@/lib/family-meal";
import { portionsText } from "@/lib/meal-prep";

/** Convives par défaut : tout le foyer, chaque profil avec sa portion habituelle. */
export const everyone = (home: Household): Diners => ({
  members: home.members.map((m) => ({ id: m.id, portions: 1 })),
  profiles: home.profiles.map((p) => ({ id: p.id, portions: Number(p.portions) || 1 })),
  guests: 0,
});

/** Le foyer compte d'autres convives possibles que l'utilisateur */
export const isFamily = (home: Household | null | undefined) => !!home && (home.members.length > 1 || home.profiles.length > 0);

function Stepper({ label, value, min, max = 10, step = 0.5, onChange, disabled }: {
  label: string; value: number; min: number; max?: number; step?: number; onChange: (value: number) => void; disabled?: boolean;
}) {
  const button = "flex h-9 w-9 items-center justify-center rounded-full bg-warm-50 text-ink disabled:opacity-40 dark:bg-gray-800 dark:text-white";
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      <button type="button" className={button} disabled={disabled || value <= min} aria-label={`Moins pour ${label}`} onClick={() => onChange(stepShare(value, -step * 2, min, max))}>
        <Minus size={16} aria-hidden="true" />
      </button>
      <span className="w-8 text-center font-numeric text-[15px] font-semibold" aria-live="polite">{shareText(value)}</span>
      <button type="button" className={button} disabled={disabled || value >= max} aria-label={`Plus pour ${label}`} onClick={() => onChange(stepShare(value, step * 2, min, max))}>
        <Plus size={16} aria-hidden="true" />
      </button>
    </span>
  );
}

/** « Pour qui ? » : membres et profils qui mangent, leur part, et les invités. */
export function DinersPicker({ home, me, value, onChange, disabled }: {
  home: Household;
  me: number | undefined;
  value: Diners;
  onChange: (value: Diners) => void;
  disabled?: boolean;
}) {
  const people = [
    ...home.members.map((m) => ({ kind: "members" as const, id: m.id, name: m.id === me ? `${m.name} (moi)` : m.name, usual: 1 })),
    ...home.profiles.map((p) => ({ kind: "profiles" as const, id: p.id, name: p.name, usual: Number(p.portions) || 1 })),
  ];
  const total = totalPortions(value);
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="mb-1 text-sm font-semibold text-ink dark:text-white">Pour qui ?</legend>
      <ul className="flex flex-col divide-y divide-warm-100 rounded-2xl bg-warm-50/60 px-3 dark:divide-gray-800 dark:bg-gray-800/40">
        {people.map((person) => {
          const entry = value[person.kind].find((d) => d.id === person.id);
          const toggle = () => onChange({
            ...value,
            [person.kind]: entry ? value[person.kind].filter((d) => d.id !== person.id) : [...value[person.kind], { id: person.id, portions: person.usual }],
          });
          const setShare = (portions: number) => onChange({
            ...value, [person.kind]: value[person.kind].map((d) => (d.id === person.id ? { ...d, portions } : d)),
          });
          return (
            <li key={`${person.kind}-${person.id}`} className="flex min-h-[52px] items-center gap-3 py-1.5">
              <label className="flex min-w-0 flex-1 items-center gap-3">
                <input type="checkbox" checked={!!entry} onChange={toggle} className="h-5 w-5 shrink-0 accent-primary-500" />
                <span className={`truncate text-[15px] ${entry ? "font-semibold" : "text-muted line-through dark:text-gray-500"}`}>{person.name}</span>
              </label>
              {entry && <Stepper label={person.name} value={entry.portions} min={0.5} onChange={setShare} />}
            </li>
          );
        })}
        <li className="flex min-h-[52px] items-center gap-3 py-1.5">
          <span className="flex-1 text-[15px]">Invités</span>
          <Stepper label="les invités" value={value.guests} min={0} max={50} step={1} onChange={(guests) => onChange({ ...value, guests })} />
        </li>
      </ul>
      <p className="text-sm text-muted dark:text-gray-400" aria-live="polite">
        {total > 100 ? "100 portions maximum pour un repas." : total > 0 ? `${portionsText(total)} au total` : "Choisissez au moins un convive."}
      </p>
    </fieldset>
  );
}
