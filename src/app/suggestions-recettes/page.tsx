"use client";

import { useKitchenRevision } from "@/lib/use-kitchen-sync";

import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, RefreshCw, AlertTriangle, ChefHat, Clock, Users, Flame, SlidersHorizontal, Check } from "lucide-react";
import { format } from "date-fns";
import { GOAL_LABELS, type NutritionGoal } from "@/lib/nutrition";
import { DinnerExclusions } from "@/components/DinnerExclusions";
import { RecipeSearchSheet } from "@/components/home/RecipeSearchSheet";
import { useToday } from "@/lib/use-today";
import { apiUrl } from "@/lib/api";
import { readAdaptDay, writeAdaptDay } from "@/lib/adapt-day";
import { adaptParams, dinnerTargetText, type DinnerTargetInfo } from "@/lib/dinner-target";

interface SuggestedRecipe {
  id: number;
  name: string;
  description: string;
  calories: number;
  protein: number;
  carbs: number;
  fat: number;
  prep_time: number | null;
  cook_time: number | null;
  instructions: string | null;
  dinner_ingredients: { id: number; name: string; quantity: number; unit: string }[];
  servings: number;
  missing_count: number;
  total_ingredients: number;
  suggested_portions: number;
  missing_ingredient_names: string[];
  expiring_ingredient_names?: string[];
  unverified_ingredient_names?: string[];
}

export default function SuggestionsPage() {
  return (
    <Suspense fallback={<div className="flex items-center justify-center min-h-screen"><div className="animate-pulse text-gray-400 dark:text-gray-400">Chargement...</div></div>}>
      <SuggestionsContent />
    </Suspense>
  );
}

function SuggestionsContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const maxMissing = parseInt(searchParams.get("maxMissing") || "-1");
  // « Une recette avec… » depuis la fiche d'un aliment du garde-manger
  const rescue = searchParams.get("antiGaspi")==="1";
  const aliment = searchParams.get("aliment");
  const [ingredient, setIngredient] = useState<{ id: number; name: string } | null>(null);

  const [recipes, setRecipes] = useState<SuggestedRecipe[]>([]);
  const [loading, setLoading] = useState(true);
  const live = useKitchenRevision("stock meals recipes");
  // Une modification du stock peut changer le classement de toutes les pages.
  const [page, setPage] = useState({ offset: 0, live });
  const offset = page.live === live ? page.offset : 0;
  const setOffset = (value: number) => setPage({ offset: value, live });
  const [hasMore, setHasMore] = useState(false);
  const [total, setTotal] = useState(0);
  const [target, setTarget] = useState<(DinnerTargetInfo & { goal: NutritionGoal }) | null>(null);
  // « Adapter à ma journée » : choix retenu pour la journée (aussi utilisé par la carte « Ce soir »)
  const [adapt, setAdapt] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setAdapt(readAdaptDay(format(new Date(), "yyyy-MM-dd"))), 0);
    return () => clearTimeout(timer);
  }, []);
  const toggleAdapt = () => {
    const next = !adapt;
    writeAdaptDay(format(new Date(), "yyyy-MM-dd"), next);
    setAdapt(next);
    setOffset(0);
  };
  const [minutes, setMinutes] = useState("");
  const [filter, setFilter] = useState(maxMissing);

  const [error, setError] = useState("");
  const today = useToday();
  const [choice,setChoice]=useState<SuggestedRecipe>();
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function loadRecipes() {
      setLoading(true);
      if (offset === 0) setRecipes([]);
      setError("");
      try {
        const params = new URLSearchParams({ personalize: "dinner", maxMissing: filter < 0 ? "all" : String(filter), offset: String(offset), today: format(new Date(), "yyyy-MM-dd") });
        if (minutes) params.set("maxMinutes", minutes);
        if (rescue) params.set("antiGaspi","1");
        if (aliment) params.set("ingredient", aliment);
        Object.entries(adaptParams(adapt, new Date())).forEach(([key, value]) => params.set(key, value));
        const response = await fetch(apiUrl(`/api/suggestions?${params}`), { signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (controller.signal.aborted) return;
        setRecipes(previous => offset ? [...previous, ...data.recipes] : data.recipes);
        setTarget(data.dinner_target);
        setIngredient(data.ingredient ?? null);
        setHasMore(data.hasMore);
        setTotal(data.total);
      } catch {
        if (!controller.signal.aborted) setError("Impossible de charger les recettes.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    loadRecipes();
    return () => controller.abort();
  }, [filter, minutes, offset, retry, aliment, rescue, adapt, live]);

  return (
    <div className="min-h-screen bg-warm-50 pb-8 dark:bg-gray-950">
      {/* Header */}
      <div className="bg-white dark:bg-gray-900 px-4 pt-12 pb-4 shadow-sm">
        <div className="flex items-center gap-3 mb-3">
          <button onClick={() => router.back()} aria-label="Retour" className="touch-target grid place-items-center text-gray-600 dark:text-gray-300">
            <ArrowLeft size={22} />
          </button>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-gray-900 dark:text-white">Suggestions</h1>
            <p className="text-sm text-gray-500 dark:text-gray-300">{total} recette{total !== 1 ? "s" : ""} disponible{total !== 1 ? "s" : ""}</p>
          </div>
        </div>

        {aliment && (
          <div className="mb-3 flex items-center gap-2">
            <span className="rounded-full bg-primary-100 dark:bg-primary-900/50 px-3 py-1.5 text-sm font-semibold text-primary-700 dark:text-primary-200">
              Avec {ingredient ? ingredient.name.toLowerCase() : "cet aliment"}
            </span>
            <button type="button" onClick={() => { setOffset(0); router.replace("/suggestions-recettes"); }} className="h-9 rounded-full px-3 text-sm font-semibold text-gray-600 dark:text-gray-300">
              Toutes les recettes
            </button>
          </div>
        )}
        {target && (
          <div className="mb-3 flex flex-col gap-2">
            {target.can_adapt && (
              <button type="button" aria-pressed={adapt} onClick={toggleAdapt}
                className={`inline-flex h-10 items-center gap-2 self-start rounded-full px-4 text-sm font-semibold transition ${adapt ? "bg-primary-100 dark:bg-primary-900/50 text-primary-700 dark:text-primary-200 ring-[1.5px] ring-inset ring-primary-500" : "bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200 ring-[1.5px] ring-inset ring-gray-300"}`}>
                {adapt ? <Check size={16} strokeWidth={3} aria-hidden="true" /> : <SlidersHorizontal size={16} aria-hidden="true" />}
                Adapter à ma journée
              </button>
            )}
            <p className="text-sm text-gray-600 dark:text-gray-300" aria-live="polite">{GOAL_LABELS[target.goal]} · {dinnerTargetText(target)}</p>
          </div>
        )}
        <label className="mt-4 block text-xs font-medium text-gray-600 dark:text-gray-300">Temps total disponible
          <select value={minutes} onChange={event => { setMinutes(event.target.value); setOffset(0); }}
            className="ml-2 rounded-lg border px-3 py-2 text-sm">
            <option value="">Sans limite</option>
            {[15, 20, 30, 45, 60].map(value => <option key={value} value={value}>{value} min maximum</option>)}
          </select>
        </label>
        <DinnerExclusions onChange={() => { setOffset(0); setRetry(value => value + 1); }} />
        {/* Filter */}
        <div>
          <p className="text-xs text-gray-500 dark:text-gray-300 mb-2">Aliments manquants autorisés :</p>
          <div className="flex gap-2">
            {[-1, 0, 1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                onClick={() => {
                  setFilter(n);
                  setOffset(0);
                }}
                className={`flex-1 py-2 rounded-lg text-sm font-medium transition-colors ${
                  filter === n
                    ? "bg-primary-500 text-white"
                    : "bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300"
                }`}
              >
                {n < 0 ? "Tous" : n}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Recipe list */}
      <div className="px-4 mt-4 space-y-3">
        {error && <p role="alert">{error} <button className="underline" onClick={() => { setOffset(0); setRetry(retry + 1); }}>Réessayer</button></p>}
        {loading ? (
          <div className="bg-white dark:bg-gray-900 rounded-xl p-8 text-center">
            <div className="animate-spin w-8 h-8 border-4 border-primary-500 border-t-transparent rounded-full mx-auto" />
            <p className="text-sm text-gray-500 dark:text-gray-300 mt-3">Recherche de recettes...</p>
          </div>
        ) : error && recipes.length === 0 ? null : recipes.length === 0 ? (
          <div className="bg-white dark:bg-gray-900 rounded-xl p-8 text-center">
            <ChefHat size={40} className="mx-auto text-gray-300" />
            <p className="font-medium text-gray-600 dark:text-gray-300 mt-3">Aucune recette trouvée</p>
            <p className="text-sm text-gray-400 dark:text-gray-400 mt-1">
              Essayez un délai plus long, autorisez davantage d’ingrédients manquants ou ajustez vos préférences.
            </p>
          </div>
        ) : (
          <>
            {recipes.map((recipe) => (
              <div key={recipe.id} className="bg-white dark:bg-gray-900 rounded-xl shadow-sm overflow-hidden">
                <div className="p-4">
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <h3 className="font-bold text-gray-900 dark:text-white">{recipe.name}</h3>
                      {recipe.description && (
                        <p className="text-xs text-gray-500 dark:text-gray-300 mt-1">{recipe.description}</p>
                      )}
                    </div>
                    {recipe.missing_count > 0 && (
                      <span className="bg-orange-100 text-orange-700 text-xs px-2 py-1 rounded-full font-medium ml-2 flex-shrink-0">
                        {recipe.missing_count} manquant{recipe.missing_count > 1 ? "s" : ""}
                      </span>
                    )}
                    {recipe.missing_count === 0 && (
                      <span className="bg-primary-100 dark:bg-primary-900/50 text-primary-700 dark:text-primary-200 text-xs px-2 py-1 rounded-full font-medium ml-2 flex-shrink-0">
                        Complet
                      </span>
                    )}
                  </div>

                  {/* Stats */}
                  <div className="flex gap-3 mt-3">
                    <div className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-300">
                      <Flame size={14} className="text-orange-500" />
                      {Math.round(recipe.calories * recipe.suggested_portions / Math.max(recipe.servings, 1))} kcal · {Math.round(recipe.protein * recipe.suggested_portions / Math.max(recipe.servings, 1))} g de protéines
                    </div>
                    {recipe.prep_time !== null && recipe.cook_time !== null && (
                      <div className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-300">
                        <Clock size={14} />
                        {recipe.prep_time + recipe.cook_time} min
                      </div>
                    )}
                    <div className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-300">
                      <Users size={14} />
                      {recipe.suggested_portions.toLocaleString("fr-FR")} portion{recipe.suggested_portions > 1 ? "s" : ""}
                    </div>
                  </div>

                  <details className="mt-3 border-t pt-3 text-sm">
                    <summary className="cursor-pointer font-medium">Ingrédients et préparation</summary>
                    <ul className="my-2 space-y-1">
                      {recipe.dinner_ingredients.map(food => (
                        <li key={food.id}>{food.name} · {food.quantity.toLocaleString("fr-FR", { maximumFractionDigits: 2 })} {food.unit}</li>
                      ))}
                    </ul>
                    <p className="whitespace-pre-line text-gray-600 dark:text-gray-300">{recipe.instructions || "Préparation à compléter."}</p>
                  </details>
                  <button onClick={() => setChoice(recipe)} className="mt-3 rounded-lg bg-primary-600 px-4 py-2 text-sm font-medium text-white">Prévoir pour ce soir</button>
                  {(recipe.expiring_ingredient_names?.length ?? 0) > 0 && (
                    <p className="mt-3 rounded-lg bg-primary-50 dark:bg-primary-900/40 p-2 text-xs text-primary-700 dark:text-primary-200">
                      Utilise des aliments à consommer bientôt : {recipe.expiring_ingredient_names!.join(", ")}
                    </p>
                  )}
                  {(recipe.unverified_ingredient_names?.length ?? 0) > 0 && (
                    <p className="mt-3 rounded-lg bg-accent-100 p-2 text-xs text-accent-800">
                      Date dépassée, type inconnu : {recipe.unverified_ingredient_names!.join(", ")}. Vérifiez la date dans le garde-manger pour le compter.
                    </p>
                  )}
                  {/* Missing ingredients */}
                  {recipe.missing_count > 0 && recipe.missing_ingredient_names.length > 0 && (
                    <div className="mt-3 bg-orange-50 dark:bg-orange-950/60 rounded-lg p-2">
                      <div className="flex items-center gap-1 mb-1">
                        <AlertTriangle size={12} className="text-orange-500" />
                        <span className="text-xs font-medium text-orange-700">À compléter ou à vérifier pour la quantité proposée</span>
                      </div>
                      <p className="text-xs text-orange-600 dark:text-orange-300">
                        {recipe.missing_ingredient_names.join(", ")}
                      </p>
                    </div>
                  )}
                </div>
              </div>
            ))}

            {/* Load more / Reload */}
            <div className="flex gap-2 mt-4">
              {hasMore ? (
                <button
                  onClick={() => setOffset(offset + 10)}
                  className="flex-1 bg-primary-500 text-white py-3 rounded-xl font-medium"
                >
                  Voir plus de recettes
                </button>
              ) : (
                <button
                  onClick={() => { setOffset(0); setRetry(retry + 1); }}
                  className="flex-1 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200 py-3 rounded-xl font-medium border border-gray-200 dark:border-gray-700 flex items-center justify-center gap-2"
                >
                  <RefreshCw size={16} />
                  Recharger
                </button>
              )}
            </div>
          </>
        )}
      </div>
      {choice && <RecipeSearchSheet key={choice.id} open today={today}
        initialRecipe={{id:choice.id,portions:choice.suggested_portions || 1}}
        onClose={()=>setChoice(undefined)} onPlanned={()=>setRetry(n=>n+1)} />}
    </div>
  );
}
