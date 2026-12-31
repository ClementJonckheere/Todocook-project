"use client";

import { bases, greens, makePlate, proteins, sauces, type Plate } from "@/lib/plate";
import { outOfSeason } from "@/lib/season";

function Options<T extends string>({ label, items, selected, pick, outside = [] }: {
  label: string; items: readonly T[]; selected: readonly T[]; pick: (value: T) => void; outside?: string[];
}) {
  return <fieldset>
    <legend className="mb-1 text-sm font-semibold">{label}</legend>
    <div className="flex flex-wrap gap-1.5">
      {items.map(item => <button key={item} type="button" aria-pressed={selected.includes(item)} onClick={() => pick(item)}
        className="min-h-11 rounded-2xl border border-warm-300 px-3 text-sm aria-pressed:border-primary-600 aria-pressed:bg-primary-100 aria-pressed:font-semibold aria-pressed:text-primary-800 dark:border-gray-600">
        {item}{outside.includes(item) && <span className="block text-xs">Hors saison</span>}
      </button>)}
    </div>
  </fieldset>;
}

export function PlatePicker({ value, date, update, choose }: {
  value: Plate; date: string; update: (plate: Plate) => void; choose: () => void;
}) {
  const draft = makePlate(value);
  const outside = outOfSeason([...greens], date);
  const choices = [...greens].sort((a, b) => Number(outside.includes(a)) - Number(outside.includes(b)));
  return <section aria-label="Composer mon plat" className="flex flex-col gap-3">
    <Options label="Base" items={bases} selected={[value.base]} pick={base => update({ ...value, base })} />
    <Options label="Avec" items={proteins} selected={[value.protein]} pick={protein => update({ ...value, protein })} />
    <Options label="Légumes au choix" items={choices} selected={value.vegetables} outside={outside}
      pick={v => update({ ...value, vegetables: value.vegetables.includes(v)
        ? value.vegetables.filter(item => item !== v) : [...value.vegetables, v] })} />
    <Options label="Assaisonnement" items={sauces} selected={[value.sauce]} pick={sauce => update({ ...value, sauce })} />
    <p aria-live="polite" className="text-sm">{draft?.name ?? "Sélectionnez au moins un légume."}</p>
    <button type="button" disabled={!draft} onClick={choose} className="min-h-12 rounded-full bg-primary-500 font-semibold text-white disabled:opacity-50">
      Voir la recette{draft && " · " + draft.minutes + " min"}
    </button>
  </section>;
}
