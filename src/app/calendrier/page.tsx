"use client";

import { timeoutSignal } from "@/lib/abort";
import { remainingShopping } from "@/lib/shopping-week";
import { useKitchenRevision } from "@/lib/use-kitchen-sync";
import { WeekPlanner } from "@/components/planning/WeekPlanner";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Check, ChefHat, ChevronLeft, ChevronRight, ClipboardList, MoreHorizontal, NotebookPen, Plus, ShoppingCart, Users } from "lucide-react";
import { addDays, addWeeks, format, parseISO, startOfWeek } from "date-fns";
import { fr } from "date-fns/locale";
import { apiUrl } from "@/lib/api";
import { useToday } from "@/lib/use-today";
import { capitalize } from "@/lib/units";
import { pantryNotice } from "@/components/MealConsumption";
import { RecipeSheet } from "@/components/RecipeSheet";
import { RecipeSearchSheet } from "@/components/home/RecipeSearchSheet";
import { MealActionsSheet, type PlannedMeal } from "@/components/planning/MealActionsSheet";
import { Toast, type ToastAction } from "@/components/ui/Toast";
import { requestFor, type PendingRequest } from "@/lib/request-id";
import { PrepSheet, UseByBadge } from "@/components/planning/PrepSheet";
import { portionsText, prepSummary, type MealPrep, type PrepStorage } from "@/lib/meal-prep";
import { FamilyMealSheet } from "@/components/planning/FamilyMealSheet";
import { dinersText, totalPortions, type Diners, type FamilyMeal } from "@/lib/family-meal";
import type { Household } from "@/lib/household";
import { useAuth } from "@/contexts/AuthContext";

interface Meal extends PlannedMeal {
  prep_time: number | null;
  cook_time: number | null;
  /** Ligne d'un repas du foyer (affiché une seule fois, avec ses convives) */
  family_meal_id?: number | null;
}

const MEAL_LABELS: Record<string, string> = {
  "petit-dejeuner": "Petit-déjeuner",
  dejeuner: "Déjeuner",
  collation: "Collation",
  diner: "Dîner",
};
const MEAL_ORDER = ["petit-dejeuner", "dejeuner", "collation", "diner"];

const iso = (date: Date) => format(date, "yyyy-MM-dd");
const portionsLabel = (value: number) => `${value.toLocaleString("fr-FR")} portion${value > 1 ? "s" : ""}`;
const kcal = (value: number) => Math.round(value).toLocaleString("fr-FR");

export default function PlanningPage() {
  return (
    <Suspense fallback={null}>
      <Planning />
    </Suspense>
  );
}

function Planning() {
  const today = useToday();
  const router = useRouter();
  // Repas ouvert depuis le journal (?jour=AAAA-MM-JJ&repas=id) : sa semaine, son jour, puis sa fiche
  const searchParams = useSearchParams();
  const [request] = useState(() => {
    const jour = searchParams.get("jour");
    return jour && /^\d{4}-\d{2}-\d{2}$/.test(jour) ? { day: jour, meal: Number(searchParams.get("repas")) || null } : null;
  });
  const [weekStart, setWeekStart] = useState(() => iso(startOfWeek(parseISO(request?.day ?? today), { weekStartsOn: 1 })));
  const [pickedDay, setPickedDay] = useState<string | null>(request?.day ?? null);
  const [pendingMeal, setPendingMeal] = useState<number | null>(request?.meal ?? null);
  // La demande est consommée : l'adresse redevient /calendrier
  useEffect(() => {
    if (request) router.replace("/calendrier", { scroll: false });
  }, [request, router]);
  const [data, setData] = useState<{ week: string; meals: Meal[]; family: FamilyMeal[] } | null>(null);
  const { user } = useAuth();
  // Foyer : convives possibles pour modifier un repas commun
  const [home, setHome] = useState<Household | null>(null);
  const [familyOpen, setFamilyOpen] = useState<number | null>(null);
  const [familyBusy, setFamilyBusy] = useState(false);
  const [failedWeek, setFailedWeek] = useState<string | null>(null);
  const [toBuy, setToBuy] = useState<{ week: string; count: number | null } | null>(null);
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision((n) => n + 1);
  // Portions mangées affichées tout de suite (mise à jour optimiste), avant la réponse du serveur
  const [optimistic, setOptimistic] = useState<Record<number, number>>({});
  const [toast, setToast] = useState<{ message: string; detail?: string; actions: ToastAction[] } | null>(null);
  const [actionsMeal, setActionsMeal] = useState<Meal | null>(null);
  const [recipe, setRecipe] = useState<{ id: number; portions: number } | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [replacement, setReplacement] = useState<PlannedMeal | FamilyMeal>();
  // Plats cuisinés en avance (null : pas encore chargés ou indisponibles)
  const [preps, setPreps] = useState<MealPrep[] | null>(null);
  const [prepOpen, setPrepOpen] = useState<number | null>(null);
  const dismissToast = useCallback(() => setToast(null), []);

  const days = Array.from({ length: 7 }, (_, i) => iso(addDays(parseISO(weekStart), i)));
  const weekEnd = days[6];
  // Jour affiché : celui choisi s'il est dans la semaine, sinon aujourd'hui, sinon le lundi
  const selected = pickedDay && days.includes(pickedDay) ? pickedDay : days.includes(today) ? today : weekStart;

  const live = useKitchenRevision("meals recipes stock shopping home", familyBusy);
  useEffect(() => {
    let active = true;
    const read = (path: string) => fetch(apiUrl(path), { signal:timeoutSignal(12000) }).then((res) => (res.ok ? res.json() : null));
    // Repas personnels et repas du foyer : l'un sans l'autre donnerait un planning trompeur
    Promise.all([read(`/api/meal-plans?startDate=${weekStart}&endDate=${weekEnd}`), read(`/api/family-meals?startDate=${weekStart}&endDate=${weekEnd}`)])
      .then(([meals, family]) => {
        if (!active) return;
        if (!Array.isArray(meals) || !Array.isArray(family)) { setFailedWeek(weekStart); return; }
        setFailedWeek(null);
        setData({ week: weekStart, meals, family });
        setOptimistic({});
      })
      .catch(() => { if (active) setFailedWeek(weekStart); });
    fetch(apiUrl("/api/household"), { signal:timeoutSignal(12000) })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => { if (active && body?.home) setHome(body.home); })
      .catch(() => undefined);
    remainingShopping(weekStart,today)
      .then(({remaining}) => { if (active) setToBuy({ week:weekStart, count:remaining }); })
      .catch(() => { if (active) setToBuy({ week: weekStart, count: null }); });
    fetch(apiUrl(`/api/meal-preps?today=${today}`), { signal:timeoutSignal(12000) })
      .then((res) => (res.ok ? res.json() : null))
      .then((list) => { if (active) setPreps(Array.isArray(list) ? list : null); })
      .catch(() => { if (active) setPreps(null); });
    return () => { active = false; };
  }, [weekStart, weekEnd, revision, today, live]);

  const failed = failedWeek === weekStart;
  const loading = data?.week !== weekStart;
  // Fiche du repas demandé, dès que sa semaine est chargée (ajustement pendant le rendu)
  if (pendingMeal !== null && !loading) {
    const target = data!.meals.find((meal) => meal.id === pendingMeal);
    setPendingMeal(null);
    if (target) setActionsMeal(target);
  }
  // Les lignes des repas du foyer sont affichées une seule fois, sous la forme du repas commun
  const meals = (loading ? [] : data!.meals).filter((meal) => !meal.family_meal_id)
    .map((meal) => ({ ...meal, consumed_portions: optimistic[meal.id] ?? meal.consumed_portions }));
  const familyMeals = loading ? [] : data!.family;
  const byMeal = (a: { meal_type: string }, b: { meal_type: string }) => MEAL_ORDER.indexOf(a.meal_type) - MEAL_ORDER.indexOf(b.meal_type);
  const mealsOf = (day: string) => meals.filter((meal) => meal.date === day).sort(byMeal);
  const familyOf = (day: string) => familyMeals.filter((meal) => meal.date === day).sort(byMeal);
  const entriesOf = (day: string) => [
    ...mealsOf(day).map((meal) => ({ kind: "own" as const, meal_type: meal.meal_type, meal })),
    ...familyOf(day).map((meal) => ({ kind: "family" as const, meal_type: meal.meal_type, meal })),
  ].sort(byMeal);
  const dayEntries = entriesOf(selected);
  // Calories personnelles : sa propre portion d'un repas du foyer seulement
  const myFamily = (meal: FamilyMeal) => (meal.mine ? meal.calories * (meal.mine.consumed || meal.mine.portions) : 0);
  const dayKcal = mealsOf(selected).reduce((sum, meal) => sum + meal.calories * (meal.consumed_portions || meal.planned_portions), 0)
    + familyOf(selected).reduce((sum, meal) => sum + myFamily(meal), 0);
  const canEat = selected <= today;
  const plannedDays = days.filter((day) => entriesOf(day).length > 0).length;
  const weekKcal = meals.reduce((sum, meal) => sum + meal.calories * meal.planned_portions, 0)
    + familyMeals.reduce((sum, meal) => sum + (meal.mine ? meal.calories * meal.mine.portions : 0), 0);
  const weekCount = meals.length + familyMeals.length;

  const savePortions = async (meal: Meal, portions: number, confirm = true) => {
    const previous = meal.consumed_portions;
    setOptimistic((current) => ({ ...current, [meal.id]: portions }));
    try {
      const res = await fetch(apiUrl("/api/meal-plans"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: meal.id, portions, today }),
      });
      if (!res.ok) throw new Error();
      const result = await res.json().catch(() => ({}));
      if (confirm) {
        setToast(portions > 0
          ? {
              message: `${portionsLabel(portions)} ${portions > 1 ? "enregistrées" : "enregistrée"}`,
              detail: (!meal.prep_id && pantryNotice(portions, result.pantry)) || undefined,
              actions: [
                { label: "Modifier", onClick: () => setActionsMeal({ ...meal, consumed_portions: portions }) },
                { label: "Annuler", onClick: () => savePortions({ ...meal, consumed_portions: portions }, 0, false) },
              ],
            }
          : { message: "Repas marqué comme non mangé", detail: (!meal.prep_id && pantryNotice(0, result.pantry)) || undefined, actions: [] });
      }
      reload();
    } catch {
      setOptimistic((current) => ({ ...current, [meal.id]: previous }));
      setToast({ message: "Le repas n’a pas pu être enregistré. Réessayez.", actions: [] });
    }
  };

  /** « J'ai cuisiné plus » : identifiant gardé tant que la demande n'a pas abouti (renvoi après coupure sans doublon) */
  // Référence, pas un état : « Réessayer » (fonction gardée par le message) relit l'identifiant en cours
  const cookRequest = useRef<PendingRequest | null>(null);
  const cookMore = async (meal: Meal, portions: number, storage: PrepStorage) => {
    setActionsMeal(null);
    cookRequest.current = requestFor(cookRequest.current, { meal_plan_id: meal.id, portions, storage });
    const requestId = cookRequest.current.id;
    try {
      const res = await fetch(apiUrl("/api/meal-preps"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ request_id: requestId, meal_plan_id: meal.id, portions, storage, today }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) {
        setToast({ message: body?.error ?? "Le plat n’a pas pu être enregistré. Réessayez.", actions: res.status >= 500 ? [{ label: "Réessayer", onClick: () => cookMore(meal, portions, storage) }] : [] });
        if (res.status < 500) cookRequest.current = null;
        return;
      }
      cookRequest.current = null;
      const kept = body.prep.remaining;
      setToast({
        message: `${portionsText(kept)} ${kept > 1 ? "gardées" : "gardée"} ${storage === "congelateur" ? "au congélateur" : "au frais"}`,
        detail: pantryNotice(portions, body.pantry) || undefined,
        actions: [{ label: "Annuler", onClick: () => cancelPrep(body.prep.id) }],
      });
      reload();
    } catch {
      setToast({ message: "Pas de connexion : réessayez, le plat ne sera pas compté deux fois.", actions: [{ label: "Réessayer", onClick: () => cookMore(meal, portions, storage) }] });
    }
  };

  /** « Annuler » juste après « J'ai cuisiné plus » : un échec est signalé (le plat serait resté) */
  const cancelPrep = async (prepId: number) => {
    const res = await fetch(apiUrl(`/api/meal-preps?id=${prepId}`), { method: "DELETE" }).catch(() => null);
    // Introuvable : déjà annulé (par exemple depuis un autre appareil)
    if (res && (res.ok || res.status === 404)) {
      setToast({ message: "Plat annulé : le garde-manger ne compte plus que les portions mangées.", actions: [] });
    } else {
      setToast({
        message: res ? "Le plat n’a pas pu être annulé." : "Pas de connexion : le plat n’a pas été annulé.",
        actions: [{ label: "Réessayer", onClick: () => cancelPrep(prepId) }],
      });
    }
    reload();
  };

  const removeMeal = async (meal: Meal) => {
    setActionsMeal(null);
    const res = await fetch(apiUrl(`/api/meal-plans?id=${meal.id}`), { method: "DELETE" }).catch(() => null);
    setToast({ message: res?.ok ? `« ${meal.recipe_name} » retiré du planning` : "Le repas n’a pas pu être retiré.", actions: [] });
    reload();
  };

  /* ---------- Repas du foyer ---------- */
  const familyMeal = data?.family.find((meal) => meal.id === familyOpen) ?? null;
  const json = (method: string, body: object) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  /** Requête d'un repas du foyer : message d'erreur du serveur, « Réessayer » si la réponse manque */
  const familyCall = async (path: string, init: RequestInit, retry: () => void, done: (body: Record<string, unknown>) => void, offline: string) => {
    setFamilyBusy(true);
    try {
      const res = await fetch(apiUrl(path), init);
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        setToast({ message: body?.error ?? "Le repas n’a pas pu être enregistré.", actions: res.status >= 500 ? [{ label: "Réessayer", onClick: retry }] : [] });
        return res.status;
      }
      done(body);
      return res.status;
    } catch {
      setToast({ message: offline, actions: [{ label: "Réessayer", onClick: retry }] });
      return 0;
    } finally {
      setFamilyBusy(false);
      reload();
    }
  };

  // « Repas servi » : identifiant gardé tant que la demande n'a pas abouti (pas de second service après une coupure)
  const serveRequest = useRef<PendingRequest | null>(null);
  const serveMeal = async (meal: FamilyMeal, cooked: number, storage: PrepStorage) => {
    serveRequest.current = requestFor(serveRequest.current, { id: meal.id, cooked, storage });
    const request = serveRequest.current;
    const status = await familyCall("/api/family-meals/serve", json("POST", { id: meal.id, request_id: request.id, cooked, storage, today }),
      () => serveMeal(meal, cooked, storage),
      (body) => {
        setFamilyOpen(null);
        const kept = Number(body.kept) || 0;
        setToast({
          message: `Repas servi · ${portionsText(totalPortions(meal))}${kept > 0 ? ` · ${portionsText(kept)} ${kept > 1 ? "gardées" : "gardée"} ${storage === "congelateur" ? "au congélateur" : "au frais"}` : ""}`,
          detail: pantryNotice(cooked, body.pantry as Parameters<typeof pantryNotice>[1]) || undefined,
          actions: [{ label: "Annuler", onClick: () => unserveMeal(meal) }],
        });
      },
      "Pas de connexion : réessayez, le repas ne sera pas servi deux fois.");
    if (status > 0 && status < 500 && serveRequest.current === request) serveRequest.current = null;
  };
  const unserveMeal = (meal: FamilyMeal) => familyCall(`/api/family-meals/serve?id=${meal.id}`, { method: "DELETE" }, () => unserveMeal(meal),
    (body) => {
      setFamilyOpen(null);
      setToast({ message: meal.source_prep_id ? "Service annulé. Les restes sont de nouveau réservés pour ce repas." : "Service annulé : les ingrédients sont revenus au garde-manger.", detail: pantryNotice(0, body.pantry as Parameters<typeof pantryNotice>[1]) || undefined, actions: [] });
    },
    "Pas de connexion : le service n’a pas été annulé.");
  const saveDiners = (meal: FamilyMeal, diners: Diners) => familyCall("/api/family-meals", json("PATCH", { id: meal.id, ...diners }), () => saveDiners(meal, diners),
    () => { setFamilyOpen(null); setToast({ message: `Convives enregistrés · ${portionsText(totalPortions(diners))}`, actions: [] }); },
    "Pas de connexion : les convives n’ont pas été enregistrés.");
  const saveMine = (meal: FamilyMeal, portions: number) => meal.mine && familyCall("/api/meal-plans", json("PATCH", { id: meal.mine.meal_plan_id, portions, today }), () => saveMine(meal, portions),
    () => { setFamilyOpen(null); setToast({ message: portions > 0 ? `${portionsLabel(portions)} dans votre journal` : "Repas marqué comme non mangé", actions: [] }); },
    "Pas de connexion : votre portion n’a pas été enregistrée.");
  const removeFamily = (meal: FamilyMeal) => {
    if (!window.confirm(`Retirer « ${meal.recipe_name} » du planning de tout le foyer ?`)) return;
    familyCall(`/api/family-meals?id=${meal.id}`, { method: "DELETE" }, () => removeFamily(meal),
      () => { setFamilyOpen(null); setToast({ message: `« ${meal.recipe_name} » retiré du planning du foyer`, actions: [] }); },
      "Pas de connexion : le repas n’a pas été retiré.");
  };

  const moveWeek = (delta: number) => {
    setWeekStart(iso(addWeeks(parseISO(weekStart), delta)));
    setPickedDay(null);
  };

  return (
    <div className="min-h-screen bg-warm-50 px-5 pb-8 pt-12 text-ink dark:bg-gray-950 dark:text-white">
      <header className="flex items-center justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-display text-[30px] font-bold leading-tight tracking-tight">Planning</h1>
          <span className="text-[13px] text-muted dark:text-gray-400">
            Semaine du {format(parseISO(weekStart), "d MMMM", { locale: fr })}
          </span>
        </div>
        <div className="flex gap-1">
          <Link href={`/liste-courses?semaine=${weekStart}`} aria-label="Courses de cette semaine"
            className="flex size-11 items-center justify-center rounded-full bg-white text-primary-700 dark:bg-gray-900 dark:text-primary-200">
            <ShoppingCart size={19} aria-hidden />
          </Link>
          <button type="button" onClick={() => moveWeek(-1)} aria-label="Semaine précédente" className="flex h-11 w-11 items-center justify-center rounded-full bg-white dark:bg-gray-900">
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => moveWeek(1)} aria-label="Semaine suivante" className="flex h-11 w-11 items-center justify-center rounded-full bg-white dark:bg-gray-900">
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      </header>

      {selected !== today && (
        <button type="button" className="mt-2 min-h-11 w-full rounded-full bg-primary-100 text-sm font-semibold text-primary-800 dark:bg-primary-900 dark:text-primary-100"
          onClick={() => {
            setWeekStart(iso(startOfWeek(parseISO(today), { weekStartsOn: 1 })));
            setPickedDay(null);
            setPendingMeal(null);
          }}>
          Revenir à aujourd’hui
        </button>
      )}

      {home && weekEnd >= today && <WeekPlanner key={weekStart + ":" + home.id} days={days} today={today} home={home} me={user?.id}
        saved={message => { reload(); setToast({ message, actions: [] }); }} />}

      <div role="tablist" aria-label="Jours de la semaine" className="mt-5 grid grid-cols-7 gap-1.5">
        {days.map((day) => {
          const on = day === selected;
          const planned = entriesOf(day).length > 0;
          return (
            <button
              key={day}
              type="button"
              role="tab"
              aria-selected={on}
              aria-label={`${capitalize(format(parseISO(day), "EEEE d MMMM", { locale: fr }))}${planned ? ", repas prévus" : ""}${day === today ? ", aujourd’hui" : ""}`}
              onClick={() => setPickedDay(day)}
              className={`flex h-[72px] flex-col items-center justify-center gap-0.5 rounded-[18px] transition active:scale-95 ${
                on ? "bg-primary-500 text-white" : "bg-white text-ink dark:bg-gray-900 dark:text-white"
              } ${day === today && !on ? "ring-[1.5px] ring-inset ring-primary-500" : ""}`}
            >
              <span className="text-[11px] font-medium opacity-80">{capitalize(format(parseISO(day), "EEE", { locale: fr })).replace(".", "")}</span>
              <span className="font-numeric text-[17px] font-semibold">{format(parseISO(day), "d")}</span>
              <span aria-hidden="true" className={`h-[5px] w-[5px] rounded-full ${planned ? (on ? "bg-white" : "bg-primary-500") : "bg-transparent"}`} />
            </button>
          );
        })}
      </div>

      <section aria-labelledby="jour" className="mt-6 flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-3">
          <h2 id="jour" className="font-display text-xl font-semibold">
            {selected === today ? "Aujourd’hui" : capitalize(format(parseISO(selected), "EEEE d MMMM", { locale: fr }))}
          </h2>
          {!loading && dayEntries.length > 0 && <span className="font-numeric text-[13px] text-muted dark:text-gray-400">{kcal(dayKcal)} kcal</span>}
        </div>

        {(failed || (toBuy?.week === weekStart && toBuy.count === null)) && (
          <div role="alert" className="rounded-xl bg-amber-100 p-3 text-sm text-amber-950">
            {failed && <p>Planning indisponible.{!loading && " Derniers repas connus affichés."}</p>}
            {toBuy?.week === weekStart && toBuy.count === null && <p>Nombre d’articles indisponible.</p>}
            <button type="button" className="mt-1 font-semibold underline" onClick={reload}>Réessayer</button>
          </div>
        )}
        {loading && failed ? null : loading ? (
          [0, 1].map((i) => <div key={i} aria-hidden="true" className="h-[80px] animate-shimmer rounded-[20px] bg-white dark:bg-gray-900" />)
        ) : (
          <ul className="flex flex-col gap-2.5" aria-busy={loading}>
            {dayEntries.map((entry) => {
              if (entry.kind === "family") {
                const meal = entry.meal;
                const served = meal.prep_id !== null;
                const total = totalPortions(meal);
                return (
                  <li key={`f${meal.id}`} className="flex items-center gap-3.5 rounded-[20px] bg-white p-3.5 dark:bg-gray-900">
                    <button type="button" onClick={() => setFamilyOpen(meal.id)} className="flex min-w-0 flex-1 items-center text-left">
                      <span className="flex min-w-0 flex-col gap-0.5 pl-0.5">
                        <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary-700 dark:text-primary-300">
                          {MEAL_LABELS[meal.meal_type] ?? meal.meal_type} · <Users size={13} aria-hidden="true" /> Foyer{meal.source_prep_id ? " · Restes" : ""}
                        </span>
                        <span className="line-clamp-2 text-[15px] font-semibold leading-snug">{meal.recipe_name}</span>
                        <span className="line-clamp-2 text-xs text-muted dark:text-gray-400">
                          {portionsLabel(total)} · {dinersText(meal) || "aucun convive"}{meal.mine ? "" : " · sans vous"}
                        </span>
                      </span>
                    </button>
                    {served ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-primary-500 dark:text-primary-300">
                        <Check size={16} strokeWidth={2.5} aria-hidden="true" /> Servi
                      </span>
                    ) : canEat ? (
                      <button type="button" disabled={familyBusy || total <= 0} onClick={() => serveMeal(meal, total, "frais")} className="h-10 shrink-0 rounded-full bg-primary-500 px-3.5 text-[13px] font-semibold text-white active:scale-[0.97] disabled:opacity-60">
                        Repas servi
                      </button>
                    ) : null}
                    <button type="button" onClick={() => setFamilyOpen(meal.id)} aria-label={`Options de ${meal.recipe_name}`} className="-mr-1 flex h-10 w-8 shrink-0 items-center justify-center rounded-full text-muted dark:text-gray-400">
                      <MoreHorizontal size={20} aria-hidden="true" />
                    </button>
                  </li>
                );
              }
              const meal = entry.meal;
              const eaten = meal.consumed_portions > 0;
              const pending = canEat && !eaten;
              return (
                <li
                  key={meal.id}
                  className={`flex items-center gap-3.5 rounded-[20px] bg-white p-3.5 dark:bg-gray-900 ${
                    pending && meal.meal_type === "diner" && selected === today ? "ring-2 ring-inset ring-primary-500" : ""
                  }`}
                >
                  <button type="button" onClick={() => setRecipe({ id: meal.recipe_id, portions: meal.consumed_portions || meal.planned_portions })} className="flex min-w-0 flex-1 items-center text-left">
                    <span className="flex min-w-0 flex-col gap-0.5 pl-0.5">
                      <span className="text-xs font-semibold text-primary-700 dark:text-primary-300">{MEAL_LABELS[meal.meal_type] ?? meal.meal_type}</span>
                      <span className="line-clamp-2 text-[15px] font-semibold leading-snug">{meal.recipe_name}</span>
                      <span className="whitespace-nowrap text-xs text-muted dark:text-gray-400">
                        {portionsLabel(meal.consumed_portions || meal.planned_portions)} · {kcal(meal.calories * (meal.consumed_portions || meal.planned_portions))} kcal{meal.prep_id ? " · déjà cuisiné" : ""}
                      </span>
                    </span>
                  </button>
                  {eaten ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-primary-500 dark:text-primary-300">
                      <Check size={16} strokeWidth={2.5} aria-hidden="true" /> Mangé
                    </span>
                  ) : canEat ? (
                    <button type="button" onClick={() => savePortions(meal, meal.planned_portions)} className="h-10 shrink-0 rounded-full bg-primary-500 px-3.5 text-[13px] font-semibold text-white active:scale-[0.97]">
                      J’ai mangé
                    </button>
                  ) : null}
                  <button type="button" onClick={() => setActionsMeal(meal)} aria-label={`Options de ${meal.recipe_name}`} className="-mr-1 flex h-10 w-8 shrink-0 items-center justify-center rounded-full text-muted dark:text-gray-400">
                    <MoreHorizontal size={20} aria-hidden="true" />
                  </button>
                </li>
              );
            })}
            {dayEntries.length === 0 && (
              <li className="rounded-[20px] bg-white px-4 py-5 text-center text-sm text-muted dark:bg-gray-900 dark:text-gray-400">Rien de prévu ce jour-là.</li>
            )}
          </ul>
        )}

        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={() => setSearchOpen(true)}
            className="flex h-[52px] flex-1 items-center justify-center gap-2 rounded-[20px] border-[1.5px] border-dashed border-warm-500 text-sm font-semibold text-ink dark:border-gray-600 dark:text-white"
          >
            <Plus size={18} aria-hidden="true" /> Ajouter un repas
          </button>
          {canEat && (
            <Link href={`/journal-alimentaire?date=${selected}`} className="flex h-[52px] items-center justify-center gap-2 rounded-[20px] bg-white px-4 text-sm font-semibold dark:bg-gray-900">
              <NotebookPen size={18} className="text-primary-500 dark:text-primary-300" aria-hidden="true" /> Journal
            </Link>
          )}
        </div>
      </section>

      {preps && preps.length > 0 && (
        <section aria-labelledby="deja-cuisine" className="mt-6 flex flex-col gap-3">
          <h2 id="deja-cuisine" className="font-display text-xl font-semibold">Déjà cuisiné</h2>
          <ul className="flex flex-col gap-2.5">
            {preps.map((prep) => (
              <li key={prep.id}>
                <button type="button" onClick={() => setPrepOpen(prep.id)} className="flex w-full items-center gap-3.5 rounded-[20px] bg-white p-3.5 text-left dark:bg-gray-900">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-100">
                    <ChefHat size={20} aria-hidden="true" />
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="line-clamp-2 text-[15px] font-semibold leading-snug">{prep.recipe_name}</span>
                    <span className="text-xs text-muted dark:text-gray-400">{prepSummary(prep)}</span>
                    <UseByBadge prep={prep} today={today} />
                  </span>
                  <ChevronRight size={18} className="shrink-0 text-muted dark:text-gray-400" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Bilan de la semaine" className="mt-6 flex flex-col gap-3.5 rounded-card bg-ink p-[18px] text-white dark:bg-[#0B100D] dark:ring-1 dark:ring-white/10">
        <div className="flex items-baseline justify-between gap-3">
          <span className="text-[15px] font-semibold">Semaine du {format(parseISO(weekStart), "d MMM", { locale: fr })}</span>
          <span className="text-[13px] text-warm-400">
            {loading ? (failed ? "Indisponible" : "…") : `${weekCount} repas prévu${weekCount > 1 ? "s" : ""}`}
          </span>
        </div>
        {!loading && plannedDays > 0 && (
          <span className="font-numeric text-[13px] text-warm-400">≈ {kcal(weekKcal / plannedDays)} kcal prévues par jour planifié</span>
        )}
        <Link href={`/liste-courses?semaine=${weekStart}`} className="flex h-12 items-center justify-center gap-2 rounded-full bg-white text-[15px] font-semibold text-ink">
          <ShoppingCart size={18} aria-hidden="true" />
          À acheter{toBuy?.week === weekStart && toBuy.count !== null ? ` · ${toBuy.count} article${toBuy.count > 1 ? "s" : ""}` : ""}
        </Link>
        <Link href="/pense-bete" className="flex h-11 items-center justify-center gap-2 text-sm font-semibold text-warm-300">
          <ClipboardList size={16} aria-hidden="true" /> Pense-bête
        </Link>
      </section>

      <MealActionsSheet
        onReplace={meal => { setActionsMeal(null); setReplacement(meal); setSearchOpen(true); }}
        meal={actionsMeal}
        canEat={actionsMeal ? actionsMeal.date <= today : false}
        onClose={() => setActionsMeal(null)}
        onOpenRecipe={(meal) => { setActionsMeal(null); setRecipe({ id: meal.recipe_id, portions: meal.consumed_portions || meal.planned_portions }); }}
        onSavePortions={(meal, portions) => { setActionsMeal(null); savePortions(meal as Meal, portions); }}
        onRemove={(meal) => removeMeal(meal as Meal)}
        onCookMore={(meal, portions, storage) => cookMore(meal as Meal, portions, storage)}
      />
      <PrepSheet
        prep={preps?.find((prep) => prep.id === prepOpen) ?? null}
        today={today}
        initialDay={selected}
        onClose={() => setPrepOpen(null)}
        onDone={(message) => { setPrepOpen(null); setToast({ message, actions: [] }); reload(); }}
      />
      <FamilyMealSheet
        onReplace={meal => { setFamilyOpen(null); setReplacement(meal); setSearchOpen(true); }}
        meal={familyMeal}
        home={home}
        me={user?.id}
        canEat={familyMeal ? familyMeal.date <= today : false}
        busy={familyBusy}
        onClose={() => setFamilyOpen(null)}
        onOpenRecipe={(meal) => { setFamilyOpen(null); setRecipe({ id: meal.recipe_id, portions: totalPortions(meal) }); }}
        onSaveDiners={saveDiners}
        onServe={serveMeal}
        onUnserve={unserveMeal}
        onSaveMine={saveMine}
        onRemove={removeFamily}
      />
      <RecipeSheet recipeId={recipe?.id ?? null} portions={recipe?.portions} onClose={() => setRecipe(null)} />
      <RecipeSearchSheet
        open={searchOpen}
        replacement={replacement}
        today={today}
        days={days}
        initialDay={selected}
        onClose={() => { setSearchOpen(false); setReplacement(undefined); }}
        onPlanned={(message, date) => {
          setWeekStart(iso(startOfWeek(parseISO(date), { weekStartsOn: 1 })));
          setPickedDay(date);
          setToast({ message, actions: [] });
          reload();
        }}
      />
      <Toast message={toast?.message ?? null} detail={toast?.detail} actions={toast?.actions} onDismiss={dismissToast} />
    </div>
  );
}
