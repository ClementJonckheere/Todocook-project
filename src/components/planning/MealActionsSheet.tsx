"use client";

import { useState } from "react";
import { BookOpen, ChefHat, Minus, Plus, Snowflake, Trash2 } from "lucide-react";
import type { PrepStorage } from "@/lib/meal-prep";
import { BottomSheet } from "@/components/ui/BottomSheet";

export interface PlannedMeal {
  replace_token?: string;
  id: number;
  recipe_id: number;
  recipe_name: string;
  date: string;
  meal_type: string;
  calories: number; // par portion
  planned_portions: number;
  consumed_portions: number;
  /** Repas servi depuis un plat cuisiné en avance */
  prep_id?: number | null;
}

/**
 * Options d'un repas planifié : voir la recette, corriger les portions réellement mangées
 * (0 = pas mangé), retirer du planning tant qu'il n'a pas été mangé.
 */
export function MealActionsSheet({ meal, canEat, onClose, onReplace, onOpenRecipe, onSavePortions, onRemove, onCookMore }: {
  meal: PlannedMeal | null;
  canEat: boolean;
  onClose: () => void;
  onReplace: (meal: PlannedMeal) => void;
  onOpenRecipe: (meal: PlannedMeal) => void;
  onSavePortions: (meal: PlannedMeal, portions: number) => void;
  onRemove: (meal: PlannedMeal) => void;
  /** « J'ai cuisiné plus » : le plat compte `portions` portions en tout, le reste est gardé */
  onCookMore?: (meal: PlannedMeal, portions: number, storage: PrepStorage) => void;
}) {
  // Valeur saisie, rattachée au repas ouvert (repart de sa valeur réelle à chaque ouverture)
  const [draft, setDraft] = useState<{ id: number; portions: number } | null>(null);
  const portions = meal && draft?.id === meal.id ? draft.portions : (meal?.consumed_portions || meal?.planned_portions || 1);
  const step = (delta: number) => meal && setDraft({ id: meal.id, portions: Math.min(20, Math.max(0, portions + delta)) });
  // Plat cuisiné en plus : au moins une portion de plus que ce repas, 4 de plus par défaut
  const served = meal?.consumed_portions || meal?.planned_portions || 1;
  const [cook, setCook] = useState<{ id: number; total: number; storage: PrepStorage; open: boolean } | null>(null);
  const cookDraft = meal && cook?.id === meal.id ? cook : { id: meal?.id ?? 0, total: served + 4, storage: "frais" as PrepStorage, open: false };
  const total = Math.max(cookDraft.total, served + 1);
  const setCookDraft = (patch: Partial<typeof cookDraft>) => setCook({ ...cookDraft, ...patch });

  return (
    <BottomSheet open={meal !== null} title={meal?.recipe_name ?? "Repas"} onClose={onClose}>
      {meal && (
        <div className="flex flex-col gap-3 pb-2 text-ink dark:text-white">
          {meal.replace_token && !meal.prep_id && !meal.consumed_portions && (
            <button type="button" onClick={() => onReplace(meal)} className="min-h-12 rounded-full border border-primary-500 font-semibold text-primary-700 dark:text-primary-300">
              Remplacer ce plat
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpenRecipe(meal)}
            className="flex min-h-[56px] items-center gap-3 rounded-[18px] bg-warm-50 px-4 text-left text-[15px] font-semibold dark:bg-gray-800"
          >
            <BookOpen size={20} className="text-primary-500 dark:text-primary-300" aria-hidden="true" />
            Voir la recette
          </button>

          {canEat && (
            <div className="flex flex-col gap-3 rounded-[18px] bg-warm-50 p-4 dark:bg-gray-800">
              <div className="flex items-center justify-between gap-3">
                <span className="text-[15px] font-semibold">Portions mangées</span>
                <div className="flex items-center gap-1">
                  <button type="button" aria-label="Une demi-portion de moins" onClick={() => step(-0.5)} className="flex h-10 w-10 items-center justify-center rounded-full bg-white dark:bg-gray-900"><Minus size={16} aria-hidden="true" /></button>
                  <span className="font-numeric min-w-10 text-center text-lg font-semibold">{portions.toLocaleString("fr-FR")}</span>
                  <button type="button" aria-label="Une demi-portion de plus" onClick={() => step(0.5)} className="flex h-10 w-10 items-center justify-center rounded-full bg-white dark:bg-gray-900"><Plus size={16} aria-hidden="true" /></button>
                </div>
              </div>
              <span className="text-[13px] text-muted dark:text-gray-400">
                {portions === 0 ? "Repas non mangé : rien n’est compté ni retiré du garde-manger." : `${Math.round(meal.calories * portions)} kcal`} · prévu : {meal.planned_portions.toLocaleString("fr-FR")}
              </span>
              <button
                type="button"
                onClick={() => onSavePortions(meal, portions)}
                className="h-12 rounded-full bg-primary-500 text-[15px] font-semibold text-white active:scale-[0.98]"
              >
                {portions === 0 ? "Marquer comme non mangé" : "Enregistrer"}
              </button>
            </div>
          )}

          {meal.prep_id ? (
            <p className="flex items-center gap-2 rounded-[18px] bg-warm-50 px-4 py-3 text-[13px] text-muted dark:bg-gray-800 dark:text-gray-400">
              <ChefHat size={16} className="shrink-0 text-primary-500 dark:text-primary-300" aria-hidden="true" />
              Servi depuis un plat préparé : ses ingrédients ont été retirés du garde-manger à la cuisson.
            </p>
          ) : canEat && onCookMore && (
            <div className="flex flex-col gap-3 rounded-[18px] bg-warm-50 p-4 dark:bg-gray-800">
              <button type="button" aria-expanded={cookDraft.open} onClick={() => setCookDraft({ open: !cookDraft.open })} className="flex items-center gap-3 text-left text-[15px] font-semibold">
                <ChefHat size={20} className="text-primary-500 dark:text-primary-300" aria-hidden="true" />
                <span className="flex flex-col">J’ai cuisiné plus<span className="text-xs font-normal text-muted dark:text-gray-400">Garder le reste pour d’autres repas</span></span>
              </button>
              {cookDraft.open && (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-sm">Portions cuisinées en tout</span>
                    <div className="flex items-center gap-1">
                      <button type="button" aria-label="Une portion cuisinée de moins" disabled={total <= served + 1} onClick={() => setCookDraft({ total: Math.max(served + 1, total - 1) })} className="flex h-10 w-10 items-center justify-center rounded-full bg-white disabled:opacity-40 dark:bg-gray-900"><Minus size={16} aria-hidden="true" /></button>
                      <span className="font-numeric min-w-10 text-center text-lg font-semibold">{total.toLocaleString("fr-FR")}</span>
                      <button type="button" aria-label="Une portion cuisinée de plus" disabled={total >= 40} onClick={() => setCookDraft({ total: Math.min(40, total + 1) })} className="flex h-10 w-10 items-center justify-center rounded-full bg-white disabled:opacity-40 dark:bg-gray-900"><Plus size={16} aria-hidden="true" /></button>
                    </div>
                  </div>
                  <div role="radiogroup" aria-label="Conservation du reste" className="grid grid-cols-2 gap-1.5">
                    {([["frais", "Au frais (3 jours)"], ["congelateur", "Au congélateur"]] as const).map(([value, label]) => (
                      <button key={value} type="button" role="radio" aria-checked={cookDraft.storage === value} onClick={() => setCookDraft({ storage: value })}
                        className={`flex h-10 items-center justify-center gap-1.5 rounded-full text-[13px] font-semibold ${cookDraft.storage === value ? "bg-primary-500 text-white" : "bg-white dark:bg-gray-900"}`}>
                        {value === "congelateur" && <Snowflake size={14} aria-hidden="true" />}{label}
                      </button>
                    ))}
                  </div>
                  <span className="text-[13px] text-muted dark:text-gray-400">
                    Les ingrédients des {total.toLocaleString("fr-FR")} portions sont retirés du garde-manger ; {(total - served).toLocaleString("fr-FR")} portion{total - served > 1 ? "s" : ""} gardée{total - served > 1 ? "s" : ""} pour plus tard.
                  </span>
                  <button type="button" onClick={() => onCookMore(meal, total, cookDraft.storage)} className="h-12 rounded-full bg-primary-500 text-[15px] font-semibold text-white active:scale-[0.98]">
                    Garder {(total - served).toLocaleString("fr-FR")} portion{total - served > 1 ? "s" : ""}
                  </button>
                </>
              )}
            </div>
          )}

          {meal.consumed_portions === 0 && (
            <button
              type="button"
              onClick={() => onRemove(meal)}
              className="flex min-h-[52px] items-center justify-center gap-2 rounded-full text-[15px] font-semibold text-red-700 dark:text-red-400"
            >
              <Trash2 size={18} aria-hidden="true" /> Retirer du planning
            </button>
          )}
        </div>
      )}
    </BottomSheet>
  );
}
