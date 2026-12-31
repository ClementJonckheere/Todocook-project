"use client";

import { useKitchenRevision } from "@/lib/use-kitchen-sync";

import { useEffect, useMemo, useState } from "react";
import { Heart, Search, Star } from "lucide-react";
import { addDays, format, parseISO, startOfWeek } from "date-fns";
import { fr } from "date-fns/locale";
import { apiUrl } from "@/lib/api";
import { BottomSheet } from "@/components/ui/BottomSheet";
import Link from "next/link";
import { PlatePicker } from "@/components/planning/PlatePicker";
import type { PlannedMeal } from "@/components/planning/MealActionsSheet";
import { initialPlate, makePlate, readPlate } from "@/lib/plate";
import { composeDish } from "@/lib/meal-draft";
import { outOfSeason, weekIdeas } from "@/lib/season";
import { usePlanChoice } from "@/lib/use-plan-recipe";
import { useAuth } from "@/contexts/AuthContext";
import { DinersPicker, isFamily } from "@/components/planning/DinersPicker";
import { dinersText, totalPortions, type Diners, type FamilyMeal } from "@/lib/family-meal";
import type { Household } from "@/lib/household";
import { capitalize, quantityText } from "@/lib/units";
import { matchRecipes, parseMealRequest, resolveRequest, suggestDiners, type RecipeChoice as Recipe } from "@/lib/meal-request";
import { withTimeout } from "@/lib/abort";

type Slot = { diners?:Diners; token: string; family: boolean; name: string };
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
export function RecipeSearchSheet({ open, today, days: dayOptions, initialDay, initialRecipe, replacement, onClose, onPlanned }: {
  open: boolean;
  today: string;
  /** Jours proposés (par défaut : aujourd'hui et les 6 suivants) */
  days?: string[];
  /** Jour présélectionné (par défaut : le premier proposé) */
  initialDay?: string;
  initialRecipe?: {id:number;portions:number};
  replacement?: PlannedMeal | FamilyMeal;
  onClose: () => void;
  onPlanned: (message: string, date: string) => void;
}) {
  const roster = useKitchenRevision("home");
  const catalog = useKitchenRevision("recipes");
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState<Recipe[] | null>();
  const [retry, setRetry] = useState(0);
  const parsed = useMemo(() => parseMealRequest(query, today), [query, today]);
  const [selectedId, setSelectedId] = useState<Recipe["id"] | null>(initialRecipe?.id ?? null);
  const [slot, setSlot] = useState<{ key: string; rows: Slot[] | null }>();
  const [target, setTarget] = useState<string>("");
  const [refresh, setRefresh] = useState(0);
  const [day, setDay] = useState(today);
  const [meal, setMeal] = useState("diner");
  const [portions, setPortions] = useState(String(initialRecipe?.portions ?? 1));
  const amount = Number(portions.trim().replace(",", "."));
  const valid = /^\d+([.,]\d+)?$/.test(portions.trim()) && amount > 0 && amount <= 100;
  const planChoice = usePlanChoice();
  const { user } = useAuth();
  // Distinguer une liste en chargement, une erreur et un vrai foyer individuel.
  const [home, setHome] = useState<Household | null>();
  const [attempt, setAttempt] = useState(0);
  const [personalOnly, setPersonalOnly] = useState(false);
  // « Sauce pour pâtes » : un « pour » suivi d'aucun prénom du foyer peut faire partie du plat
  const request = useMemo(() => resolveRequest(parsed, home, index), [parsed, home, index]);
  const recipes = useMemo(() => matchRecipes(index ?? [], request.dish), [index, request.dish]);
  const [building, setBuilding] = useState(false);
  const [plate, setPlate] = useState(initialPlate);
  const draft = useMemo(() => building ? makePlate(plate) : composeDish(request.dish), [building, plate, request.dish]);
  const proposal = draft && !index?.some(r => r.name === draft.name ||
    r.name.toLocaleLowerCase("fr") === request.dish.toLocaleLowerCase("fr")) ? draft : null;
  const selected = selectedId === 0 && draft ? { id: 0, name: draft.name, foods: draft.ingredients.map(i => i.name) }
    : index?.find(recipe => recipe.id === selectedId);
  const outside = outOfSeason(selected?.foods ?? [], day);
  const interpreted = Boolean(request.date || request.slot || request.people || request.names || request.guests);
  // Convives choisis ; par défaut tout le foyer
  const [chosen, setDiners] = useState<Diners | null>(null);
  const suggestion = home && suggestDiners(request, home, user?.id);
  const slotKey = day + ":" + meal + ":" + refresh;
  const rows = slot?.key === slotKey ? slot.rows : undefined;
  const matching:Slot|undefined = replacement?.replace_token
    ? { token: replacement.replace_token, name: replacement.recipe_name, family: "members" in replacement }
    : rows?.find(row => row.token === target);
  const replace = replacement ? replacement.replace_token ?? "" : !rows ? "" : !rows.length ? "empty" : matching ? matching.token : target === "keep" ? "keep" : "";
  const inherit = !request.people && !request.names && !request.guests && !chosen && matching?.diners;
  const diners = chosen ?? (inherit || suggestion?.diners) ?? null;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch(apiUrl("/api/household"), { signal: withTimeout(controller.signal, 12000) })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (!controller.signal.aborted) setHome(data?.home ?? null); })
      .catch(() => { if (!controller.signal.aborted) setHome(null); });
    return () => controller.abort();
  }, [open, attempt, roster]);
  const retain = replacement && !request.people && !request.names && !request.guests;
  const family = !!home && diners !== null && (matching?.family || (retain ? "members" in replacement : (isFamily(home) || !!request.people || !!request.names || !!request.guests)));
  const headcount = diners ? diners.members.length + diners.profiles.length + diners.guests : 0;
  const countMismatch = family && !!request.people && headcount !== request.people + (request.guests ?? 0);
  const solo = !family || (!matching?.family && !(retain && "members" in replacement) && diners!.members.length === 1 && diners!.members[0].id === user?.id && !diners!.profiles.length && diners!.guests === 0);
  const tooManyGuests = !!request.people && !!home && request.people + (request.guests ?? 0) > home.members.length + home.profiles.length + 50;
  const conflicting = replacement && ((request.date && request.date !== replacement.date) ||
    (request.slot && request.slot !== replacement.meal_type));
  const ready = !(matching?.family && !home) && !conflicting && !request.issue && !!day && !countMismatch && (family ? totalPortions(diners!) > 0 && totalPortions(diners!) <= 100 : (!!home || personalOnly) && valid);
  const [summary, setSummary] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch(apiUrl("/api/recipes?picker=1"), { signal: withTimeout(controller.signal, 12000) })
      .then(res => res.ok ? res.json() : null)
      .then(data => { if (!controller.signal.aborted) setIndex(Array.isArray(data) ? data : null); })
      .catch(() => { if (!controller.signal.aborted) setIndex(null); });
    return () => controller.abort();
  }, [open, retry, catalog]);

  const scaled = family && diners ? totalPortions(diners) : valid ? amount : 1;
  useEffect(() => {
    if (replacement || !open || selectedId === null || !day || summary) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ date: day, meal_type: meal });
    fetch(apiUrl("/api/meal-choice?" + params), { signal: withTimeout(controller.signal, 12000) })
      .then(res => res.ok ? res.json() : null)
      .then(items => {
        if (controller.signal.aborted) return;
        setSlot({ key: slotKey, rows: Array.isArray(items) ? items : null });
        setTarget("");
      })
      .catch(() => { if (!controller.signal.aborted) setSlot({ key: slotKey, rows: null }); });
    return () => controller.abort();
  }, [open, selectedId, day, meal, slotKey, summary, replacement]);

  const close = () => {
    if (busy) return;
    setBuilding(false);
    setPlate(initialPlate);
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
    if (!selected || busy || !ready || !replace) return;
    setBusy(true);
    setError("");
    try {
      const when = day === today ? "aujourd’hui" : format(parseISO(day), "EEEE d MMMM", { locale: fr });
      const choice = { home: home?.id, date: day, meal_type: meal, replace,
        ...(selected.id ? { recipe_id: selected.id } : { draft: selected.name }) };
      let message: string;
      if (solo) {
        const planned = family ? diners!.members[0].portions : amount;
        await planChoice({ ...choice, planned_portions: planned });
        message = `« ${selected.name} » prévu ${when} · ${planned.toLocaleString("fr-FR")} portion${planned > 1 ? "s" : ""}`;
      } else {
        const created: FamilyMeal = await planChoice({ ...choice, ...diners! });
        const total = totalPortions(created);
        message = `« ${selected.name} » prévu ${when} pour le foyer · ${total.toLocaleString("fr-FR")} portion${total > 1 ? "s" : ""} (${dinersText(created)})`;
      }
      if (matching) message += " · remplace « " + matching.name + " »";
      setSummary(message);
      onPlanned(message, day);
      setQuery("");
    } catch (failure) {
      if (failure instanceof Error && "refused" in failure && failure.refused) setRefresh(n => n + 1);
      setError(failure instanceof Error && (failure as Error & { refused?: boolean }).refused
        ? failure.message
        : "Ajout non confirmé. Réessayez avec les mêmes choix pour éviter un doublon.");
    } finally {
      setBusy(false);
    }
  };

  const initialDays = useMemo(() => dayOptions ?? Array.from({ length: 7 }, (_, i) => format(addDays(parseISO(today), i), "yyyy-MM-dd")), [dayOptions, today]);
  const startDay = replacement?.date ?? request.date ?? (initialDay && initialDays.includes(initialDay) ? initialDay : initialDays[0]);
  const days = day && !initialDays.includes(day)
    ? Array.from({ length: 7 }, (_, i) => format(addDays(parseISO(day), i), "yyyy-MM-dd"))
    : initialDays;
  const ideas = useMemo(() => open && !query && !building && selectedId === null && !summary
    ? weekIdeas((index ?? []).filter(r => r.id !== replacement?.recipe_id),
      replacement ? [replacement.date] : initialDays.filter(date => date >= today))
    : [], [open, query, building, selectedId, summary, index, replacement, initialDays, today]);
  const choose = (recipe: { id: number }, date = startDay) => {
    setSlot(undefined);
    setTarget("");
    setSelectedId(recipe.id);
    setMeal(replacement?.meal_type ?? request.slot ?? "diner");
    setDay(replacement?.date ?? date);
    setPortions(retain && "planned_portions" in replacement ? String(replacement.planned_portions) : "1");
    const shares = (people: Diners["members"]) => people.map(({ id, portions }) => ({ id, portions }));
    setDiners(retain && "members" in replacement ? {
      members: shares(replacement.members), profiles: shares(replacement.profiles), guests: replacement.guests,
    } : null);
    setError("");
  };

  return (
    <BottomSheet open={open} title={summary ? "Repas ajouté" : replacement ? "Remplacer le plat" : selected ? "Ajouter au planning" : "Que voulez-vous manger ?"} onClose={close}>
      {summary ? (
        <ShoppingSummary day={day} today={today} message={summary} close={close} />
      ) : initialRecipe && selectedId===initialRecipe.id && index===undefined ? (
        <p role="status" className="p-4">Vérification du repas…</p>
      ) : !selected ? (
        <div className="flex flex-col gap-3 pb-2">
          {initialRecipe && selectedId===initialRecipe.id && index && <p role="alert">Cette recette n’est plus disponible. Choisissez un autre plat.</p>}
          {replacement && <p className="rounded-2xl bg-primary-100 p-3 text-sm dark:bg-primary-900/40">
            {capitalize(format(parseISO(replacement.date), "EEEE d MMMM", { locale: fr }))} · {MEALS.find(m => m.value === replacement.meal_type)?.label}
            <strong className="block">{replacement.recipe_name}</strong>
            {retain && "Convives et portions conservés"}
          </p>}
          {conflicting && <p role="alert">Pour changer la date ou le créneau, revenez au planning et choisissez « Ajouter un repas ».</p>}
          <button type="button" disabled={!!conflicting || !!request.issue} aria-expanded={building} onClick={() => {
            if (!building) setPlate(readPlate(request.dish.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()) ?? initialPlate);
            setBuilding(!building);
          }} className="min-h-11 rounded-full border border-primary-500 text-sm font-semibold text-primary-700 dark:text-primary-300">
            {building ? "Retour à la recherche" : "Composer mon plat"}
          </button>
          {building ? <PlatePicker date={startDay} value={plate} update={setPlate} choose={() => choose({ id: 0 })} /> : <>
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
          {!replacement && !query && <div className="px-1 text-sm text-muted dark:text-gray-400">
            <p>Écrivez une phrase ou cherchez simplement une recette.</p>
            <button type="button" className="mt-2 text-left font-semibold text-primary-700 underline dark:text-primary-300"
              onClick={() => setQuery("Saumon demain midi pour quatre personnes")}>Saumon demain midi pour quatre personnes</button>
          </div>}
          {!query && !!ideas.length && <section className="rounded-2xl bg-primary-50 p-3 dark:bg-primary-900/30">
            <h3 className="font-semibold">{replacement ? "Suggestion de saison" : "Idées de saison pour la semaine"}</h3>
            <p className="text-xs">France métropolitaine · touchez un plat pour choisir les convives.</p>
            {ideas.map(({ date, recipe }) => <button key={date} type="button" onClick={() => choose(recipe, date)}
              className="flex min-h-11 w-full items-center gap-2 border-b border-primary-200 py-2 text-left text-sm last:border-0">
              <span className="w-16 shrink-0 font-semibold">{format(parseISO(date), "EEE d", { locale: fr })}</span>{recipe.name}
            </button>)}
          </section>}
          {request.issue ? <p role="alert" className="p-2 text-sm text-accent-700">{request.issue}</p> :
            interpreted && <p role="status" className="rounded-xl bg-primary-100 p-3 text-sm dark:bg-primary-900/40">
              {[capitalize(request.dish), format(parseISO(startDay), "EEEE d MMMM", { locale: fr }),
                MEALS.find(m => m.value === (replacement?.meal_type ?? request.slot ?? "diner"))?.label,
                request.people && `${request.people} pers.`, request.names?.join(" et "),
                request.guests && `+ ${request.guests} invité(s)`].filter(Boolean).join(" · ")}
            </p>}
          {index && proposal && !request.issue && <button type="button" onClick={() => choose({ id: 0 })}
            className="rounded-2xl border border-primary-400 p-4 text-left">
            <span className="block text-xs font-semibold">Nouvelle proposition · {proposal.minutes} min</span>
            <span className="font-bold">{proposal.name}</span>
            <span className="mt-1 block text-sm">Vérifier les ingrédients et les étapes →</span>
          </button>}
          {index === null ? <p role="alert">Recettes indisponibles. <button className="underline" onClick={() => { setIndex(undefined); setRetry(n => n + 1); }}>Réessayer</button></p>
            : !index ? <p role="status">Chargement des recettes…</p>
            : !request.issue && query.trim() && !proposal && !recipes.length && <div role="status" className="px-1 text-sm">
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
          {!request.issue && !!request.dish && recipes.length > 0 && (
            <Link href="/creation-recette" className="py-3 text-sm font-semibold underline">Créer une autre recette</Link>
          )}
          </>}
        </div>
      ) : (
        <div className="flex flex-col gap-4 pb-2">
          <div className="rounded-2xl bg-primary-100 p-3 dark:bg-primary-900/40">
            {replacement && <p className="text-sm">À la place de « {replacement.recipe_name} »</p>}
            <p className="font-semibold">{selected.name}</p>
            <p className="text-sm">{day && format(parseISO(day), "EEEE d MMMM yyyy", { locale: fr })} · {MEALS.find(m => m.value === meal)?.label}</p>
          </div>
          {!replacement && <>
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
          </>}
          {outside.length > 0 && <p role="status" className="rounded-xl bg-amber-100 p-3 text-sm text-amber-950">
            Hors saison à cette date en France métropolitaine · {outside.join(", ")}. Vous pouvez conserver ce choix ou changer de plat.
          </p>}
          {selectedId === 0 && draft && <section className="rounded-2xl border p-4 text-sm">
            <h3 className="font-bold">Nouvelle recette · {scaled.toLocaleString("fr-FR")} {scaled > 1 ? "portions" : "portion"}</h3>
            <ul className="my-2">{draft.ingredients.map(i => <li key={i.name} className="flex justify-between gap-2 py-1">
              <span>{i.name}</span><strong>{quantityText(i.quantity * scaled, i.unit)}</strong>
            </li>)}</ul>
            <p>{draft.instructions}</p>
            <p className="mt-2 font-semibold">{solo ? "Recette privée" : "Recette partagée avec votre foyer"} après confirmation.</p>
          </section>}
          {!replacement && day && (rows === undefined ? <p role="status">Vérification du planning…</p> : rows === null ?
            <p role="alert">Planning indisponible. <button className="underline" onClick={() => setRefresh(n => n + 1)}>Réessayer</button></p>
            : rows.length > 0 && <fieldset disabled={busy} className="rounded-2xl border p-3 text-sm">
              <legend className="font-bold">Un repas est déjà prévu</legend>
              {rows.map(row => <label key={row.token} className="flex min-h-11 items-center gap-2">
                <input type="radio" name="replaceMeal" checked={target === row.token} onChange={() => {
                  setTarget(row.token);
                  if (!row.family && !isFamily(home) && row.diners?.members[0] && !request.people)
                    setPortions(String(row.diners.members[0].portions));
                }} />
                Remplacer « {row.name} » {row.family ? "(tout le foyer)" : "(moi)"}
              </label>)}
              <label className="flex min-h-11 items-center gap-2">
                <input type="radio" name="replaceMeal" checked={target === "keep"} onChange={() => setTarget("keep")} />
                Conserver et ajouter un autre plat
              </label>
              {matching?.family && <p>{inherit ? "Convives et portions du repas initial repris ci-dessous." : "Vérifiez les convives du nouveau repas ci-dessous."}</p>}
            </fieldset>)}
          {home === undefined ? (
            <p role="status">Chargement des convives…</p>
          ) : !home && (!personalOnly || matching?.family) ? (
            <div role="alert" className="rounded-xl bg-amber-100 p-3 text-sm text-amber-950">
              <p>Impossible de charger les convives du foyer.</p>
              <div className="flex flex-wrap gap-4 font-semibold underline">
                <button type="button" className="min-h-11" onClick={() => { setHome(undefined); setAttempt(n => n + 1); }}>Réessayer</button>
                {!matching?.family && <button type="button" className="min-h-11" onClick={() => setPersonalOnly(true)}>Prévoir pour moi seul</button>}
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
          {conflicting && <p role="alert">La date ou le créneau demandé ne correspond pas au repas à remplacer. Revenez à la recherche pour le corriger.</p>}
          {error && <p role="alert" className="text-sm text-accent-700">{error}</p>}
          <div className="flex gap-2.5">
            <button type="button" disabled={busy || !ready || !replace} onClick={plan} className="h-12 flex-1 rounded-full bg-primary-500 text-[15px] font-semibold text-white disabled:opacity-60">
              {matching ? "Remplacer le repas" : "Ajouter au planning"}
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
