"use client";

import { useKitchenRevision } from "@/lib/use-kitchen-sync";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, Minus, Plus } from "lucide-react";
import { usePlanRecipe } from "@/lib/use-plan-recipe";
import { apiUrl } from "@/lib/api";
import { pantryNotice } from "@/components/MealConsumption";
import { readAdaptDay, writeAdaptDay } from "@/lib/adapt-day";
import { adaptParams, dinnerTargetShort, type DinnerTargetInfo } from "@/lib/dinner-target";

export interface DinnerPlan {
  id: number;
  recipe_id: number;
  recipe_name: string;
  calories: number; // par portion
  planned_portions: number;
  consumed_portions: number;
  prep_time: number | null;
  cook_time: number | null;
}

interface Suggestion {
  id: number;
  name: string;
  calories: number;
  servings: number;
  prep_time: number | null;
  cook_time: number | null;
  suggested_portions: number;
  expiring_ingredient_names?: string[];
}

const portionsLabel = (value: number) => `${value.toLocaleString("fr-FR")} portion${value > 1 ? "s" : ""}`;
const minutesLabel = (prep: number | null, cook: number | null) => {
  const total = (prep ?? 0) + (cook ?? 0);
  return total > 0 ? ` · ${total} min` : "";
};

const primaryButton = "flex h-12 flex-1 items-center justify-center rounded-full bg-primary-500 px-4 text-[15px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-60";
const secondaryButton = "flex h-12 items-center justify-center rounded-full border-[1.5px] border-warm-400 bg-white px-4 text-[15px] font-semibold text-ink transition active:scale-[0.98] disabled:opacity-60 dark:border-gray-600 dark:bg-gray-900 dark:text-white";

/**
 * Carte « Ce soir » : son action principale suit la soirée.
 * Aucun dîner → suggestion tirée du stock, prévue en un appui ; dîner prévu → « Voir la recette »
 * et « J'ai mangé » ; dîner mangé → « Mangé · 1 portion » et « Ajuster ».
 */
export function TonightCard({ dinner, today, loading, onChanged, onOpenRecipe }: {
  dinner: DinnerPlan | null;
  today: string;
  loading: boolean;
  onChanged: () => void;
  onOpenRecipe: (recipeId: number, portions: number) => void;
}) {
  // Portions consommées affichées tout de suite (mise à jour optimiste), avant la réponse du serveur
  const [optimistic, setOptimistic] = useState<{ id: number; portions: number } | null>(null);
  const [adjusting, setAdjusting] = useState<{ id: number; portions: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [suggestion, setSuggestion] = useState<{ day: string; adapt: boolean; recipe: Suggestion | null; target: DinnerTargetInfo | null } | null>(null);
  // « Adapter à ma journée » : proposé quand des repas sont déjà notés, retenu pour la journée
  const [adapt, setAdapt] = useState<{ day: string; on: boolean } | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setAdapt({ day: today, on: readAdaptDay(today) }), 0);
    return () => clearTimeout(timer);
  }, [today]);
  const adaptOn = adapt?.day === today && adapt.on;
  const toggleAdapt = () => {
    writeAdaptDay(today, !adaptOn);
    setAdapt({ day: today, on: !adaptOn });
  };

  const consumed = dinner ? (optimistic?.id === dinner.id ? optimistic.portions : dinner.consumed_portions) : 0;
  const editing = dinner && adjusting?.id === dinner.id ? adjusting : null;

  const live = useKitchenRevision("stock recipes");
  // Suggestion pour ce soir, seulement quand rien n'est prévu
  useEffect(() => {
    if (loading || dinner || adapt?.day !== today) return;
    let active = true;
    const params = new URLSearchParams({ personalize: "dinner", maxMissing: "0", today, ...adaptParams(adaptOn, new Date()) });
    fetch(apiUrl(`/api/suggestions?${params}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (active) setSuggestion({ day: today, adapt: adaptOn, recipe: data?.recipes?.[0] ?? null, target: data?.dinner_target ?? null }); })
      .catch(() => { if (active) setSuggestion({ day: today, adapt: adaptOn, recipe: null, target: null }); });
    return () => { active = false; };
  }, [loading, dinner, today, adapt?.day, adaptOn, live]);

  const saveConsumption = async (portions: number) => {
    if (!dinner) return;
    const previous = consumed;
    setOptimistic({ id: dinner.id, portions });
    setAdjusting(null);
    setBusy(true);
    setNotice("");
    try {
      const res = await fetch(apiUrl("/api/meal-plans"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: dinner.id, portions }),
      });
      if (!res.ok) throw new Error();
      setNotice(pantryNotice(portions, (await res.json().catch(() => ({}))).pantry));
      onChanged();
    } catch {
      setOptimistic({ id: dinner.id, portions: previous });
      setNotice("Le repas n’a pas pu être enregistré. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  const planRecipe = usePlanRecipe();
  const planSuggestion = async (recipe: Suggestion) => {
    setBusy(true);
    setNotice("");
    try {
      await planRecipe({ recipe_id: recipe.id, date: today, meal_type: "diner", planned_portions: recipe.suggested_portions || 1 });
      onChanged();
    } catch {
      setNotice("Le dîner n’a pas pu être prévu. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  if (loading || (!dinner && (suggestion?.day !== today || suggestion.adapt !== adaptOn))) {
    return <div aria-busy="true" aria-label="Chargement du dîner" className="h-[188px] animate-shimmer rounded-card bg-white dark:bg-gray-900" />;
  }

  const status = notice ? <p role="status" className="px-3 pb-3 text-[13px] text-muted dark:text-gray-400">{notice}</p> : null;

  // 1. Aucun dîner prévu
  if (!dinner) {
    const recipe = suggestion?.recipe ?? null;
    const perPortion = recipe ? recipe.calories / Math.max(recipe.servings || 1, 1) : 0;
    // Le nom n'est repris que s'il tient sur une ligne à côté de « Autres idées »
    const planLabel = recipe && recipe.name.length <= 14 ? `Prévoir « ${recipe.name} »` : "Prévoir ce dîner";
    return (
      <article aria-label="Dîner de ce soir" className="flex flex-col gap-3 rounded-card bg-white p-2 dark:bg-gray-900">
        <div className="flex flex-col gap-3.5 px-3 pt-3">
          <div className="flex flex-col gap-1">
            <span className="text-[13px] text-muted dark:text-gray-400">Rien de prévu pour le dîner</span>
            <span className="font-display text-[19px] font-semibold text-ink dark:text-white">
              {recipe ? "Une idée avec ce que vous avez" : "Qu’est-ce qu’on mange ?"}
            </span>
          </div>
          {recipe && (
            <button type="button" onClick={() => onOpenRecipe(recipe.id, recipe.suggested_portions || 1)} className="flex items-center gap-3 rounded-[18px] bg-warm-50 p-2.5 text-left dark:bg-gray-800">
              <span aria-hidden="true" className="h-14 w-14 shrink-0 rounded-[14px] bg-primary-100 dark:bg-primary-900/40" />
              <span className="flex min-w-0 flex-col gap-1">
                <span className="text-[15px] font-semibold text-ink dark:text-white">{recipe.name}</span>
                <span className="text-xs text-muted dark:text-gray-400">
                  {portionsLabel(recipe.suggested_portions || 1)} · {Math.round(perPortion * (recipe.suggested_portions || 1))} kcal{minutesLabel(recipe.prep_time, recipe.cook_time)}
                </span>
                {(recipe.expiring_ingredient_names?.length ?? 0) > 0 && (
                  <span className="self-start rounded-full bg-accent-100 px-2 py-0.5 text-xs font-semibold text-accent-700">
                    Utilise : {recipe.expiring_ingredient_names!.join(", ")}, à finir bientôt
                  </span>
                )}
              </span>
            </button>
          )}
        </div>
        {suggestion?.target?.can_adapt && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3">
            <span className="text-xs text-muted dark:text-gray-400">{dinnerTargetShort(suggestion.target)}</span>
            <button type="button" aria-pressed={adaptOn} onClick={toggleAdapt}
              className={`inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold transition ${adaptOn ? "bg-primary-100 text-primary-700 ring-[1.5px] ring-inset ring-primary-500 dark:bg-primary-900/40 dark:text-primary-100" : "bg-warm-50 text-ink ring-[1.5px] ring-inset ring-warm-300 dark:bg-gray-800 dark:text-white dark:ring-gray-700"}`}>
              {adaptOn && <Check size={14} strokeWidth={3} aria-hidden="true" />}
              Adapter à ma journée
            </button>
          </div>
        )}
        <div className="flex gap-2.5 px-3 pb-3">
          {recipe ? (
            <>
              <button type="button" disabled={busy} onClick={() => planSuggestion(recipe)} className={primaryButton}>{planLabel}</button>
              <Link href="/suggestions-recettes" className={secondaryButton}>Autres idées</Link>
            </>
          ) : (
            <Link href="/suggestions-recettes" className={primaryButton}>Trouver mon dîner</Link>
          )}
        </div>
        {status}
      </article>
    );
  }

  const kcal = (portions: number) => Math.round(dinner.calories * portions);

  // 3. Dîner mangé
  if (consumed > 0) {
    return (
      <article aria-label="Dîner de ce soir" className="flex flex-col gap-3 rounded-card bg-white p-3 dark:bg-gray-900">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-primary-100 text-primary-500 dark:bg-primary-900/40 dark:text-primary-300">
            <Check size={22} strokeWidth={2.5} aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-base font-semibold text-ink dark:text-white">Mangé · {portionsLabel(consumed)}</span>
            <button type="button" onClick={() => onOpenRecipe(dinner.recipe_id, consumed)} className="truncate text-left text-[13px] text-muted underline-offset-2 hover:underline dark:text-gray-400">
              {dinner.recipe_name} · {kcal(consumed)} kcal
            </button>
          </span>
          {!editing && (
            <button type="button" disabled={busy} onClick={() => setAdjusting({ id: dinner.id, portions: consumed })} className="h-10 rounded-full border-[1.5px] border-warm-400 px-4 text-sm font-semibold text-ink dark:border-gray-600 dark:text-white">
              Ajuster
            </button>
          )}
        </div>
        {editing && (
          <div className="flex flex-col gap-2 rounded-[18px] bg-warm-50 p-2.5 pl-3.5 dark:bg-gray-800">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-medium text-ink dark:text-white">Portions mangées</span>
              <div className="flex items-center gap-1">
                <button type="button" aria-label="Une demi-portion de moins" onClick={() => setAdjusting({ id: dinner.id, portions: Math.max(0.5, editing.portions - 0.5) })} className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-ink dark:bg-gray-900 dark:text-white"><Minus size={16} aria-hidden="true" /></button>
                <span className="font-numeric min-w-9 text-center font-semibold text-ink dark:text-white">{editing.portions.toLocaleString("fr-FR")}</span>
                <button type="button" aria-label="Une demi-portion de plus" onClick={() => setAdjusting({ id: dinner.id, portions: Math.min(20, editing.portions + 0.5) })} className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-ink dark:bg-gray-900 dark:text-white"><Plus size={16} aria-hidden="true" /></button>
              </div>
              <button type="button" onClick={() => saveConsumption(editing.portions)} className="h-9 rounded-full bg-primary-500 px-3.5 text-[13px] font-semibold text-white">OK</button>
            </div>
            <button type="button" onClick={() => saveConsumption(0)} className="self-start text-[13px] font-medium text-muted underline underline-offset-2 dark:text-gray-400">
              Je ne l’ai finalement pas mangé
            </button>
          </div>
        )}
        {notice && <p role="status" className="text-[13px] text-muted dark:text-gray-400">{notice}</p>}
      </article>
    );
  }

  // 2. Dîner prévu
  return (
    <article aria-label="Dîner de ce soir" className="flex flex-col gap-3 rounded-card bg-white p-2 dark:bg-gray-900">
      <div className="flex flex-col gap-3 px-3 pt-3">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <span className="text-[17px] font-semibold text-ink dark:text-white">{dinner.recipe_name}</span>
            <span className="text-[13px] text-muted dark:text-gray-400">
              {portionsLabel(dinner.planned_portions)} · {kcal(dinner.planned_portions)} kcal{minutesLabel(dinner.prep_time, dinner.cook_time)}
            </span>
          </div>
          <span className="inline-flex h-7 shrink-0 items-center rounded-full bg-primary-100 px-3 text-xs font-semibold text-primary-700 dark:bg-primary-900/40 dark:text-primary-200">Dîner</span>
        </div>
      </div>
      <div className="flex gap-2.5 px-3 pb-3">
        <button type="button" onClick={() => onOpenRecipe(dinner.recipe_id, dinner.planned_portions)} className={primaryButton}>Voir la recette</button>
        <button type="button" disabled={busy} onClick={() => saveConsumption(dinner.planned_portions)} className={secondaryButton}>J’ai mangé</button>
      </div>
      {status}
    </article>
  );
}
