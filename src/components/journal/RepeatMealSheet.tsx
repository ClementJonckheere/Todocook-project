"use client";

import { useRef, useState } from "react";
import { Check, Minus, Plus } from "lucide-react";
import { format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { apiUrl } from "@/lib/api";
import { journalPantryMessage, MEAL_LABELS, type MealType } from "@/lib/food-journal";
import { lastMealTitle, lineAmount, repeatButtonLabel, repeatDoneMessage, repeatItems, repeatSelection, toRepeatLines, type LastMeal, type RepeatLine } from "@/lib/repeat-meal";
import { clearUnsure, readUnsure, repeatScope, saveUnsure } from "@/lib/unsure-writes";
import { BottomSheet } from "@/components/ui/BottomSheet";

/** Repas repris envoyé sans réponse : lignes, option garde-manger et clés, gardés sur l'appareil. */
interface RepeatWrite {
  lines: RepeatLine[];
  fromPantry: boolean;
  keys: [string, string][];
}

/**
 * « Reprendre mon dernier repas » : les aliments du dernier petit-déjeuner (par exemple), quantités
 * modifiables, aliments décochables, puis tout est ajouté au journal en un geste.
 */
export function RepeatMealSheet({ meal, day, onClose, onAdded }: {
  meal: LastMeal | null;
  day: string;
  onClose: () => void;
  onAdded: (message: string) => void;
}) {
  // Fermée sans savoir si le repas a été ajouté : le journal est rechargé pour le montrer (la carte
  // « Reprendre » disparaît s'il l'a été ; sinon, la rouvrir propose de vérifier le même envoi)
  const unsure = useRef(false);
  const close = () => {
    if (unsure.current) onAdded("Journal rechargé : vérifiez si le repas a été ajouté.");
    unsure.current = false;
    onClose();
  };
  return (
    <BottomSheet open={meal !== null} title={meal ? lastMealTitle(meal.meal_type) : "Reprendre"} onClose={close}>
      {meal && <RepeatForm key={`${meal.date}-${meal.meal_type}`} meal={meal} day={day} onUnsure={(value) => { unsure.current = value; }}
        onDone={(message) => { unsure.current = false; onAdded(message); onClose(); }} />}
    </BottomSheet>
  );
}

const checkbox = (on: boolean) =>
  `flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[7px] ${on ? "bg-primary-500 text-white" : "bg-white ring-[1.5px] ring-inset ring-warm-500 dark:bg-gray-900"}`;

function RepeatForm({ meal, day, onDone, onUnsure }: {
  meal: LastMeal;
  day: string;
  onDone: (message: string) => void;
  onUnsure: (unsure: boolean) => void;
}) {
  const mealType: MealType = meal.meal_type;
  const scope = repeatScope(day, mealType);
  // Coupure pendant l'envoi : on ne sait pas si le repas a été ajouté. Les quantités sont figées et
  // l'envoi gardé sur l'appareil jusqu'à la confirmation, même si la fiche est fermée : le renvoi
  // (mêmes clés) ne l'ajoute jamais deux fois.
  const [restored] = useState(() => readUnsure<RepeatWrite>(scope));
  const [lines, setLines] = useState<RepeatLine[]>(() => restored?.data.lines ?? toRepeatLines(meal.items));
  const [fromPantry, setFromPantry] = useState(restored?.data.fromPantry ?? true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unsure, setUnsureState] = useState(restored !== null);
  const setUnsure = (value: boolean) => { setUnsureState(value); onUnsure(value); };
  const keys = useRef(new Map<string, string>(restored?.data.keys ?? []));
  const writeId = useRef(restored?.id ?? "");
  const { chosen, ready, kcal } = repeatSelection(lines);

  const update = (index: number, change: Partial<RepeatLine>) =>
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...change } : line)));
  const step = (index: number, delta: number) => {
    const value = lineAmount(lines[index]);
    update(index, { amountText: String(Math.min(10000, Math.max(delta > 0 ? delta : 10, Math.round(value + delta)))) });
  };

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    const items = repeatItems(chosen, keys.current, () => crypto.randomUUID());
    if (!unsure || !writeId.current) writeId.current = crypto.randomUUID();
    const id = writeId.current;
    saveUnsure<RepeatWrite>(scope, id, { lines, fromPantry, keys: [...keys.current] });
    try {
      const res = await fetch(apiUrl("/api/food-journal/repeat"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: day, meal_type: mealType, from_pantry: fromPantry, items }),
      });
      const data = await res.json().catch(() => null);
      // Réponse reçue (ajout confirmé ou refus définitif) : plus rien à vérifier
      if ((res.ok && data) || (!res.ok && res.status < 500)) clearUnsure(scope, id);
      if (res.ok && data) {
        const replayed = Array.isArray(data.ids) && data.ids.length === 0;
        onDone([repeatDoneMessage(chosen, mealType, replayed), journalPantryMessage(data.pantry)].filter(Boolean).join(" "));
        return;
      }
      if (res.status >= 500 || res.ok) { setUnsure(true); return; }
      setError(data?.error || data?.errors?.[0]?.message || "L’ajout n’a pas abouti.");
    } catch {
      setUnsure(true);
    } finally {
      setBusy(false);
    }
  };

  const fieldsLocked = busy || unsure;

  return (
    <div className="flex flex-col gap-4 pb-2 text-ink dark:text-white">
      <p className="text-[13px] text-muted dark:text-gray-400">
        Du {format(parseISO(meal.date), "EEEE d MMMM", { locale: fr })} · ajustez les quantités puis validez.
      </p>
      <ul className="flex flex-col divide-y divide-warm-100 rounded-[20px] bg-white dark:divide-gray-800 dark:bg-gray-900">
        {lines.map((line, index) => {
          const delta = line.unit === "ml" ? 50 : 10;
          const value = lineAmount(line);
          return (
            <li key={line.line} className="flex items-center gap-3 px-3 py-2.5">
              <button type="button" role="checkbox" aria-checked={line.included} aria-label={`Inclure ${line.name}`} disabled={fieldsLocked}
                onClick={() => update(index, { included: !line.included })} className="flex h-11 w-8 items-center justify-center">
                <span className={checkbox(line.included)}>{line.included && <Check size={14} strokeWidth={3} aria-hidden="true" />}</span>
              </button>
              <span className={`flex min-w-0 flex-1 flex-col ${line.included ? "" : "opacity-50"}`}>
                <span className="truncate text-[15px] font-semibold">{line.name}</span>
                <span className="font-numeric text-xs text-muted dark:text-gray-400">{value ? `${Math.round((line.calories * value) / 100)} kcal` : "Quantité ?"}</span>
              </span>
              <span className={`flex items-center gap-1 ${line.included ? "" : "opacity-50"}`}>
                <button type="button" aria-label={`${delta} ${line.unit} de moins de ${line.name}`} disabled={fieldsLocked || !line.included} onClick={() => step(index, -delta)}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-warm-50 dark:bg-gray-800"><Minus size={15} aria-hidden="true" /></button>
                <span className="flex h-10 items-center gap-0.5 rounded-xl bg-white px-2 ring-[1.5px] ring-inset ring-warm-300 focus-within:ring-2 focus-within:ring-primary-500 dark:bg-gray-950 dark:ring-gray-700">
                  <input aria-label={`Quantité de ${line.name} en ${line.unit === "ml" ? "millilitres" : "grammes"}`} inputMode="decimal" autoComplete="off" value={line.amountText}
                    disabled={fieldsLocked || !line.included}
                    onChange={(event) => update(index, { amountText: event.target.value.replace(/[^0-9.,]/g, "").slice(0, 6) })}
                    className="w-11 bg-transparent text-right text-base font-semibold outline-none font-numeric" />
                  <span className="text-sm font-semibold text-muted">{line.unit}</span>
                </span>
                <button type="button" aria-label={`${delta} ${line.unit} de plus de ${line.name}`} disabled={fieldsLocked || !line.included} onClick={() => step(index, delta)}
                  className="flex h-9 w-9 items-center justify-center rounded-full bg-warm-50 dark:bg-gray-800"><Plus size={15} aria-hidden="true" /></button>
              </span>
            </li>
          );
        })}
      </ul>
      <button type="button" role="checkbox" aria-checked={fromPantry} disabled={fieldsLocked} onClick={() => setFromPantry(!fromPantry)} className="flex min-h-[44px] items-center gap-2.5 text-left text-sm">
        <span className={checkbox(fromPantry)}>{fromPantry && <Check size={14} strokeWidth={3} aria-hidden="true" />}</span>
        Retirer du garde-manger ce qui y est
      </button>
      {unsure && (
        <p role="alert" className="rounded-2xl bg-accent-100 px-3.5 py-2.5 text-sm text-accent-800 dark:bg-accent-900/40 dark:text-accent-100">
          <span className="font-semibold">Ajout à vérifier.</span> La connexion a été coupée avant la réponse : le repas a peut-être déjà été ajouté. Réessayez : il ne sera pas compté deux fois.
        </p>
      )}
      {error && <p role="alert" className="rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
      <button type="button" disabled={!ready || busy} onClick={submit} className="flex h-14 flex-col items-center justify-center rounded-full bg-primary-500 px-4 text-base font-semibold text-white transition active:scale-[0.98] disabled:opacity-50">
        <span>{busy ? "Ajout…" : unsure ? "Réessayer l’ajout" : repeatButtonLabel(chosen, mealType)}</span>
        {ready && !busy && !unsure && <span className="font-numeric text-xs font-medium opacity-90">{kcal} kcal</span>}
      </button>
    </div>
  );
}
