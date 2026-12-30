"use client";

import { useKitchenRevision } from "@/lib/use-kitchen-sync";

import { useEffect, useMemo, useState } from "react";
import { Heart, Search, Star } from "lucide-react";
import { addDays, format, parseISO, startOfWeek } from "date-fns";
import { fr } from "date-fns/locale";
import { apiUrl } from "@/lib/api";
import { BottomSheet } from "@/components/ui/BottomSheet";
import Link from "next/link";
import { usePlanFamilyMeal, usePlanRecipe } from "@/lib/use-plan-recipe";
import { useAuth } from "@/contexts/AuthContext";
import { DinersPicker, isFamily } from "@/components/planning/DinersPicker";
import { dinersText, totalPortions, type Diners, type FamilyMeal } from "@/lib/family-meal";
import type { Household } from "@/lib/household";
import { capitalize, quantityText } from "@/lib/units";
import { matchRecipes, parseMealRequest, resolveRequest, suggestDiners, type RecipeChoice as Recipe } from "@/lib/meal-request";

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
  onPlanned: (message: string, date: string) => void;
}) {
  const roster = useKitchenRevision("home");
  const catalog = useKitchenRevision("recipes");
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState<Recipe[] | null>();
  const [retry, setRetry] = useState(0);
  const parsed = useMemo(() => parseMealRequest(query, today), [query, today]);
  const [selectedId, setSelectedId] = useState<Recipe["id"] | null>(null);
  const selected = index?.find(recipe => recipe.id === selectedId);
  const [day, setDay] = useState(today);
  const [meal, setMeal] = useState("diner");
  const [portions, setPortions] = useState("1");
  const amount = Number(portions.trim().replace(",", "."));
  const valid = /^\d+([.,]\d+)?$/.test(portions.trim()) && amount > 0 && amount <= 100;
  const planRecipe = usePlanRecipe();
  const planFamily = usePlanFamilyMeal();
  const { user } = useAuth();
  // Distinguer une liste en chargement, une erreur et un vrai foyer individuel.
  const [home, setHome] = useState<Household | null>();
  const [attempt, setAttempt] = useState(0);
  const [personalOnly, setPersonalOnly] = useState(false);
  // « Sauce pour pâtes » : un « pour » suivi d'aucun prénom du foyer peut faire partie du plat
  const request = useMemo(() => resolveRequest(parsed, home, index), [parsed, home, index]);
  const recipes = useMemo(() => matchRecipes(index ?? [], request.dish), [index, request.dish]);
  const interpreted = Boolean(request.date || request.slot || request.people || request.names || request.guests);
  // Convives choisis ; par défaut tout le foyer
  const [chosen, setDiners] = useState<Diners | null>(null);
  const suggestion = home && suggestDiners(request, home, user?.id);
  const diners = chosen ?? suggestion?.diners ?? null;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch(apiUrl("/api/household"), { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]) })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (!controller.signal.aborted) setHome(data?.home ?? null); })
      .catch(() => { if (!controller.signal.aborted) setHome(null); });
    return () => controller.abort();
  }, [open, attempt, roster]);
  const family = diners !== null && (isFamily(home) || !!request.people || !!request.names || !!request.guests);
  const headcount = diners ? diners.members.length + diners.profiles.length + diners.guests : 0;
  const countMismatch = family && !!request.people && headcount !== request.people + (request.guests ?? 0);
  const solo = !family || (diners!.members.length === 1 && diners!.members[0].id === user?.id && !diners!.profiles.length && diners!.guests === 0);
  const tooManyGuests = !!request.people && !!home && request.people + (request.guests ?? 0) > home.members.length + home.profiles.length + 50;
  const ready = !!day && !countMismatch && (family ? totalPortions(diners!) > 0 && totalPortions(diners!) <= 100 : (!!home || personalOnly) && valid);
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch(apiUrl("/api/recipes?picker=1"), { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]) })
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (!controller.signal.aborted) setIndex(Array.isArray(data) ? data : null); })
      .catch(() => { if (!controller.signal.aborted) setIndex(null); });
    return () => controller.abort();
  }, [open, retry, catalog]);

  const close = () => {
    if (busy) return;
    setSelectedId(null);
    setIndex(undefined);
    setQuery("");
    setHome(undefined);
    setPersonalOnly(false);
    setDiners(null);
    setSummary("");
    setError("");
    onClose();
  };

  const toggleFavorite = async (recipe: Recipe) => {
    setIndex(prev => prev?.map(r => r.id === recipe.id ? { ...r, is_favorite: !r.is_favorite } : r));
    const res = await fetch(
      recipe.is_favorite ? apiUrl(`/api/favorites?recipeId=${recipe.id}`) : apiUrl("/api/favorites"),
      recipe.is_favorite ? { method: "DELETE" } : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ recipe_id: recipe.id }) }
    ).catch(() => null);
    // Échec : on revient à l'état précédent
    if (!res?.ok) setIndex(prev => prev?.map(r => r.id === recipe.id ? { ...r, is_favorite: recipe.is_favorite } : r));
  };

  const plan = async () => {
    if (!selected || busy || !ready) return;
    setBusy(true);
    setError("");
    try {
      const when = day === today ? "aujourd’hui" : format(parseISO(day), "EEEE d MMMM", { locale: fr });
      let message: string;
      if (solo) {
        const planned = family ? diners!.members[0].portions : amount;
        await planRecipe({ recipe_id: selected.id, date: day, meal_type: meal, planned_portions: planned });
        message = `« ${selected.name} » prévu ${when} · ${planned.toLocaleString("fr-FR")} portion${planned > 1 ? "s" : ""}`;
      } else {
        const created: FamilyMeal = await planFamily({ home: home!.id, recipe_id: selected.id, date: day, meal_type: meal, ...diners! });
        const total = totalPortions(created);
        message = `« ${selected.name} » prévu ${when} pour le foyer · ${total.toLocaleString("fr-FR")} portion${total > 1 ? "s" : ""} (${dinersText(created)})`;
      }
      setSummary(message);
      onPlanned(message, day);
      setQuery("");
    } catch (failure) {
      setError(failure instanceof Error && (failure as Error & { refused?: boolean }).refused
        ? failure.message
        : "Ajout non confirmé. Réessayez avec les mêmes choix pour éviter un doublon.");
    } finally {
      setBusy(false);
    }
  };

  const initialDays = dayOptions ?? Array.from({ length: 7 }, (_, i) => format(addDays(parseISO(today), i), "yyyy-MM-dd"));
  const startDay = request.date ?? (initialDay && initialDays.includes(initialDay) ? initialDay : initialDays[0]);
  const days = day && !initialDays.includes(day)
    ? Array.from({ length: 7 }, (_, i) => format(addDays(parseISO(day), i), "yyyy-MM-dd"))
    : initialDays;
  const choose = (recipe: Recipe) => {
    setSelectedId(recipe.id);
    setMeal(request.slot ?? "diner");
    setDay(startDay);
    setPortions("1");
    setDiners(null);
    setError("");
  };

  return (
    <BottomSheet open={open} title={summary ? "Repas ajouté" : selected ? "Ajouter au planning" : "Que voulez-vous manger ?"} onClose={close}>
      {summary ? (
        <ShoppingSummary day={day} today={today} message={summary} close={close} />
      ) : !selected ? (
        <div className="flex flex-col gap-3 pb-2">
          <label className="flex h-12 items-center gap-2.5 rounded-full bg-warm-50 px-4 dark:bg-gray-800">
            <Search size={18} className="text-muted" aria-hidden="true" />
            <span className="sr-only">Repas, recette ou ingrédient</span>
            <input
              autoFocus
              type="search"
              maxLength={220}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Un plat, une date, des convives…"
              className="flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted dark:text-white"
            />
          </label>
          {!query && <div className="px-1 text-sm text-muted dark:text-gray-400">
            <p>Écrivez une phrase ou cherchez simplement une recette.</p>
            <button type="button" className="mt-2 text-left font-semibold text-primary-700 underline dark:text-primary-300"
              onClick={() => setQuery("Saumon demain midi pour quatre personnes")}>Saumon demain midi pour quatre personnes</button>
          </div>}
          {request.issue ? <p role="alert" className="p-2 text-sm text-accent-700">{request.issue}</p> :
            interpreted && <p role="status" className="rounded-xl bg-primary-100 p-3 text-sm dark:bg-primary-900/40">
              {[capitalize(request.dish), format(parseISO(startDay), "EEEE d MMMM", { locale: fr }),
                MEALS.find(m => m.value === (request.slot ?? "diner"))?.label,
                request.people && `${request.people} pers.`, request.names?.join(" et "),
                request.guests && `+ ${request.guests} invité(s)`].filter(Boolean).join(" · ")}
            </p>}
          {index === null ? <p role="alert">Recettes indisponibles. <button className="underline" onClick={() => { setIndex(undefined); setRetry(n => n + 1); }}>Réessayer</button></p>
            : !index ? <p role="status">Chargement des recettes…</p>
            : !request.issue && query.trim() && !recipes.length && <div role="status" className="px-1 text-sm">
              {!request.dish ? "Précisez le plat à préparer." : <>
                <p>Aucune recette trouvée. Essayez un nom plus court ou un ingrédient.</p>
                <Link href="/creation-recette" className="inline-block py-3 font-semibold underline">Créer une recette</Link>
              </>}
            </div>}
          <ul className="divide-y divide-warm-100 dark:divide-gray-800">
            {!request.issue && recipes.map((recipe) => (
              <li key={recipe.id} className="flex items-center gap-2 py-1">
                <button type="button" onClick={() => choose(recipe)} className="flex min-h-[52px] flex-1 flex-col justify-center text-left">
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
          <div className="rounded-2xl bg-primary-100 p-3 dark:bg-primary-900/40">
            <p className="font-semibold">{selected.name}</p>
            <p className="text-sm">{day && format(parseISO(day), "EEEE d MMMM yyyy", { locale: fr })} · {MEALS.find(m => m.value === meal)?.label}</p>
          </div>
          <div className="flex flex-col gap-2">
            <label className="flex items-center justify-between gap-2 text-sm font-semibold">Jour
              <input aria-label="Date du repas" type="date" disabled={busy} className="min-w-0 rounded-lg border bg-transparent p-2" value={day} onChange={e => setDay(e.target.value)} />
            </label>
            <div className="-mx-5 flex gap-2 overflow-x-auto px-5 scrollbar-hide">
              {days.map((value) => (
                <button key={value} type="button" disabled={busy} aria-pressed={value === day} onClick={() => setDay(value)} className={chip(value === day)}>
                  {value === today ? "Aujourd’hui" : capitalize(format(parseISO(value), "EEE d", { locale: fr }).replace(".", ""))}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <span className="text-sm font-semibold text-ink dark:text-white">Repas</span>
            <div className="flex flex-wrap gap-2">
              {MEALS.map((option) => (
                <button key={option.value} type="button" disabled={busy} aria-pressed={option.value === meal} onClick={() => setMeal(option.value)} className={chip(option.value === meal)}>
                  {option.label}
                </button>
              ))}
            </div>
          </div>
          {home === undefined ? (
            <p role="status">Chargement des convives…</p>
          ) : !home && !personalOnly ? (
            <div role="alert" className="rounded-xl bg-amber-100 p-3 text-sm text-amber-950">
              <p>Impossible de charger les convives du foyer.</p>
              <div className="flex flex-wrap gap-4 font-semibold underline">
                <button type="button" className="min-h-11" onClick={() => { setHome(undefined); setAttempt(n => n + 1); }}>Réessayer</button>
                <button type="button" className="min-h-11" onClick={() => setPersonalOnly(true)}>Prévoir pour moi seul</button>
              </div>
            </div>
          ) : family ? (
            <>
              {tooManyGuests ? <p role="alert">Maximum 50 invités. Revenez à la phrase pour ajuster le nombre de personnes.</p>
                : countMismatch ? <p role="status" className="text-sm font-semibold">Choisissez les convives · {headcount} sur {(request.people ?? 0) + (request.guests ?? 0)}</p>
                : !chosen && suggestion?.note && <p role="status">{suggestion.note}</p>}
              <DinersPicker home={home!} me={user?.id} value={diners!} onChange={setDiners} disabled={busy} />
            </>
          ) : (
            <>
              <label className="flex items-center justify-between gap-2 text-sm font-semibold">
                {personalOnly ? "Portions pour moi seul" : "Portions prévues"}
                <input inputMode="decimal" value={portions} disabled={busy} aria-invalid={!valid}
                  onChange={(event) => setPortions(event.target.value)}
                  className="h-11 w-24 rounded-xl border bg-transparent px-3 text-base" />
              </label>
              {!valid && <p role="alert">Indiquez une quantité supérieure à 0 et jusqu’à 100 portions, par exemple 1,5.</p>}
            </>
          )}
          {error && <p role="alert" className="text-sm text-accent-700">{error}</p>}
          <div className="flex gap-2.5">
            <button type="button" disabled={busy || !ready} onClick={plan} className="h-12 flex-1 rounded-full bg-primary-500 text-[15px] font-semibold text-white disabled:opacity-60">
              Ajouter au planning
            </button>
            <button type="button" disabled={busy} onClick={() => setSelectedId(null)} className="h-12 rounded-full px-4 text-[15px] font-semibold text-ink dark:text-white">Retour</button>
          </div>
        </div>
      )}
    </BottomSheet>
  );
}

type Missing = { id: number; name: string; unit: string; to_buy: number };

/** Un échec de lecture après l'ajout ne doit jamais provoquer un second POST. */
function ShoppingSummary({ day, today, message, close }: {
  day: string; today: string; message: string; close: () => void;
}) {
  const live = useKitchenRevision("stock meals recipes shopping");
  const monday = startOfWeek(parseISO(day), { weekStartsOn: 1 });
  const week = format(monday, "yyyy-MM-dd");
  const end = format(addDays(monday, 6), "yyyy-MM-dd");
  const [items, setItems] = useState<Missing[] | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    fetch(apiUrl(`/api/shopping-list?startDate=${week}&endDate=${end}&today=${today}`), { signal: controller.signal })
      .then((response) => response.ok ? response.json() : null)
      .then((data) => { if (!controller.signal.aborted) setItems(Array.isArray(data) ? data : null); })
      .catch(() => { if (!controller.signal.aborted) setItems(null); });
    return () => controller.abort();
  }, [week, end, today, attempt, live]);

  return (
    <div className="flex flex-col gap-4 pb-2">
      <p className="font-semibold">{message}</p>
      <h3>Ingrédients manquants pour tous les repas de la semaine du {format(monday, "d MMMM", { locale: fr })}</h3>
      <div aria-live="polite">
        {items === undefined ? "Calcul en cours…" : items === null ? (
          <p>Repas enregistré. Courses indisponibles.{" "}
            <button type="button" className="underline" onClick={() => { setItems(undefined); setAttempt(n => n + 1); }}>Réessayer</button>
          </p>
        ) : items.length === 0 ? "Aucun ingrédient manquant." : (
          <ul className="divide-y">
            {items.map(item => (
              <li key={JSON.stringify([item.id, item.unit])} className="flex justify-between gap-2 py-2">
                <span>{item.name}</span><strong className="shrink-0">{quantityText(item.to_buy, item.unit)}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>
      <Link href={`/liste-courses?semaine=${week}`} onClick={close} className="rounded-full bg-primary-500 p-3 text-center font-semibold text-white">Voir les courses</Link>
      <button type="button" onClick={close} className="h-11 font-semibold">Terminer</button>
    </div>
  );
}
