"use client";

import { useKitchenRevision } from "@/lib/use-kitchen-sync";

import { useEffect, useState } from "react";
import { Clock, Users } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { euros } from "@/lib/receipt-budget";
import { unitLabel } from "@/lib/units";

interface RecipeDetail {
  id: number;
  name: string;
  description: string | null;
  instructions: string | null;
  servings: number;
  calories: number;
  prep_time: number | null;
  cook_time: number | null;
  ingredients: { cost_cents?:number|null; id: number; name: string; quantity: number; unit: string | null }[];
}

/** Fiche recette en panneau : ingrédients et préparation, sans quitter l'écran. */
export function RecipeSheet({ recipeId, portions = 1, onClose }: { recipeId: number | null; portions?: number; onClose: () => void }) {
  const [loaded, setLoaded] = useState<{ id: number; recipe: RecipeDetail | null } | null>(null);

  const live = useKitchenRevision("recipes meals shopping");
  useEffect(() => {
    if (recipeId === null) return;
    let active = true;
    fetch(apiUrl(`/api/recipes/${recipeId}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((recipe) => { if (active) setLoaded({ id: recipeId, recipe }); })
      .catch(() => { if (active) setLoaded({ id: recipeId, recipe: null }); });
    return () => { active = false; };
  }, [recipeId, live]);

  const current = loaded && loaded.id === recipeId ? loaded : null;
  const recipe = current?.recipe ?? null;
  const ratio = recipe ? portions / Math.max(recipe.servings || 1, 1) : 1;
  const priced=recipe?.ingredients.filter(i=>i.cost_cents!=null) ?? [];
  const cost=priced.reduce((sum,i)=>sum+(i.cost_cents??0),0);
  const minutes = recipe ? (recipe.prep_time ?? 0) + (recipe.cook_time ?? 0) : 0;
  const amount = (value: number) => (Math.round(value * ratio * 10) / 10).toLocaleString("fr-FR");

  return (
    <BottomSheet open={recipeId !== null} title={recipe?.name ?? "Recette"} onClose={onClose}>
      {!current ? (
        <div aria-busy="true" className="space-y-3 py-2">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-5 animate-shimmer rounded-lg bg-warm-100 dark:bg-gray-800" />)}
        </div>
      ) : !recipe ? (
        <p role="alert" className="py-4 text-sm text-muted">Recette introuvable.</p>
      ) : (
        <div className="space-y-5 pb-2 text-ink dark:text-gray-100">
          <div className="flex flex-wrap gap-2 text-[13px] text-muted dark:text-gray-400">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-warm-50 px-3 py-1.5 dark:bg-gray-800">
              <Users size={14} aria-hidden="true" /> {portions.toLocaleString("fr-FR")} portion{portions > 1 ? "s" : ""}
            </span>
            {minutes > 0 && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-warm-50 px-3 py-1.5 dark:bg-gray-800">
                <Clock size={14} aria-hidden="true" /> {minutes} min
              </span>
            )}
            <span className="inline-flex items-center rounded-full bg-warm-50 px-3 py-1.5 dark:bg-gray-800">
              {Math.round((recipe.calories / Math.max(recipe.servings || 1, 1)) * portions)} kcal
            </span>
          </div>
          {!!recipe.ingredients.length && <div className="rounded-2xl bg-primary-50 p-3 text-sm dark:bg-primary-950">
            {priced.length ? <>
              <strong>Coût {priced.length===recipe.ingredients.length?"estimé":"partiel"} · {euros(cost*ratio)} pour {portions.toLocaleString("fr-FR")} portion(s)</strong>
              <p>{euros(cost/Math.max(1,recipe.servings||1))} par portion · {priced.length}/{recipe.ingredients.length} ingrédients chiffrés</p>
              <p className="text-xs">Quantités utilisées aux derniers prix du foyer, stock compris.</p>
            </> : "Pour estimer le coût, associez les ingrédients à vos tickets."}
          </div>}
          {recipe.description && <p className="text-[15px] leading-relaxed text-muted dark:text-gray-300">{recipe.description}</p>}
          <section aria-labelledby="ingredients-title">
            <h3 id="ingredients-title" className="mb-2 text-[15px] font-semibold">Ingrédients</h3>
            <ul className="divide-y divide-warm-100 rounded-2xl bg-warm-50 dark:divide-gray-800 dark:bg-gray-800/60">
              {recipe.ingredients.map((ingredient) => (
                <li key={ingredient.id} className="flex justify-between gap-3 px-4 py-3 text-[15px]">
                  <span>{ingredient.name}{ingredient.cost_cents!=null && <small className="block">{euros(ingredient.cost_cents*ratio)}</small>}</span>
                  <span className="font-numeric text-muted dark:text-gray-400">{amount(ingredient.quantity)} {unitLabel(ingredient.unit, ingredient.quantity * ratio)}</span>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="steps-title">
            <h3 id="steps-title" className="mb-2 text-[15px] font-semibold">Préparation</h3>
            <p className="whitespace-pre-line text-[15px] leading-relaxed">{recipe.instructions || "Préparation à compléter."}</p>
          </section>
        </div>
      )}
    </BottomSheet>
  );
}
