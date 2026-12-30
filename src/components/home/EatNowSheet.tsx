"use client";

import { useKitchenRevision } from "@/lib/use-kitchen-sync";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChefHat, ChevronLeft, ChevronRight } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { hasNutrition } from "@/lib/open-food-facts";
import { eatNowEmpty, eatNowIntro, eatNowReason, type EatNowResponse, type EatNowSuggestion } from "@/lib/eat-now-text";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { ScanJournalForm } from "@/components/scanner/ScanJournalForm";

/**
 * « Que puis-je manger maintenant ? » : ce qui reste de la journée, puis les aliments du garde-manger
 * que l'on mange d'habitude (portion qui tient dans la part visée) et, pour un repas, des recettes
 * faisables sans rien acheter. Un aliment s'ajoute au journal avec le formulaire habituel, prérempli.
 */
export function EatNowSheet({ open, today, onClose, onAdded, onOpenRecipe }: {
  open: boolean;
  today: string;
  onClose: () => void;
  onAdded: (message: string) => void;
  onOpenRecipe: (recipeId: number, portions: number) => void;
}) {
  return (
    <BottomSheet open={open} title="Que puis-je manger maintenant ?" onClose={onClose}>
      {open && <EatNow today={today} onAdded={(message) => { onAdded(message); onClose(); }} onOpenRecipe={(id, portions) => { onClose(); onOpenRecipe(id, portions); }} />}
    </BottomSheet>
  );
}

function EatNow({ today, onAdded, onOpenRecipe }: { today: string; onAdded: (message: string) => void; onOpenRecipe: (id: number, portions: number) => void }) {
  const [state, setState] = useState<{ attempt: number; data: EatNowResponse | null; failed: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const live = useKitchenRevision("stock meals recipes");
  const [chosen, setChosen] = useState<EatNowSuggestion | null>(null);

  useEffect(() => {
    let active = true;
    // Heure locale : le repas du moment (lue à l'ouverture, pas pendant le rendu serveur)
    const hour = new Date().getHours();
    fetch(apiUrl(`/api/eat-now?today=${today}&hour=${hour}`))
      .then(async (res) => {
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (active) setState({ attempt, data: data && Array.isArray(data.foods) ? data : null, failed: !(data && Array.isArray(data.foods)) });
      })
      .catch(() => { if (active) setState({ attempt, data: null, failed: true }); });
    return () => { active = false; };
  }, [today, attempt, live]);

  const loading = state?.attempt !== attempt;
  const data = loading ? null : state?.data ?? null;

  if (chosen && data) {
    return (
      <div className="flex flex-col gap-3 pb-2 text-ink dark:text-white">
        <button type="button" onClick={() => setChosen(null)} className="flex min-h-[44px] items-center gap-1 self-start text-sm font-semibold text-primary-600 dark:text-primary-300">
          <ChevronLeft size={18} aria-hidden="true" /> Autres idées
        </button>
        <p className="text-[15px] font-semibold">{chosen.name}{chosen.brand ? <span className="font-normal text-muted"> · {chosen.brand}</span> : null}</p>
        <ScanJournalForm key={chosen.ingredient_id} day={today} initialAmount={chosen.amount} initialMeal={data.moment}
          product={{ id: chosen.ingredient_id, name: chosen.name, calories: chosen.calories, package_unit: chosen.package_unit }}
          nutritionComplete={hasNutrition(chosen)} onDone={onAdded} />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 pb-2 text-ink dark:text-white">
      {loading ? (
        <p role="status" className="py-6 text-center text-sm text-muted">Recherche dans votre garde-manger…</p>
      ) : !data ? (
        <div role="alert" className="flex items-center gap-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">
          <p className="flex-1">Idées indisponibles pour le moment.</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)} className="font-semibold underline underline-offset-2">Réessayer</button>
        </div>
      ) : (
        <>
          <p className="text-sm text-muted dark:text-gray-400">{eatNowIntro(data)}</p>

          {data.foods.length > 0 ? (
            <section aria-labelledby="eat-now-foods" className="flex flex-col gap-2">
              <h3 id="eat-now-foods" className="text-[15px] font-semibold">Déjà chez vous</h3>
              <ul className="flex flex-col divide-y divide-warm-100 overflow-hidden rounded-[20px] bg-white dark:divide-gray-800 dark:bg-gray-900">
                {data.foods.map((food) => {
                  const reason = eatNowReason(food);
                  return (
                    <li key={food.ingredient_id}>
                      <button type="button" onClick={() => setChosen(food)} className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left transition active:bg-warm-50 dark:active:bg-gray-800">
                        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="truncate text-[15px] font-semibold">{food.name}</span>
                          <span className="font-numeric text-[13px] text-muted dark:text-gray-400">
                            {food.amount.toLocaleString("fr-FR")} {food.unit} · {food.kcal} kcal · {food.protein_g.toLocaleString("fr-FR")} g de protéines
                          </span>
                          {reason && <span className={`self-start rounded-full px-2 py-0.5 text-xs font-semibold ${food.expiring ? "bg-accent-100 text-accent-700" : "bg-warm-50 text-muted dark:bg-gray-800 dark:text-gray-300"}`}>{reason}</span>}
                        </span>
                        <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : eatNowEmpty(data) ? (
            <p className="rounded-2xl bg-white px-4 py-3 text-sm text-muted dark:bg-gray-900 dark:text-gray-400">{eatNowEmpty(data)}</p>
          ) : null}

          {data.recipes.length > 0 && (
            <section aria-labelledby="eat-now-recipes" className="flex flex-col gap-2">
              <h3 id="eat-now-recipes" className="text-[15px] font-semibold">À cuisiner sans rien acheter</h3>
              <ul className="flex flex-col divide-y divide-warm-100 overflow-hidden rounded-[20px] bg-white dark:divide-gray-800 dark:bg-gray-900">
                {data.recipes.map((recipe) => (
                  <li key={recipe.id}>
                    <button type="button" onClick={() => onOpenRecipe(recipe.id, recipe.portions)} className="flex min-h-[60px] w-full items-center gap-3 px-4 py-2.5 text-left transition active:bg-warm-50 dark:active:bg-gray-800">
                      <ChefHat size={20} className="shrink-0 text-primary-500 dark:text-primary-300" aria-hidden="true" />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-[15px] font-semibold">{recipe.name}</span>
                        <span className="font-numeric text-[13px] text-muted dark:text-gray-400">
                          {recipe.portions.toLocaleString("fr-FR")} portion{recipe.portions > 1 ? "s" : ""} · {recipe.kcal} kcal{recipe.minutes ? ` · ${recipe.minutes} min` : ""}
                        </span>
                      </span>
                      <ChevronRight size={18} className="shrink-0 text-muted" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <Link href="/suggestions-recettes" className="text-center text-sm font-semibold text-primary-600 dark:text-primary-300">
            Plus d’idées de recettes
          </Link>
        </>
      )}
    </div>
  );
}

