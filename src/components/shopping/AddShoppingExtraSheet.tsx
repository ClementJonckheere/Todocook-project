"use client";

import { useEffect, useState } from "react";
import { Plus, Search } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { unitLabel } from "@/lib/units";
import type { ShoppingExtra } from "@/lib/shopping-extras";
import { BottomSheet } from "@/components/ui/BottomSheet";

interface Ingredient {
  id: number;
  name: string;
  brand: string | null;
  unit: string | null;
  category: string | null;
}

const chip = (on: boolean) =>
  `h-10 rounded-full px-4 text-sm font-semibold ${on
    ? "bg-primary-100 text-primary-700 ring-[1.5px] ring-inset ring-primary-500 dark:bg-primary-900/40 dark:text-primary-100"
    : "bg-white ring-[1.5px] ring-inset ring-warm-300 dark:bg-gray-900 dark:ring-gray-700"}`;

/** Unités proposées : celle du catalogue, plus kg pour ce qui se pèse. */
const unitsFor = (ingredient: Ingredient) => {
  const base = ingredient.unit || "g";
  return base === "g" ? ["g", "kg"] : [base];
};

/**
 * Ajout d'un article à la liste de courses de la semaine : un ingrédient du catalogue
 * (quantité facultative) ou un texte libre (« éponges »).
 */
export function AddShoppingExtraSheet({ open, week, onClose, onAdded }: {
  open: boolean;
  /** Lundi de la semaine affichée */
  week: string;
  onClose: () => void;
  onAdded: (extra: ShoppingExtra) => void;
}) {
  const [query, setQuery] = useState("");
  // failed : la recherche a échoué (panne, coupure) : ce n'est pas un catalogue vide
  const [results, setResults] = useState<{ query: string; items: Ingredient[]; failed: boolean }>({ query: "", items: [], failed: false });
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [selected, setSelected] = useState<Ingredient | null>(null);
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState("g");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const term = query.trim();
  useEffect(() => {
    if (term.length < 2) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(apiUrl(`/api/ingredients?search=${encodeURIComponent(term)}`));
        const data = await res.json().catch(() => null);
        if (!res.ok || !Array.isArray(data)) throw new Error("Catalogue indisponible");
        if (active) setResults({ query: term, items: data.slice(0, 20), failed: false });
      } catch {
        if (active) setResults({ query: term, items: [], failed: true });
      }
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [term, searchAttempt]);
  const searched = term.length >= 2 && results.query === term;
  const searchFailed = searched && results.failed;
  const items = searched ? results.items : [];
  const retrySearch = () => {
    setResults({ query: "", items: [], failed: false });
    setSearchAttempt((n) => n + 1);
  };

  const quantity = Number(amount.replace(",", "."));
  const hasQuantity = amount.trim() !== "";
  const validQuantity = !hasQuantity || (Number.isFinite(quantity) && quantity > 0 && quantity <= 100000);

  const reset = () => { setSelected(null); setAmount(""); setError(""); setQuery(""); };
  const close = () => { reset(); onClose(); };

  const pick = (ingredient: Ingredient) => {
    setSelected(ingredient);
    setUnit(unitsFor(ingredient)[0]);
    setAmount("");
    setError("");
  };

  const save = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(apiUrl("/api/shopping-list/extras"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ week, ...body }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data?.id !== "number") throw new Error(data?.error || data?.errors?.[0]?.message || "Ajout impossible.");
      onAdded(data as ShoppingExtra);
      close();
    } catch (err) {
      setError(err instanceof TypeError ? "Connexion interrompue : l’article n’a pas été ajouté." : err instanceof Error ? err.message : "Ajout impossible.");
    } finally {
      setBusy(false);
    }
  };

  const addIngredient = () => {
    if (!selected || !validQuantity) return;
    save({ ingredient_id: selected.id, ...(hasQuantity ? { quantity, unit } : {}) });
  };

  return (
    <BottomSheet open={open} title={selected ? selected.name : "Ajouter à la liste"} onClose={close}>
      {!selected ? (
        <div className="flex flex-col gap-3 pb-2 text-ink dark:text-white">
          <label className="flex h-12 items-center gap-2.5 rounded-full bg-warm-50 px-4 dark:bg-gray-800">
            <Search size={18} className="text-muted" aria-hidden="true" />
            <span className="sr-only">Article à acheter</span>
            <input
              type="search"
              value={query}
              maxLength={100}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter" && term && !busy) save({ name: term }); }}
              placeholder="Riz, lait, éponges…"
              className="flex-1 bg-transparent text-base outline-none placeholder:text-muted"
            />
          </label>
          {term && (
            <button type="button" disabled={busy} onClick={() => save({ name: term })}
              className="flex min-h-[52px] items-center gap-3 rounded-[18px] bg-primary-100 px-4 text-left text-[15px] font-semibold text-primary-700 disabled:opacity-50 dark:bg-primary-900/40 dark:text-primary-100">
              <Plus size={20} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 break-words">Ajouter « {term} »</span>
            </button>
          )}
          {error && <p role="alert" className="rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
          {items.length > 0 && <p className="px-1 text-xs font-semibold uppercase tracking-wide text-muted">Dans le catalogue</p>}
          {searchFailed ? (
            <div role="alert" className="flex items-center justify-between gap-3 rounded-2xl bg-warm-50 px-4 py-3 dark:bg-gray-800">
              <p className="text-sm">
                <span className="font-semibold">Catalogue indisponible.</span>{" "}
                <span className="text-muted dark:text-gray-400">Vous pouvez quand même l’ajouter tel quel.</span>
              </p>
              <button type="button" onClick={retrySearch} className="h-9 shrink-0 rounded-full bg-white px-3.5 text-sm font-semibold ring-[1.5px] ring-inset ring-warm-300 dark:bg-gray-900 dark:ring-gray-700">
                Réessayer
              </button>
            </div>
          ) : searched && items.length === 0 && <p role="status" className="px-1 text-sm text-muted">Aucun ingrédient du catalogue : ajoutez-le tel quel.</p>}
          <ul className="divide-y divide-warm-100 dark:divide-gray-800">
            {items.map((ingredient) => (
              <li key={ingredient.id}>
                <button type="button" onClick={() => pick(ingredient)} className="flex min-h-[52px] w-full flex-col justify-center text-left">
                  <span className="text-[15px] font-semibold">{ingredient.name}</span>
                  {(ingredient.brand || ingredient.category) && <span className="text-xs text-muted dark:text-gray-400">{ingredient.brand ?? ingredient.category}</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="flex flex-col gap-4 pb-2 text-ink dark:text-white">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <label htmlFor="extra-quantity" className="text-[15px] font-semibold">
              Quantité <span className="font-normal text-muted">(facultatif)</span>
            </label>
            <div className="flex items-center gap-2">
              <input
                id="extra-quantity"
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(event) => setAmount(event.target.value.replace(/[^0-9.,]/g, "").slice(0, 8))}
                placeholder="500"
                className="h-12 w-24 rounded-[14px] bg-white px-3 text-right text-base font-semibold outline-none ring-2 ring-inset ring-primary-500 font-numeric dark:bg-gray-900"
              />
              {unitsFor(selected).map((value) => (
                <button key={value} type="button" aria-pressed={unit === value} onClick={() => setUnit(value)} className={chip(unit === value)}>
                  {unitLabel(value, quantity || 0)}
                </button>
              ))}
            </div>
          </div>
          {!validQuantity && <p role="alert" className="text-sm text-red-700 dark:text-red-300">Quantité invalide.</p>}
          {error && <p role="alert" className="rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
          <div className="flex gap-2.5">
            <button type="button" disabled={!validQuantity || busy} onClick={addIngredient} className="h-12 flex-1 rounded-full bg-primary-500 text-[15px] font-semibold text-white disabled:opacity-50">
              {hasQuantity && validQuantity ? `Ajouter ${quantity.toLocaleString("fr-FR")} ${unitLabel(unit, quantity)}` : "Ajouter à la liste"}
            </button>
            <button type="button" onClick={() => setSelected(null)} className="h-12 rounded-full px-4 text-[15px] font-semibold">Retour</button>
          </div>
        </div>
      )}
    </BottomSheet>
  );
}
