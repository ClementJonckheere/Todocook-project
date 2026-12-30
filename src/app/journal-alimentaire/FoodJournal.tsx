"use client";

import { useKitchenRevision } from "@/lib/use-kitchen-sync";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CalendarDays, ChevronLeft, ChevronRight, History, ScanBarcode, Search, X } from "lucide-react";
import { addDays, format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { apiUrl } from "@/lib/api";
import { MEAL_LABELS, type MealType } from "@/lib/food-journal";
import { useToday } from "@/lib/use-today";
import { capitalize } from "@/lib/units";
import { AddFoodSheet, type JournalFood } from "@/components/journal/AddFoodSheet";
import { JournalEntrySheet, type JournalEntry } from "@/components/journal/JournalEntrySheet";
import { RepeatMealSheet } from "@/components/journal/RepeatMealSheet";
import { mealForHour } from "@/components/scanner/ScanJournalForm";
import { lastMealSummary, repeatTitle, type LastMeal } from "@/lib/repeat-meal";
import { Toast } from "@/components/ui/Toast";

interface ConsumedMeal {
  id: number;
  recipe_name: string;
  meal_type: MealType;
  consumed_portions: number;
  calories: number; // par portion, figées au moment du repas
}

interface DayData {
  day: string;
  entries: JournalEntry[];
  meals: ConsumedMeal[];
  /** null : totaux non chargés (erreur serveur ou réseau). */
  totals: { calories: number; protein: number; carbs: number; fat: number } | null;
  /** Les repas du jour n'ont pas pu être chargés : ne jamais afficher « Rien de noté » à la place. */
  failed: boolean;
}

const MEAL_ORDER: MealType[] = ["petit-dejeuner", "dejeuner", "collation", "diner"];
const json = (res: Response) => (res.ok ? res.json() : null);
/** Liste attendue : une réponse en erreur ou mal formée est un échec, pas une liste vide. */
const list = async (res: Response) => {
  const data = res.ok ? await res.json() : null;
  if (!Array.isArray(data)) throw new Error("Chargement impossible");
  return data;
};
const kcal = (value: number) => Math.round(value).toLocaleString("fr-FR");
const iso = (date: Date) => format(date, "yyyy-MM-dd");

export function FoodJournal({ initialFood, initialDate }: { initialFood: JournalFood | null; initialDate: string | null }) {
  const today = useToday();
  const [pickedDay, setPickedDay] = useState(initialDate);
  // Jamais un jour futur : le journal note ce qui a été mangé
  const day = pickedDay && pickedDay <= today ? pickedDay : today;
  const [data, setData] = useState<DayData | null>(null);
  const [goal, setGoal] = useState<number | null>(null);
  const [recent, setRecent] = useState<JournalFood[]>([]);
  const live = useKitchenRevision("meals recipes");
  const [revision, setRevision] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const [search, setSearch] = useState("");
  // failed : la recherche a échoué (panne, coupure) : ce n'est pas « aucun aliment trouvé »
  const [results, setResults] = useState<{ term: string; items: JournalFood[]; failed: boolean }>({ term: "", items: [], failed: false });
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [adding, setAdding] = useState<JournalFood | null>(initialFood);
  const [editing, setEditing] = useState<JournalEntry | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // « Reprendre mon dernier repas » : repas suggéré selon l'heure, dernier repas de ce type avant le jour affiché
  const [suggestedMeal, setSuggestedMeal] = useState<MealType | null>(null);
  const [lastMeal, setLastMeal] = useState<LastMeal | null>(null);
  const [repeating, setRepeating] = useState<LastMeal | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      fetch(apiUrl(`/api/food-journal?date=${day}`)).then(list),
      fetch(apiUrl(`/api/meal-plans?startDate=${day}&endDate=${day}`)).then(list),
      fetch(apiUrl(`/api/daily-logs?date=${day}`)).then(list),
    ]).then(([entries, meals, logs]) => {
      if (!active) return;
      const log = logs.status === "fulfilled" ? logs.value[0] : undefined;
      setData({
        day,
        entries: entries.status === "fulfilled" ? entries.value : [],
        meals: meals.status === "fulfilled" ? meals.value.filter((meal: ConsumedMeal) => meal.consumed_portions > 0) : [],
        totals: logs.status === "fulfilled" ? {
          calories: Number(log?.calories ?? 0),
          protein: Number(log?.protein ?? 0),
          carbs: Number(log?.carbs ?? 0),
          fat: Number(log?.fat ?? 0),
        } : null,
        failed: entries.status === "rejected" || meals.status === "rejected",
      });
      setRetrying(false);
    });
    return () => { active = false; };
  }, [day, revision, live]);

  useEffect(() => {
    let active = true;
    fetch(apiUrl("/api/users")).then(json).then((user) => { if (active) setGoal(user?.daily_calorie_goal ?? null); }).catch(() => undefined);
    fetch(apiUrl("/api/food-journal/recent")).then(json).then((foods) => { if (active && Array.isArray(foods)) setRecent(foods); }).catch(() => undefined);
    return () => { active = false; };
  }, [revision]);

  // Heure lue après l'affichage (pas pendant le rendu serveur)
  useEffect(() => {
    const timer = setTimeout(() => setSuggestedMeal(mealForHour(new Date().getHours())), 0);
    return () => clearTimeout(timer);
  }, []);
  useEffect(() => {
    if (!suggestedMeal) return;
    let active = true;
    fetch(apiUrl(`/api/food-journal/repeat?meal_type=${suggestedMeal}&before=${day}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((found: LastMeal | null) => { if (active) setLastMeal(found && Array.isArray(found.items) && found.items.length ? found : null); })
      .catch(() => { if (active) setLastMeal(null); });
    return () => { active = false; };
  }, [suggestedMeal, day, revision]);

  const term = search.trim();
  useEffect(() => {
    if (term.length < 2) return;
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(apiUrl(`/api/ingredients?search=${encodeURIComponent(term)}`));
        const items = await res.json().catch(() => null);
        if (!res.ok || !Array.isArray(items)) throw new Error("Catalogue indisponible");
        if (active) setResults({ term, items, failed: false });
      } catch {
        if (active) setResults({ term, items: [], failed: true });
      }
    }, 200);
    return () => { active = false; clearTimeout(timer); };
  }, [term, searchAttempt]);
  const matches = term.length >= 2 && results.term === term ? results.items : [];
  const searched = term.length >= 2 && results.term === term;
  const searchFailed = searched && results.failed;
  const retrySearch = () => {
    setResults({ term: "", items: [], failed: false });
    setSearchAttempt((n) => n + 1);
  };
  const retryDay = () => { setRetrying(true); setRevision((n) => n + 1); };

  const changed = (message: string, removedId?: number) => {
    setToast(message);
    // Suppression visible tout de suite, avant le rechargement
    if (removedId) setData((current) => current && { ...current, entries: current.entries.filter((entry) => entry.id !== removedId) });
    setRevision((n) => n + 1);
  };
  const choose = (food: JournalFood) => { setAdding(food); setSearch(""); };

  const current = data?.day === day ? data : null;
  const totals = current?.totals ?? null;
  const consumed = totals?.calories ?? 0;
  const remaining = goal ? goal - consumed : null;
  const dayTitle = day === today ? "Aujourd’hui" : day === iso(addDays(parseISO(today), -1)) ? "Hier" : capitalize(format(parseISO(day), "EEEE d MMMM", { locale: fr }));
  // Proposé tant que ce repas n'est pas encore noté pour le jour affiché
  const showRepeat = !!current && !current.failed && !!lastMeal && lastMeal.meal_type === suggestedMeal
    && !current.entries.some((entry) => entry.meal_type === lastMeal.meal_type)
    && !current.meals.some((meal) => meal.meal_type === lastMeal.meal_type);
  const sections = MEAL_ORDER.map((meal) => {
    const meals = (current?.meals ?? []).filter((item) => item.meal_type === meal);
    const entries = (current?.entries ?? []).filter((item) => item.meal_type === meal);
    const total = meals.reduce((sum, item) => sum + item.calories * item.consumed_portions, 0)
      + entries.reduce((sum, item) => sum + (item.calories_100g * item.grams) / 100, 0);
    return { meal, meals, entries, total };
  }).filter((section) => section.meals.length + section.entries.length > 0);

  return (
    <div className="min-h-screen bg-warm-50 px-5 pb-8 pt-12 text-ink dark:bg-gray-950 dark:text-white">
      <header className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => setPickedDay(iso(addDays(parseISO(day), -1)))} aria-label="Jour précédent" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white dark:bg-gray-900">
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <div className="flex min-w-0 flex-col items-center gap-0.5">
          <h1 className="truncate font-display text-[26px] font-bold leading-tight tracking-tight">{dayTitle}</h1>
          <label className="relative flex items-center gap-1 text-[13px] text-muted dark:text-gray-400">
            <CalendarDays size={14} aria-hidden="true" />
            {capitalize(format(parseISO(day), "EEEE d MMMM", { locale: fr }))}
            <input type="date" aria-label="Choisir le jour du journal" max={today} value={day}
              onChange={(event) => { if (event.target.value) setPickedDay(event.target.value); }}
              className="absolute inset-0 opacity-0" />
          </label>
        </div>
        <button type="button" disabled={day >= today} onClick={() => setPickedDay(iso(addDays(parseISO(day), 1)))} aria-label="Jour suivant" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white disabled:opacity-40 dark:bg-gray-900">
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </header>

      {/* Seul le total manque : les repas restent affichés en dessous */}
      {current && !totals && !current.failed ? (
        <section aria-label="Total du jour" role="alert" className="mt-5 flex flex-col items-center gap-1 rounded-card bg-white px-[18px] py-5 text-center dark:bg-gray-900">
          <p className="text-[15px] font-semibold">Total indisponible.</p>
          <p className="text-sm text-muted dark:text-gray-400">Vos repas sont bien enregistrés : le total n’a pas pu être chargé.</p>
          <button type="button" disabled={retrying} onClick={retryDay} className="mt-3 h-11 rounded-full bg-primary-500 px-6 text-[15px] font-semibold text-white disabled:opacity-60">
            {retrying ? "Chargement…" : "Réessayer"}
          </button>
        </section>
      ) : (
        <section aria-label="Total du jour" aria-busy={!current} className="mt-5 flex flex-col gap-2.5 rounded-card bg-white px-[18px] py-4 dark:bg-gray-900">
          <div className="flex items-baseline justify-between gap-3">
            <span className="font-numeric text-[26px] font-semibold">{totals ? kcal(consumed) : current ? "—" : "…"} <span className="text-sm font-medium text-muted">kcal</span></span>
            {remaining !== null && totals && (
              <span className="text-[13px] text-muted dark:text-gray-400">{remaining >= 0 ? `Reste ${kcal(remaining)} kcal` : `${kcal(-remaining)} kcal au-dessus de l’objectif`}</span>
            )}
          </div>
          <div className="h-2 rounded-full bg-warm-100 dark:bg-gray-800">
            <div className={`h-2 rounded-full transition-[width] duration-700 ${remaining !== null && remaining < 0 ? "bg-accent-500" : "bg-primary-500"}`}
              style={{ width: `${goal ? Math.min((consumed / goal) * 100, 100) : 0}%` }} />
          </div>
          {totals && (
            <span className="font-numeric text-xs text-muted dark:text-gray-400">
              Protéines {kcal(totals.protein)} g · Glucides {kcal(totals.carbs)} g · Lipides {kcal(totals.fat)} g
            </span>
          )}
        </section>
      )}

      <div className="relative mt-4">
        <div className="flex h-[52px] items-center gap-2.5 rounded-full bg-white pl-4 pr-1.5 ring-[1.5px] ring-inset ring-warm-300 focus-within:ring-2 focus-within:ring-primary-500 dark:bg-gray-900 dark:ring-gray-700">
          <Search size={18} className="text-muted" aria-hidden="true" />
          <label htmlFor="journal-search" className="sr-only">Ajouter un aliment au journal</label>
          <input id="journal-search" type="search" autoComplete="off" value={search} onChange={(event) => setSearch(event.target.value)}
            placeholder="Ajouter un aliment" className="flex-1 bg-transparent text-base outline-none placeholder:text-muted" />
          {search && (
            <button type="button" onClick={() => setSearch("")} aria-label="Effacer la recherche" className="flex h-10 w-10 items-center justify-center rounded-full text-muted"><X size={18} aria-hidden="true" /></button>
          )}
          <Link href={`/scanner?from=journal&date=${day}`} aria-label="Scanner un produit" className="flex h-10 w-10 items-center justify-center rounded-full bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-100">
            <ScanBarcode size={18} aria-hidden="true" />
          </Link>
        </div>
        {term.length >= 2 && (
          <div className="absolute inset-x-0 top-[58px] z-20 max-h-72 overflow-y-auto rounded-[20px] bg-white shadow-float dark:bg-gray-900">
            {searchFailed ? (
              <div role="alert" className="flex items-center justify-between gap-3 px-4 py-3">
                <p className="text-sm">
                  <span className="font-semibold">Catalogue indisponible.</span>{" "}
                  <span className="text-muted dark:text-gray-400">La recherche n’a pas abouti : vérifiez la connexion, ou utilisez le scanner.</span>
                </p>
                <button type="button" onClick={retrySearch} className="h-9 shrink-0 rounded-full bg-white px-3.5 text-sm font-semibold ring-[1.5px] ring-inset ring-warm-300 dark:bg-gray-900 dark:ring-gray-700">
                  Réessayer
                </button>
              </div>
            ) : searched && matches.length === 0 ? (
              <p role="status" className="px-4 py-3.5 text-sm text-muted">Aucun aliment trouvé. Essayez le scanner.</p>
            ) : (
              <ul className="divide-y divide-warm-100 dark:divide-gray-800">
                {matches.map((food) => (
                  <li key={food.id}>
                    <button type="button" onClick={() => choose(food)} className="flex min-h-[52px] w-full flex-col justify-center px-4 text-left">
                      <span className="text-[15px] font-semibold">{food.name}</span>
                      <span className="text-xs text-muted dark:text-gray-400">
                        {[food.brand, food.calories !== null ? `${Math.round(food.calories)} kcal / 100 ${food.package_unit === "ml" ? "ml" : "g"}` : "valeurs inconnues"].filter(Boolean).join(" · ")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {recent.length > 0 && (
        <div className="-mx-5 mt-3 flex items-center gap-2 overflow-x-auto px-5 pb-1 scrollbar-hide">
          <span className="shrink-0 text-[13px] text-muted dark:text-gray-400">Récents</span>
          {recent.map((food) => (
            <button key={food.id} type="button" onClick={() => choose(food)} className="h-9 shrink-0 rounded-full bg-white px-3.5 text-[13px] font-medium dark:bg-gray-900">
              {food.name}
            </button>
          ))}
        </div>
      )}

      {showRepeat && lastMeal && (
        <button type="button" onClick={() => setRepeating(lastMeal)}
          className="mt-4 flex w-full items-center gap-3 rounded-card bg-white px-4 py-3.5 text-left transition active:scale-[0.99] dark:bg-gray-900">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-100">
            <History size={18} aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-[15px] font-semibold">{repeatTitle(lastMeal.meal_type)}</span>
            <span className="truncate text-[13px] text-muted dark:text-gray-400">{lastMealSummary(lastMeal.items)}</span>
          </span>
          <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden="true" />
        </button>
      )}

      <div className="mt-5 flex flex-col gap-5">
        {!current ? (
          [0, 1].map((i) => <div key={i} aria-hidden="true" className="h-24 animate-shimmer rounded-[20px] bg-white dark:bg-gray-900" />)
        ) : current.failed ? (
          <div role="alert" className="rounded-card bg-white p-6 text-center dark:bg-gray-900">
            <p className="text-[15px] font-semibold">Impossible de charger les repas.</p>
            <p className="mt-1 text-sm text-muted dark:text-gray-400">Vos saisies ne sont pas perdues : vérifiez la connexion puis réessayez.</p>
            <button
              type="button"
              disabled={retrying}
              onClick={retryDay}
              className="mt-4 h-11 rounded-full bg-primary-500 px-6 text-[15px] font-semibold text-white disabled:opacity-60"
            >
              {retrying ? "Chargement…" : "Réessayer"}
            </button>
          </div>
        ) : sections.length === 0 ? (
          <div className="rounded-card bg-white p-6 text-center dark:bg-gray-900">
            <p className="text-[15px] font-semibold">Rien de noté pour ce jour.</p>
            <p className="mt-1 text-sm text-muted dark:text-gray-400">Ajoutez un aliment ci-dessus, ou marquez un repas planifié comme mangé.</p>
          </div>
        ) : (
          sections.map((section) => (
            <section key={section.meal} aria-labelledby={`repas-${section.meal}`} className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between px-1">
                <h2 id={`repas-${section.meal}`} className="text-[13px] font-semibold text-muted dark:text-gray-400">{MEAL_LABELS[section.meal]}</h2>
                <span className="font-numeric text-[13px] text-muted dark:text-gray-400">{kcal(section.total)} kcal</span>
              </div>
              <ul className="divide-y divide-warm-100 overflow-hidden rounded-[20px] bg-white dark:divide-gray-800 dark:bg-gray-900">
                {section.meals.map((meal) => (
                  <li key={`plan-${meal.id}`}>
                    <Link href={`/calendrier?jour=${day}&repas=${meal.id}`} className="flex min-h-[60px] items-center gap-3 px-4 py-3">
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-[15px] font-semibold">{meal.recipe_name}</span>
                        <span className="text-xs text-muted dark:text-gray-400">Repas planifié · {meal.consumed_portions.toLocaleString("fr-FR")} portion{meal.consumed_portions > 1 ? "s" : ""}</span>
                      </span>
                      <span className="font-numeric shrink-0 text-sm font-semibold">{kcal(meal.calories * meal.consumed_portions)}</span>
                    </Link>
                  </li>
                ))}
                {section.entries.map((entry) => (
                  <li key={entry.id}>
                    <button type="button" onClick={() => setEditing(entry)} className="flex min-h-[60px] w-full items-center gap-3 px-4 py-3 text-left">
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-[15px] font-semibold">{entry.name}</span>
                        <span className="flex items-center gap-1.5 text-xs text-muted dark:text-gray-400">
                          {entry.grams.toLocaleString("fr-FR")} {entry.unit ?? "g"}
                          {entry.from_pantry && <span className="rounded-full bg-primary-100 px-2 py-0.5 font-semibold text-primary-700 dark:bg-primary-900/40 dark:text-primary-100">Garde-manger</span>}
                        </span>
                      </span>
                      <span className="font-numeric shrink-0 text-sm font-semibold">{kcal((entry.calories_100g * entry.grams) / 100)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
      </div>

      <AddFoodSheet food={adding} day={day} onClose={() => setAdding(null)} onAdded={(message) => changed(message)} />
      <RepeatMealSheet meal={repeating} day={day} onClose={() => setRepeating(null)} onAdded={(message) => changed(message)} />
      <JournalEntrySheet entry={editing} onClose={() => setEditing(null)} onChanged={changed} />
      <Toast message={toast} onDismiss={dismissToast} />
    </div>
  );
}
