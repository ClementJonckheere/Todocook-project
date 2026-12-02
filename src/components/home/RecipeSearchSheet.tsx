"use client";

import { useEffect, useState } from "react";
import { Heart, Search, Star } from "lucide-react";
import { addDays, format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { apiUrl } from "@/lib/api";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { capitalize } from "@/lib/units";

interface Recipe {
  id: number;
  name: string;
  calories: number;
  servings: number;
  avg_rating: number;
  is_favorite: boolean;
}

const MEALS = [
  { value: "petit-dejeuner", label: "Petit-déj." },
  { value: "dejeuner", label: "Déjeuner" },
  { value: "diner", label: "Dîner" },
  { value: "collation", label: "Collation" },
];

const chip = (on: boolean) =>
  `h-10 shrink-0 rounded-full px-4 text-sm font-semibold transition ${on
    ? "bg-primary-100 text-primary-700 ring-[1.5px] ring-inset ring-primary-500 dark:bg-primary-900/40 dark:text-primary-100"
    : "border-[1.5px] border-warm-300 bg-white text-ink dark:border-gray-700 dark:bg-gray-900 dark:text-white"}`;

/** Recherche d'une recette puis ajout au planning (jour et repas) dans le même panneau. */
export function RecipeSearchSheet({ open, today, days: dayOptions, initialDay, onClose, onPlanned }: {
  open: boolean;
  today: string;
  /** Jours proposés (par défaut : aujourd'hui et les 6 suivants) */
  days?: string[];
  /** Jour présélectionné (par défaut : le premier proposé) */
  initialDay?: string;
  onClose: () => void;
  onPlanned: (message: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ query: string; recipes: Recipe[] }>({ query: "", recipes: [] });
  const [selected, setSelected] = useState<Recipe | null>(null);
  const [day, setDay] = useState(today);
  const [meal, setMeal] = useState("diner");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const term = query.trim();
  useEffect(() => {
    if (term.length < 2) return;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(apiUrl(`/api/recipes?search=${encodeURIComponent(term)}`));
        const data = await res.json();
        setResults({ query: term, recipes: Array.isArray(data) ? data : [] });
      } catch {
        setResults({ query: term, recipes: [] });
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [term]);
  const recipes = term.length >= 2 && results.query === term ? results.recipes : [];
  const searched = term.length >= 2 && results.query === term;

  const close = () => { setSelected(null); setError(""); onClose(); };

  const toggleFavorite = async (recipe: Recipe) => {
    setResults((prev) => ({ ...prev, recipes: prev.recipes.map((r) => (r.id === recipe.id ? { ...r, is_favorite: !r.is_favorite } : r)) }));
    const res = await fetch(
      recipe.is_favorite ? apiUrl(`/api/favorites?recipeId=${recipe.id}`) : apiUrl("/api/favorites"),
      recipe.is_favorite ? { method: "DELETE" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recipe_id: recipe.id }) }
    ).catch(() => null);
    // Échec : on revient à l'état précédent
    if (!res?.ok) setResults((prev) => ({ ...prev, recipes: prev.recipes.map((r) => (r.id === recipe.id ? { ...r, is_favorite: recipe.is_favorite } : r)) }));
  };

  const plan = async () => {
    if (!selected) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(apiUrl("/api/meal-plans"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipe_id: selected.id, date: day, meal_type: meal }),
      });
      if (!res.ok) throw new Error();
      const when = day === today ? "aujourd’hui" : format(parseISO(day), "EEEE d MMMM", { locale: fr });
      onPlanned(`« ${selected.name} » prévu ${when}.`);
      setQuery("");
      close();
    } catch {
      setError("La recette n’a pas pu être ajoutée au planning. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  const days = dayOptions ?? Array.from({ length: 7 }, (_, i) => format(addDays(parseISO(today), i), "yyyy-MM-dd"));
  const startDay = initialDay && days.includes(initialDay) ? initialDay : days[0];

  return (
    <BottomSheet open={open} title={selected ? "Ajouter au planning" : "Rechercher une recette"} onClose={close}>
      {!selected ? (
        <div className="flex flex-col gap-3 pb-2">
          <label className="flex h-12 items-center gap-2.5 rounded-full bg-warm-50 px-4 dark:bg-gray-800">
            <Search size={18} className="text-muted" aria-hidden="true" />
            <span className="sr-only">Nom d’une recette ou d’un ingrédient</span>
            <input
              autoFocus
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Une recette, un ingrédient…"
              className="flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted dark:text-white"
            />
          </label>
          {searched && recipes.length === 0 && <p role="status" className="px-1 text-sm text-muted">Aucune recette trouvée.</p>}
          <ul className="divide-y divide-warm-100 dark:divide-gray-800">
            {recipes.map((recipe) => (
              <li key={recipe.id} className="flex items-center gap-2 py-1">
                <button type="button" onClick={() => { setSelected(recipe); setDay(startDay); }} className="flex min-h-[52px] flex-1 flex-col justify-center text-left">
                  <span className="text-[15px] font-semibold text-ink dark:text-white">{recipe.name}</span>
                  <span className="flex items-center gap-2 text-xs text-muted dark:text-gray-400">
                    {Math.round(recipe.calories / Math.max(recipe.servings || 1, 1))} kcal / portion
                    {recipe.avg_rating > 0 && (
                      <span className="inline-flex items-center gap-0.5"><Star size={11} className="fill-current" aria-hidden="true" />{Number(recipe.avg_rating).toFixed(1)}</span>
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => toggleFavorite(recipe)}
                  aria-label={recipe.is_favorite ? `Retirer ${recipe.name} des favoris` : `Ajouter ${recipe.name} aux favoris`}
                  aria-pressed={recipe.is_favorite}
                  className="flex h-11 w-11 items-center justify-center rounded-full"
                >
                  <Heart size={18} aria-hidden="true" className={recipe.is_favorite ? "fill-accent-500 text-accent-500" : "text-warm-500"} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="flex flex-col gap-4 pb-2">
          <p className="text-[15px] font-semibold text-ink dark:text-white">{selected.name}</p>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold text-ink dark:text-white">Jour</span>
            <div className="-mx-5 flex gap-2 overflow-x-auto px-5 scrollbar-hide">
              {days.map((value) => (
                <button key={value} type="button" aria-pressed={value === day} onClick={() => setDay(value)} className={chip(value === day)}>
                  {value === today ? "Aujourd’hui" : capitalize(format(parseISO(value), "EEE d", { locale: fr }).replace(".", ""))}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold text-ink dark:text-white">Repas</span>
            <div className="flex flex-wrap gap-2">
              {MEALS.map((option) => (
                <button key={option.value} type="button" aria-pressed={option.value === meal} onClick={() => setMeal(option.value)} className={chip(option.value === meal)}>
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          {error && <p role="alert" className="text-sm text-accent-700">{error}</p>}
          <div className="flex gap-2.5">
            <button type="button" disabled={busy} onClick={plan} className="h-12 flex-1 rounded-full bg-primary-500 text-[15px] font-semibold text-white disabled:opacity-60">
              Ajouter au planning
            </button>
            <button type="button" onClick={() => setSelected(null)} className="h-12 rounded-full px-4 text-[15px] font-semibold text-ink dark:text-white">Retour</button>
          </div>
        </div>
      )}
    </BottomSheet>
  );
}
