"use client";

import { useKitchenRevision } from "@/lib/use-kitchen-sync";

import { useEffect, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { CalendarPlus, PackagePlus, Wallet, ScanBarcode, Check, ChefHat, ChevronRight, Leaf, Search, ReceiptText, Sparkles, TrendingUp, UtensilsCrossed } from "lucide-react";
import { format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { apiUrl } from "@/lib/api";
import { useToday } from "@/lib/use-today";
import { compareExpiry, expiryInfo } from "@/lib/expiry";
import { capitalize, unitLabel } from "@/lib/units";
import { CalorieRing } from "@/components/home/CalorieRing";
import { TonightCard, type DinnerPlan } from "@/components/home/TonightCard";
import { PrepQuickList } from "@/components/home/PrepQuickList";
import { RecipeSheet } from "@/components/RecipeSheet";

function SheetLoading() {
  return <p role="status" className="fixed inset-x-0 top-16 z-50 mx-auto w-fit rounded-full bg-gray-900 px-4 py-3 text-white shadow-lg">Ouverture…</p>;
}

const RecipeSearchSheet = dynamic(() => import("@/components/home/RecipeSearchSheet").then(m => m.RecipeSearchSheet), { loading: SheetLoading });
const EatNowSheet = dynamic(() => import("@/components/home/EatNowSheet").then(m => m.EatNowSheet), { loading: SheetLoading });
const AddPantrySheet = dynamic(() => import("@/components/pantry/AddPantrySheet").then(m => m.AddPantrySheet), { loading: SheetLoading });

const quick = "flex min-h-16 min-w-0 flex-col items-center justify-center gap-1 rounded-2xl bg-white text-xs font-semibold text-primary-800 active:scale-95 dark:bg-gray-900 dark:text-primary-200";

interface User {
  first_name: string;
  last_name: string;
  daily_calorie_goal: number;
  daily_protein_goal: number;
  daily_carbs_goal: number;
  daily_fat_goal: number;
}

interface MealPlan extends DinnerPlan {
  meal_type: string;
  prep_id?: number | null;
}

interface PantryItem {
  ingredient_id: number;
  storage: string;
  id: number;
  name: string;
  quantity: number;
  unit: string;
  expires_at: string | null;
  lots?: { quantity: number; expires_at: string | null }[];
}

interface HomeData {
  day: string;
  user: User | null;
  /** null : planning non chargé — jamais pris pour « rien de prévu » (on proposerait un 2e dîner) */
  meals: MealPlan[] | null;
  /** null : totaux non chargés (erreur serveur ou réseau) */
  totals: { calories: number; protein: number; carbs: number; fat: number } | null;
  /** null : garde-manger non chargé */
  pantry: PantryItem[] | null;
}

/**
 * Quantité qui arrive à la date affichée : celle des lots à la date la plus proche
 * (100 g au 4 sur 500 g, le reste au 12), ou toute la quantité sans détail par lot.
 */
const dueQuantity = (item: { quantity: number; expires_at: string | null; lots?: { quantity: number; expires_at: string | null }[] }) =>
  item.lots?.length
    ? item.lots.filter((lot) => lot.expires_at === item.expires_at).reduce((sum, lot) => sum + Number(lot.quantity), 0)
    : Number(item.quantity);

const MEAL_LABELS: Record<string, string> = {
  "petit-dejeuner": "Petit-déjeuner",
  dejeuner: "Déjeuner",
  diner: "Dîner",
  collation: "Collation",
};
const MEAL_ORDER = ["petit-dejeuner", "dejeuner", "collation", "diner"];

const json = (res: Response) => (res.ok ? res.json().catch(() => null) : null);
/** Liste attendue : une réponse en erreur ou mal formée est un échec (null), pas une liste vide. */
const listOrNull = async (res: Response) => {
  const data = res.ok ? await res.json().catch(() => null) : null;
  return Array.isArray(data) ? data : null;
};

export default function DashboardPage() {
  const today = useToday();
  const [data, setData] = useState<HomeData | null>(null);
  // Incrémenté pour recharger après une modification (repas prévu, mangé…)
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision((n) => n + 1);
  const [retrying, setRetrying] = useState(false);
  const [adding, setAdding] = useState(false);
  const [searchOpen, setSearchOpen] = useState<boolean | {id:number;portions:number}>(false);
  const [eatNowOpen, setEatNowOpen] = useState(false);
  const [recipe, setRecipe] = useState<{ id: number; portions: number } | null>(null);
  const [notice, setNotice] = useState("");
  // L'heure ne sert qu'à la salutation : lue après l'affichage, pas pendant le rendu serveur
  const [evening, setEvening] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setEvening(new Date().getHours() >= 18), 0);
    return () => clearTimeout(timer);
  }, [today]);

  const live = useKitchenRevision("meals recipes stock");
  useEffect(() => {
    let active = true;
    // Chaque bloc échoue seul (null) : une coupure sur l'un ne laisse pas tout l'accueil en chargement
    Promise.all([
      fetch(apiUrl("/api/users")).then(json).catch(() => null),
      fetch(apiUrl(`/api/meal-plans?startDate=${today}&endDate=${today}`)).then(listOrNull).catch(() => null),
      fetch(apiUrl(`/api/daily-logs?date=${today}`)).then(listOrNull).catch(() => null),
      fetch(apiUrl("/api/pantry")).then(listOrNull).catch(() => null),
    ])
      .then(([user, meals, logs, pantry]) => {
        if (!active) return;
        const totals = logs?.[0];
        setData({
          day: today,
          user,
          meals,
          totals: logs ? {
            calories: Number(totals?.calories ?? 0),
            protein: Number(totals?.protein ?? 0),
            carbs: Number(totals?.carbs ?? 0),
            fat: Number(totals?.fat ?? 0),
          } : null,
          pantry,
        });
      })
      .catch(() => undefined)
      .finally(() => { if (active) setRetrying(false); });
    return () => { active = false; };
  }, [today, revision, live]);

  // Données d'un autre jour (passage de minuit) : on les traite comme en cours de chargement
  const current = data?.day === today ? data : null;
  const loading = !current;
  const user = current?.user ?? null;
  const plansFailed = !!current && current.meals === null;
  const pantryFailed = !!current && current.pantry === null;
  const retry = () => { setRetrying(true); reload(); };
  const dinner = current?.meals?.find((meal) => meal.meal_type === "diner") ?? null;
  const otherMeals = (current?.meals ?? [])
    .filter((meal) => meal.id !== dinner?.id)
    .sort((a, b) => MEAL_ORDER.indexOf(a.meal_type) - MEAL_ORDER.indexOf(b.meal_type));
  const soon = (current?.pantry ?? [])
    .flatMap(item=>{
      const dates = item.lots?.length ? [...new Set(item.lots.map(l=>l.expires_at))] : [item.expires_at];
      return dates.map(expires_at=>({item:{...item,expires_at},info:expiryInfo(expires_at,today)}));
    })
    .filter(({ item, info }) => Number(item.quantity) > 0 && (info.status === "soon" || info.status === "expired"))
    .sort((a, b) => compareExpiry(a.item.expires_at, b.item.expires_at));

  const dateLabel = capitalize(format(parseISO(today), "EEEE d MMMM", { locale: fr }));
  const initials = `${user?.first_name?.[0] ?? ""}${user?.last_name?.[0] ?? ""}`.toUpperCase();

  return (
    <div className="min-h-screen bg-warm-50 px-5 pb-8 pt-12 text-ink dark:bg-gray-950 dark:text-white">
      <header className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[13px] text-muted dark:text-gray-400">{dateLabel}</span>
          <h1 className="truncate font-display text-[30px] font-bold leading-tight tracking-tight">
            {evening ? "Bonsoir" : "Bonjour"} {user?.first_name ?? ""}
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={() => setSearchOpen(true)} aria-label="Rechercher une recette" className="flex h-11 w-11 items-center justify-center rounded-full bg-white dark:bg-gray-900">
            <Search size={20} aria-hidden="true" />
          </button>
          <Link href="/profile" aria-label="Mon profil" className="flex h-11 w-11 items-center justify-center rounded-full bg-primary-500 text-sm font-semibold text-white">
            {initials || "?"}
          </Link>
        </div>
      </header>

      {notice && (
        <p role="status" className="mt-4 rounded-2xl bg-primary-100 px-4 py-3 text-sm font-medium text-primary-700 dark:bg-primary-900/40 dark:text-primary-100">{notice}</p>
      )}

      <div className="mt-5 flex flex-col gap-6">
        <nav aria-label="Actions rapides" className="grid grid-cols-4 gap-1.5">
          <button type="button" className={quick} onClick={() => setSearchOpen(true)}>
            <CalendarPlus size={20} aria-hidden />Planifier
          </button>
          <button type="button" className={quick} onClick={() => { setNotice(""); setAdding(true); }}>
            <PackagePlus size={20} aria-hidden />+ Stock
          </button>
          <Link className={quick} href="/tickets" prefetch={false}><ReceiptText size={20} aria-hidden />Ticket</Link>
          <Link className={quick} href="/scanner" prefetch={false}><ScanBarcode size={20} aria-hidden />Scanner</Link>
        </nav>

        <section aria-labelledby="ce-soir" className="flex flex-col gap-3">
          <h2 id="ce-soir" className="font-display text-xl font-semibold">Ce soir</h2>
          {plansFailed ? (
            <Unavailable text="Planning indisponible : impossible de savoir si un dîner est prévu." onRetry={retry} retrying={retrying} />
          ) : (
            <TonightCard
              dinner={dinner}
              today={today}
              loading={loading}
              onChanged={reload}
              onPlan={setSearchOpen}
              onOpenRecipe={(id, portions) => setRecipe({ id, portions })}
            />
          )}
        </section>

        <button type="button" onClick={() => { setNotice(""); setEatNowOpen(true); }}
          className="flex min-h-[60px] items-center gap-3 rounded-[20px] bg-primary-500 px-4 py-3 text-left text-white transition active:scale-[0.98]">
          <UtensilsCrossed size={22} className="shrink-0" aria-hidden="true" />
          <span className="flex flex-1 flex-col">
            <span className="text-[15px] font-semibold">Que puis-je manger maintenant ?</span>
            <span className="text-[13px] opacity-90">Selon votre journée et votre garde-manger</span>
          </span>
          <ChevronRight size={18} aria-hidden="true" />
        </button>

        <CalorieRing
          loading={loading}
          consumed={current?.totals ?? null}
          onRetry={retry}
          retrying={retrying}
          goals={{
            calories: user?.daily_calorie_goal || 2000,
            protein: user?.daily_protein_goal || 50,
            carbs: user?.daily_carbs_goal || 250,
            fat: user?.daily_fat_goal || 70,
          }}
        />

        <PrepQuickList today={today} revision={revision + live} onEaten={(message) => { setNotice(message); reload(); }} />

        {otherMeals.length > 0 && (
          <section aria-labelledby="aujourdhui" className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <h2 id="aujourdhui" className="font-display text-xl font-semibold">Aujourd’hui</h2>
              <Link href="/calendrier" className="text-[13px] font-semibold text-primary-500 dark:text-primary-300">Planning</Link>
            </div>
            <ul className="divide-y divide-warm-100 overflow-hidden rounded-[20px] bg-white dark:divide-gray-800 dark:bg-gray-900">
              {otherMeals.map((meal) => (
                <MealRow key={meal.id} meal={meal} onChanged={reload} onOpen={() => setRecipe({ id: meal.recipe_id, portions: meal.planned_portions })} />
              ))}
            </ul>
          </section>
        )}

        {pantryFailed && (
          <section aria-labelledby="bientot" className="flex flex-col gap-3">
            <h2 id="bientot" className="font-display text-xl font-semibold">À consommer bientôt</h2>
            <Unavailable text="Garde-manger indisponible pour le moment." onRetry={retry} retrying={retrying} />
          </section>
        )}

        {soon.length > 0 && (
          <section aria-labelledby="bientot" className="flex flex-col gap-3">
            <div className="flex items-baseline justify-between">
              <h2 id="bientot" className="font-display text-xl font-semibold">À consommer bientôt</h2>
              <Link href="/garde-manger" className="text-[13px] font-semibold text-primary-500 dark:text-primary-300">Tout voir</Link>
            </div>
            <ul className="-mx-5 flex gap-2.5 overflow-x-auto px-5 pb-1 scrollbar-hide">
              {soon.map(({ item, info }) => (
                <li key={item.id+"-"+item.expires_at} className="flex min-w-[136px] shrink-0 flex-col gap-1.5 rounded-[18px] bg-white px-3.5 py-3 dark:bg-gray-900">
                  <span className="text-[15px] font-semibold">{item.name}</span>
                  <span className="font-numeric text-xs text-muted dark:text-gray-400">{dueQuantity(item).toLocaleString("fr-FR")} {unitLabel(item.unit, dueQuantity(item))}</span>
                  <span className="self-start rounded-full bg-accent-100 px-2.5 py-0.5 text-xs font-semibold text-accent-700">
                    {info.status === "expired" ? "Date dépassée" : capitalize(info.label.replace("Expire ", ""))}
                  </span>
                  {info.status==="soon" && item.storage==="frais" ?
                    <Link className="py-2 text-sm font-semibold underline" href={"/suggestions-recettes?antiGaspi=1&aliment="+item.ingredient_id}>Idées de repas</Link> :
                    <Link className="py-2 text-sm font-semibold underline" href="/garde-manger">{item.storage==="congelateur" ? "Congélateur" : "Vérifier le lot"}</Link>}
                </li>
              ))}
            </ul>
          </section>
        )}

        <nav aria-label="Raccourcis" className="grid grid-cols-2 gap-2.5">
          {[
            { href: "/budget", label: "Budget du foyer", icon: Wallet },
            { href: "/suggestions-recettes", label: "Idées de dîner", icon: Sparkles },
            { href: "/mes-recettes", label: "Mes recettes", icon: ChefHat },
            { href: "/progression", label: "Ma progression", icon: TrendingUp },
            { href: "/gaspillage", label: "Gaspillage", icon: Leaf },
          ].map(({ href, label, icon: Icon }, index, all) => (
            <Link key={href} href={href} prefetch={false} className={`flex min-h-[52px] items-center gap-3 rounded-[18px] bg-white px-4 text-sm font-semibold transition active:scale-[0.98] dark:bg-gray-900 ${index === all.length - 1 && all.length % 2 ? "col-span-2" : ""}`}>
              <Icon size={18} className="text-primary-500 dark:text-primary-300" aria-hidden="true" />
              {label}
            </Link>
          ))}
        </nav>
      </div>

      {adding && <AddPantrySheet open today={today} onClose={() => setAdding(false)}
        onAdded={(message) => { setNotice(message); reload(); }} />}
      {searchOpen && <RecipeSearchSheet
        key={typeof searchOpen==="object" ? searchOpen.id : "search"}
        open={!!searchOpen}
        initialRecipe={typeof searchOpen==="object" ? searchOpen : undefined}
        today={today}
        onClose={() => setSearchOpen(false)}
        onPlanned={(message) => { setNotice(message); reload(); }}
      />}
      {eatNowOpen && <EatNowSheet
        open={eatNowOpen}
        today={today}
        onClose={() => setEatNowOpen(false)}
        onAdded={(message) => { setNotice(message); reload(); }}
        onOpenRecipe={(id, portions) => setRecipe({ id, portions })}
      />}
      <RecipeSheet recipeId={recipe?.id ?? null} portions={recipe?.portions} onClose={() => setRecipe(null)} />
    </div>
  );
}

/** Bloc non chargé (erreur serveur ou réseau) : dit ce qui manque, avec Réessayer. */
function Unavailable({ text, onRetry, retrying }: { text: string; onRetry: () => void; retrying: boolean }) {
  return (
    <div role="alert" className="flex items-center gap-3 rounded-[20px] bg-white px-4 py-3.5 text-sm dark:bg-gray-900">
      <p className="flex-1 text-muted dark:text-gray-400">{text}</p>
      <button type="button" onClick={onRetry} disabled={retrying} className="h-10 rounded-full bg-primary-100 px-4 font-semibold text-primary-700 disabled:opacity-50 dark:bg-primary-900/40 dark:text-primary-100">
        {retrying ? "…" : "Réessayer"}
      </button>
    </div>
  );
}

/** Repas du jour autre que le dîner : « J'ai mangé » en un appui, affiché aussitôt. */
function MealRow({ meal, onChanged, onOpen }: { meal: MealPlan; onChanged: () => void; onOpen: () => void }) {
  const [optimistic, setOptimistic] = useState<number | null>(null);
  const [error, setError] = useState(false);
  const consumed = optimistic ?? meal.consumed_portions;

  const eat = async () => {
    setOptimistic(meal.planned_portions);
    setError(false);
    try {
      const res = await fetch(apiUrl("/api/meal-plans"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: meal.id, portions: meal.planned_portions }),
      });
      if (!res.ok) throw new Error();
      onChanged();
    } catch {
      setOptimistic(null);
      setError(true);
    }
  };

  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 flex-col gap-0.5 text-left">
        <span className="text-xs font-semibold text-primary-700 dark:text-primary-300">{MEAL_LABELS[meal.meal_type] ?? meal.meal_type}</span>
        <span className="truncate text-[15px] font-semibold">{meal.recipe_name}</span>
        <span className="text-xs text-muted dark:text-gray-400">
          {(consumed || meal.planned_portions).toLocaleString("fr-FR")} portion{(consumed || meal.planned_portions) > 1 ? "s" : ""} · {Math.round(meal.calories * (consumed || meal.planned_portions))} kcal{meal.prep_id ? " · déjà cuisiné" : ""}
        </span>
        {error && <span role="alert" className="text-xs text-accent-700">Non enregistré, réessayez.</span>}
      </button>
      {consumed > 0 ? (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-primary-500 dark:text-primary-300">
          <Check size={16} strokeWidth={2.5} aria-hidden="true" /> Mangé
        </span>
      ) : (
        <button type="button" onClick={eat} className="h-10 shrink-0 rounded-full bg-primary-500 px-3.5 text-[13px] font-semibold text-white active:scale-[0.97]">
          J’ai mangé
        </button>
      )}
    </li>
  );
}
