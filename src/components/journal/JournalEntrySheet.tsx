"use client";

import { useState } from "react";
import { Check, Minus, Plus } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { journalPantryMessage, MEAL_LABELS, type MealType, type PantryMovement } from "@/lib/food-journal";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { chipClass } from "@/components/scanner/ScanStockForm";
import { StockCheckAlert } from "@/components/journal/StockCheckAlert";
import { usePantryStock } from "@/components/journal/usePantryStock";
import { stockSettled, WITHOUT_DEDUCTION_NOTE } from "@/lib/pantry-stock";

export interface JournalEntry {
  id: number;
  ingredient_id: number | null;
  name: string;
  brand: string | null;
  grams: number;
  meal_type: MealType;
  calories_100g: number;
  protein_100g: number;
  carbs_100g: number;
  fat_100g: number;
  from_pantry: boolean;
  /** « ml » pour une boisson saisie en ml ; « g » sinon */
  unit?: "g" | "ml";
}

/** Fiche d'une saisie du journal : quantité, repas, garde-manger, suppression. */
export function JournalEntrySheet({ entry, onClose, onChanged }: {
  entry: JournalEntry | null;
  onClose: () => void;
  onChanged: (message: string, removedId?: number) => void;
}) {
  return (
    <BottomSheet open={entry !== null} title={entry?.name ?? "Saisie"} onClose={onClose}>
      {entry && <EntryForm key={entry.id} entry={entry} onClose={onClose} onChanged={onChanged} />}
    </BottomSheet>
  );
}

function EntryForm({ entry, onClose, onChanged }: { entry: JournalEntry; onClose: () => void; onChanged: (message: string, removedId?: number) => void }) {
  const [gramsText, setGramsText] = useState(String(entry.grams).replace(".", ","));
  const [meal, setMeal] = useState<MealType>(entry.meal_type);
  const [fromPantry, setFromPantry] = useState(entry.from_pantry);
  // La case « garde-manger » n'est proposée que si l'aliment y est (ou en avait déjà été retiré)
  const { check, retry } = usePantryStock(entry.ingredient_id, !entry.from_pantry);
  const inStock = entry.from_pantry || (check.status === "ready" && check.line !== null);
  const [withoutDeduction, setWithoutDeduction] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const parsed = Number(gramsText.replace(",", "."));
  const grams = Number.isFinite(parsed) && parsed > 0 && parsed <= 10000 ? parsed : 0;
  const unit = entry.unit ?? "g";
  const delta = unit === "ml" ? 50 : 10;
  const step = (change: number) => setGramsText(String(Math.min(10000, Math.max(10, Math.round(grams + change)))));
  const changed = grams > 0 && (grams !== entry.grams || meal !== entry.meal_type || fromPantry !== entry.from_pantry);

  const run = async (work: () => Promise<Response>, success: (data: { pantry?: PantryMovement }) => string, removedId?: number) => {
    setBusy(true);
    setError("");
    try {
      const res = await work();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "L’opération n’a pas abouti.");
      onChanged(success(data), removedId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "L’opération n’a pas abouti.");
    } finally {
      setBusy(false);
    }
  };

  const settled = stockSettled(check, withoutDeduction);
  const save = () => run(
    () => fetch(apiUrl("/api/food-journal"), {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: entry.id, grams, meal_type: meal, ...(inStock ? { from_pantry: fromPantry } : {}) }),
    }),
    (data) => ["Saisie mise à jour.", journalPantryMessage(data.pantry), check.status === "error" ? WITHOUT_DEDUCTION_NOTE : ""].filter(Boolean).join(" ")
  );
  const remove = () => run(
    () => fetch(apiUrl(`/api/food-journal?id=${entry.id}`), { method: "DELETE" }),
    (data) => [entry.from_pantry ? "Saisie supprimée et remise dans le garde-manger." : "Saisie supprimée.", journalPantryMessage(data.pantry)].filter(Boolean).join(" "),
    entry.id
  );

  return (
    <div className="flex flex-col gap-4 pb-2 text-ink dark:text-white">
      <div className="flex items-center justify-between gap-3">
        <span className="flex flex-col gap-0.5">
          <label htmlFor="entry-grams" className="text-[15px] font-semibold">{unit === "ml" ? "Quantité bue" : "Quantité mangée"}</label>
          <span className="font-numeric text-[13px] text-muted dark:text-gray-400">{grams ? `${Math.round((entry.calories_100g * grams) / 100)} kcal` : unit === "ml" ? "En millilitres" : "En grammes"}</span>
        </span>
        <span className="flex items-center gap-1.5">
          <button type="button" aria-label={`${delta} ${unit} de moins`} onClick={() => step(-delta)} className="flex h-10 w-10 items-center justify-center rounded-full bg-warm-50 dark:bg-gray-800"><Minus size={16} aria-hidden="true" /></button>
          <span className="flex h-12 items-center gap-1 rounded-[14px] bg-white px-3 ring-2 ring-inset ring-primary-500 dark:bg-gray-900">
            <input id="entry-grams" inputMode="decimal" autoComplete="off" value={gramsText} onChange={(event) => setGramsText(event.target.value.replace(/[^0-9.,]/g, "").slice(0, 6))}
              className="w-14 bg-transparent text-right text-xl font-semibold outline-none font-numeric" />
            <span className="text-base font-semibold text-muted">{unit}</span>
          </span>
          <button type="button" aria-label={`${delta} ${unit} de plus`} onClick={() => step(delta)} className="flex h-10 w-10 items-center justify-center rounded-full bg-warm-50 dark:bg-gray-800"><Plus size={16} aria-hidden="true" /></button>
        </span>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Repas">
        {(Object.keys(MEAL_LABELS) as MealType[]).map((value) => (
          <button key={value} type="button" aria-pressed={meal === value} onClick={() => setMeal(value)} className={chipClass(meal === value)}>{MEAL_LABELS[value]}</button>
        ))}
      </div>
      {inStock && (
        <button type="button" role="checkbox" aria-checked={fromPantry} onClick={() => setFromPantry(!fromPantry)} className="flex min-h-[44px] items-center gap-2.5 text-left text-sm">
          <span className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[7px] ${fromPantry ? "bg-primary-500 text-white" : "bg-white ring-[1.5px] ring-inset ring-warm-500 dark:bg-gray-900"}`}>
            {fromPantry && <Check size={14} strokeWidth={3} aria-hidden="true" />}
          </span>
          Pris dans mon garde-manger
        </button>
      )}
      {check.status === "error" && <StockCheckAlert withoutDeduction={withoutDeduction} onToggle={() => setWithoutDeduction(!withoutDeduction)} onRetry={() => { setWithoutDeduction(false); retry(); }} />}
      {error && <p role="alert" className="rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
      <button type="button" disabled={!changed || busy || !settled} onClick={save} className="h-14 rounded-full bg-primary-500 text-base font-semibold text-white disabled:opacity-50">Enregistrer</button>
      {!confirmDelete ? (
        <button type="button" onClick={() => setConfirmDelete(true)} className="h-11 text-sm font-semibold text-red-700 dark:text-red-400">Supprimer la saisie</button>
      ) : (
        <div className="flex items-center justify-center gap-2">
          <span className="text-sm">Supprimer cette saisie ?</span>
          <button type="button" disabled={busy} onClick={remove} className="h-10 rounded-full bg-red-700 px-4 text-sm font-semibold text-white">Supprimer</button>
          <button type="button" onClick={() => setConfirmDelete(false)} className="h-10 rounded-full px-3 text-sm font-semibold">Non</button>
        </div>
      )}
    </div>
  );
}
