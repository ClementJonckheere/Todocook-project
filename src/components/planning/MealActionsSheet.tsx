"use client";

import { useState } from "react";
import { BookOpen, Minus, Plus, Trash2 } from "lucide-react";
import { BottomSheet } from "@/components/ui/BottomSheet";

export interface PlannedMeal {
  id: number;
  recipe_id: number;
  recipe_name: string;
  date: string;
  meal_type: string;
  calories: number; // par portion
  planned_portions: number;
  consumed_portions: number;
}

/**
 * Options d'un repas planifié : voir la recette, corriger les portions réellement mangées
 * (0 = pas mangé), retirer du planning tant qu'il n'a pas été mangé.
 */
export function MealActionsSheet({ meal, canEat, onClose, onOpenRecipe, onSavePortions, onRemove }: {
  meal: PlannedMeal | null;
  canEat: boolean;
  onClose: () => void;
  onOpenRecipe: (meal: PlannedMeal) => void;
  onSavePortions: (meal: PlannedMeal, portions: number) => void;
  onRemove: (meal: PlannedMeal) => void;
}) {
  // Valeur saisie, rattachée au repas ouvert (repart de sa valeur réelle à chaque ouverture)
  const [draft, setDraft] = useState<{ id: number; portions: number } | null>(null);
  const portions = meal && draft?.id === meal.id ? draft.portions : (meal?.consumed_portions || meal?.planned_portions || 1);
  const step = (delta: number) => meal && setDraft({ id: meal.id, portions: Math.min(20, Math.max(0, portions + delta)) });

  return (
    <BottomSheet open={meal !== null} title={meal?.recipe_name ?? "Repas"} onClose={onClose}>
      {meal && (
        <div className="flex flex-col gap-3 pb-2 text-ink dark:text-white">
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
