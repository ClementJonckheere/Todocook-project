"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Minus, Plus } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { journalPantryMessage, MEAL_LABELS, type MealType } from "@/lib/food-journal";
import { formatAmount } from "@/lib/package-size";
import { unitLabel } from "@/lib/units";
import { journalUnit } from "@/lib/food-journal";
import { chipClass } from "@/components/scanner/ScanStockForm";
import { StockCheckAlert } from "@/components/journal/StockCheckAlert";
import { usePantryStock } from "@/components/journal/usePantryStock";
import { stockSettled, WITHOUT_DEDUCTION_NOTE } from "@/lib/pantry-stock";
import { mealForHour } from "@/lib/eat-now";

/** Repas proposé selon l'heure (modifiable). */
export { mealForHour };

const SHORT_LABELS: Record<MealType, string> = {
  "petit-dejeuner": "Petit-déj.",
  dejeuner: "Déjeuner",
  diner: "Dîner",
  collation: "Collation",
};

/**
 * Scanner → journal : grammes mangés tapés au clavier (la balance affiche 73 g ? on recopie 73),
 * boutons ±10 g, repas, « Pris dans mon garde-manger » si le produit est en stock.
 * Un produit vendu en ml (boisson, valeurs pour 100 ml) se saisit en ml : « J'ai bu 200 ml ».
 */
export function ScanJournalForm({ product, day, nutritionComplete, onDone, initialAmount, initialMeal }: {
  product: { id: number; name: string; calories: number | null; package_unit?: string | null };
  day: string;
  nutritionComplete: boolean;
  onDone: (message: string) => void;
  /** Quantité proposée (« Que puis-je manger maintenant ? ») */
  initialAmount?: number;
  /** Repas proposé ; sinon, celui de l'heure */
  initialMeal?: MealType;
}) {
  const [gramsText, setGramsText] = useState(initialAmount ? String(initialAmount) : "");
  const [meal, setMeal] = useState<MealType>(initialMeal ?? "collation");
  const { check, retry } = usePantryStock(product.id, nutritionComplete);
  const stock = check.status === "ready" ? check.line : null;
  const [fromPantry, setFromPantry] = useState(true);
  const [withoutDeduction, setWithoutDeduction] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Clé d'idempotence : un nouvel envoi après une coupure réseau ne crée pas de doublon
  const entryKey = useRef("");
  // Envoi sans réponse sûre (coupure, serveur en panne) : la saisie a peut-être été enregistrée, avec ou sans
  // retrait du stock. L'option est figée pour que le renvoi (même clé) corresponde à ce qui a été enregistré.
  const [locked, setLocked] = useState(false);

  // Repas selon l'heure, lue après l'affichage (pas pendant le rendu serveur)
  useEffect(() => {
    if (initialMeal) return;
    const timer = setTimeout(() => setMeal(mealForHour(new Date().getHours())), 0);
    return () => clearTimeout(timer);
  }, [initialMeal]);

  const parsed = Number(gramsText.replace(",", "."));
  const grams = Number.isFinite(parsed) && parsed > 0 && parsed <= 10000 ? parsed : 0;
  const step = (change: number) => setGramsText(String(Math.min(10000, Math.max(10, Math.round(grams + change)))));
  const kcal = product.calories !== null ? Math.round((product.calories * grams) / 100) : null;
  const unit = journalUnit(product);
  const drink = unit === "ml";
  const delta = drink ? 50 : 10;

  const submit = async () => {
    if (!grams || !stockSettled(check, withoutDeduction)) return;
    setBusy(true);
    setError("");
    if (!entryKey.current) entryKey.current = crypto.randomUUID();
    let answered = false;
    try {
      const res = await fetch(apiUrl("/api/food-journal"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: day, meal_type: meal, grams, unit, ingredient_id: product.id, entry_key: entryKey.current, ...(stock ? { from_pantry: fromPantry } : {}) }),
      });
      answered = res.status < 500;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.errors?.[0]?.message || "Ajout impossible.");
      onDone([`${formatAmount(grams)} ${unit} de ${product.name} ajoutés au journal (${MEAL_LABELS[meal].toLowerCase()}).`, journalPantryMessage(data.pantry), check.status === "error" ? WITHOUT_DEDUCTION_NOTE : ""].filter(Boolean).join(" "));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ajout impossible.");
    } finally {
      if (!answered) setLocked(true);
      setBusy(false);
    }
  };

  if (!nutritionComplete) {
    return (
      <p role="status" className="rounded-2xl bg-accent-100 px-4 py-3 text-sm text-accent-800 dark:bg-accent-900/40 dark:text-accent-100">
        Valeurs nutritionnelles incomplètes sur Open Food Facts : ce produit ne peut pas être ajouté au journal.
        Cherchez un aliment équivalent par son nom dans le journal.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <span className="flex flex-col gap-0.5">
          <label htmlFor="scan-grams" className="text-[15px] font-semibold">{drink ? "Quantité bue" : "Quantité mangée"}</label>
          <span className="font-numeric text-[13px] text-muted dark:text-gray-400">{kcal !== null && grams ? `${kcal} kcal` : drink ? "En millilitres" : "En grammes"}</span>
        </span>
        <span className="flex items-center gap-1.5">
          <button type="button" aria-label={`${delta} ${unit} de moins`} onClick={() => step(-delta)} className="flex h-10 w-10 items-center justify-center rounded-full bg-warm-50 dark:bg-gray-800"><Minus size={16} aria-hidden="true" /></button>
          <span className="flex h-12 items-center gap-1 rounded-[14px] bg-white px-3 ring-2 ring-inset ring-primary-500 dark:bg-gray-900">
            <input id="scan-grams" inputMode="decimal" autoComplete="off" placeholder={drink ? "200" : "60"} value={gramsText}
              onChange={(event) => setGramsText(event.target.value.replace(/[^0-9.,]/g, "").slice(0, 6))}
              className="w-14 bg-transparent text-right text-xl font-semibold outline-none font-numeric" />
            <span className="text-base font-semibold text-muted">{unit}</span>
          </span>
          <button type="button" aria-label={`${delta} ${unit} de plus`} onClick={() => step(delta)} className="flex h-10 w-10 items-center justify-center rounded-full bg-warm-50 dark:bg-gray-800"><Plus size={16} aria-hidden="true" /></button>
        </span>
      </div>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Repas">
        {(Object.keys(SHORT_LABELS) as MealType[]).map((value) => (
          <button key={value} type="button" aria-pressed={meal === value} onClick={() => setMeal(value)} className={chipClass(meal === value)}>
            {SHORT_LABELS[value]}
          </button>
        ))}
      </div>
      {stock && (
        <button type="button" role="checkbox" aria-checked={fromPantry} disabled={locked} onClick={() => setFromPantry(!fromPantry)} className="flex min-h-[44px] items-center gap-2.5 text-left text-sm disabled:opacity-60">
          <span className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-[7px] ${fromPantry ? "bg-primary-500 text-white" : "bg-white ring-[1.5px] ring-inset ring-warm-500 dark:bg-gray-900"}`}>
            {fromPantry && <Check size={14} strokeWidth={3} aria-hidden="true" />}
          </span>
          <span>Pris dans mon garde-manger <span className="text-muted">({formatAmount(stock.quantity)} {unitLabel(stock.unit, stock.quantity)} en stock)</span></span>
        </button>
      )}
      {check.status === "error" && <StockCheckAlert withoutDeduction={withoutDeduction} onToggle={() => setWithoutDeduction(!withoutDeduction)} onRetry={() => { setWithoutDeduction(false); retry(); }} />}
      {error && <p role="alert" className="rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
      <button type="button" disabled={!grams || busy || !stockSettled(check, withoutDeduction)} onClick={submit} className="h-14 rounded-full bg-primary-500 text-base font-semibold text-white transition active:scale-[0.98] disabled:opacity-50">
        {check.status === "loading" ? "Vérification du stock…" : grams ? (drink ? `J’ai bu ${formatAmount(grams)} ml` : `Ajouter ${formatAmount(grams)} g au journal`) : drink ? "Indiquez la quantité bue" : "Indiquez la quantité mangée"}
      </button>
    </div>
  );
}
