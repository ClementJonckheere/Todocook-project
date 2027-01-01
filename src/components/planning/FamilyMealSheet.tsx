"use client";

import { useState } from "react";
import { BookOpen, ChefHat, Minus, Plus, Snowflake, Trash2, Undo2, Users } from "lucide-react";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { DinersPicker } from "@/components/planning/DinersPicker";
import { dinersText, totalPortions, type Diners, type FamilyMeal } from "@/lib/family-meal";
import { portionsText, type PrepStorage } from "@/lib/meal-prep";
import type { Household } from "@/lib/household";

const panel = "flex flex-col gap-3 rounded-[18px] bg-warm-50 p-4 dark:bg-gray-800";
const round = "flex h-10 w-10 items-center justify-center rounded-full bg-white disabled:opacity-40 dark:bg-gray-900";
const primary = "h-12 rounded-full bg-primary-500 text-[15px] font-semibold text-white active:scale-[0.98] disabled:opacity-60";

/**
 * Repas du foyer : convives (modifiables avant le service), « Repas servi » avec les portions
 * cuisinées, correction de sa propre portion, annulation du service, retrait du planning.
 */
export function FamilyMealSheet({ meal, home, me, canEat, busy, onClose, onReplace, onOpenRecipe, onSaveDiners, onServe, onUnserve, onSaveMine, onRemove }: {
  meal: FamilyMeal | null;
  home: Household | null;
  me: number | undefined;
  canEat: boolean;
  busy: boolean;
  onClose: () => void;
  onReplace: (meal: FamilyMeal) => void;
  onOpenRecipe: (meal: FamilyMeal) => void;
  onSaveDiners: (meal: FamilyMeal, diners: Diners) => void;
  onServe: (meal: FamilyMeal, cooked: number, storage: PrepStorage) => void;
  onUnserve: (meal: FamilyMeal) => void;
  onSaveMine: (meal: FamilyMeal, portions: number) => void;
  onRemove: (meal: FamilyMeal) => void;
}) {
  // Brouillons rattachés au repas ouvert : ils repartent des valeurs réelles à chaque ouverture
  const [draft, setDraft] = useState<{ id: number; diners: Diners | null; cooked: number | null; storage: PrepStorage; mine: number | null; mode: "view" | "edit" } | null>(null);
  const current = meal && draft?.id === meal.id ? draft : { id: meal?.id ?? 0, diners: null, cooked: null, storage: "frais" as PrepStorage, mine: null, mode: "view" as const };
  const patch = (change: Partial<typeof current>) => setDraft({ ...current, ...change });
  const total = meal ? totalPortions(meal) : 0;
  const cooked = Math.max(current.cooked ?? total, total);
  const kept = Math.round((cooked - total) * 100) / 100;
  const served = meal?.prep_id != null;
  const diners = current.diners ?? (meal ? { members: meal.members, profiles: meal.profiles, guests: meal.guests } : null);
  const mine = current.mine ?? (meal?.mine ? meal.mine.consumed : 0);

  return (
    <BottomSheet open={meal !== null} title={meal?.recipe_name ?? "Repas du foyer"} onClose={onClose}>
      {meal && (
        <div className="flex flex-col gap-3 pb-2 text-ink dark:text-white">
          <p className="flex items-start gap-2 text-sm text-muted dark:text-gray-400">
            <Users size={16} className="mt-0.5 shrink-0 text-primary-500 dark:text-primary-300" aria-hidden="true" />
            <span>
              Repas du foyer · {portionsText(total)} · {dinersText(meal) || "aucun convive"}
              {meal.planner ? ` · prévu par ${meal.planner}` : ""}
            </span>
          </p>
          {meal.replace_token && !served && !busy && (
            <button type="button" onClick={() => onReplace(meal)} className="min-h-12 rounded-full border border-primary-500 font-semibold text-primary-700 dark:text-primary-300">
              Remplacer ce plat
            </button>
          )}
          <button type="button" onClick={() => onOpenRecipe(meal)} className="flex min-h-[56px] items-center gap-3 rounded-[18px] bg-warm-50 px-4 text-left text-[15px] font-semibold dark:bg-gray-800">
            <BookOpen size={20} className="text-primary-500 dark:text-primary-300" aria-hidden="true" /> Voir la recette
          </button>

          {!served && current.mode === "edit" && home && diners && (
            <div className={panel}>
              <DinersPicker home={home} me={me} value={diners} onChange={(value) => patch({ diners: value })} disabled={busy} />
              <button type="button" disabled={busy || totalPortions(diners) <= 0 || totalPortions(diners) > 100} onClick={() => onSaveDiners(meal, diners)} className={primary}>
                Enregistrer les convives
              </button>
            </div>
          )}
          {!served && current.mode !== "edit" && home && (
            <button type="button" onClick={() => patch({ mode: "edit" })} className="flex min-h-[52px] items-center gap-3 rounded-[18px] bg-warm-50 px-4 text-left text-[15px] font-semibold dark:bg-gray-800">
              <Users size={20} className="text-primary-500 dark:text-primary-300" aria-hidden="true" /> Modifier les convives
            </button>
          )}

          {!served && canEat && (
            <div className={panel}>
              <span className="flex items-center gap-3 text-[15px] font-semibold">
                <ChefHat size={20} className="text-primary-500 dark:text-primary-300" aria-hidden="true" /> Repas servi
              </span>
              {meal.source_prep_id ? <p className="text-sm">Les portions réservées sont prises sur le plat déjà cuisiné. Vérifiez sa date avant le service. Le garde-manger reste inchangé.</p> : <>
              <div className="flex items-center justify-between gap-3">
                <span className="text-sm">Portions cuisinées</span>
                <div className="flex items-center gap-1">
                  <button type="button" aria-label="Une portion cuisinée de moins" disabled={cooked <= total} onClick={() => patch({ cooked: Math.max(total, cooked - 1) })} className={round}><Minus size={16} aria-hidden="true" /></button>
                  <span className="font-numeric min-w-10 text-center text-lg font-semibold">{cooked.toLocaleString("fr-FR")}</span>
                  <button type="button" aria-label="Une portion cuisinée de plus" disabled={cooked >= 100} onClick={() => patch({ cooked: Math.min(100, cooked + 1) })} className={round}><Plus size={16} aria-hidden="true" /></button>
                </div>
              </div>
              {kept > 0 && (
                <div role="radiogroup" aria-label="Conservation du reste" className="grid grid-cols-2 gap-1.5">
                  {([["frais", "Au frais (3 jours)"], ["congelateur", "Au congélateur"]] as const).map(([value, label]) => (
                    <button key={value} type="button" role="radio" aria-checked={current.storage === value} onClick={() => patch({ storage: value })}
                      className={`flex h-10 items-center justify-center gap-1.5 rounded-full text-[13px] font-semibold ${current.storage === value ? "bg-primary-500 text-white" : "bg-white dark:bg-gray-900"}`}>
                      {value === "congelateur" && <Snowflake size={14} aria-hidden="true" />}{label}
                    </button>
                  ))}
                </div>
              )}
              <span className="text-[13px] text-muted dark:text-gray-400">
                Les ingrédients des {cooked.toLocaleString("fr-FR")} portions sont retirés une seule fois du garde-manger.
                Chaque membre retrouve sa portion dans son journal et peut la corriger.
                {kept > 0 ? ` ${portionsText(kept)} ${kept > 1 ? "gardées" : "gardée"} pour plus tard.` : ""}
              </span>
              </>}
              <button type="button" disabled={busy || total <= 0} onClick={() => onServe(meal, cooked, current.storage)} className={primary}>
                Valider le repas servi
              </button>
            </div>
          )}

          {served && meal.mine && (
            <div className={panel}>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[15px] font-semibold">Ma portion mangée</span>
                <div className="flex items-center gap-1">
                  <button type="button" aria-label="Une demi-portion de moins" disabled={mine <= 0} onClick={() => patch({ mine: Math.max(0, mine - 0.5) })} className={round}><Minus size={16} aria-hidden="true" /></button>
                  <span className="font-numeric min-w-10 text-center text-lg font-semibold">{mine.toLocaleString("fr-FR")}</span>
                  <button type="button" aria-label="Une demi-portion de plus" disabled={mine >= 10} onClick={() => patch({ mine: Math.min(10, mine + 0.5) })} className={round}><Plus size={16} aria-hidden="true" /></button>
                </div>
              </div>
              <span className="text-[13px] text-muted dark:text-gray-400">
                {mine === 0 ? "Non mangé : rien n’est compté dans votre journal." : `${Math.round(meal.calories * mine)} kcal dans votre journal`} · prévu : {meal.mine.portions.toLocaleString("fr-FR")}
              </span>
              <button type="button" disabled={busy} onClick={() => onSaveMine(meal, mine)} className={primary}>Enregistrer</button>
            </div>
          )}

          {served && (
            <button type="button" disabled={busy} onClick={() => onUnserve(meal)} className="flex min-h-[52px] items-center justify-center gap-2 rounded-full text-[15px] font-semibold text-ink dark:text-white">
              <Undo2 size={18} aria-hidden="true" /> Annuler le service
            </button>
          )}
          {!served && (
            <button type="button" disabled={busy} onClick={() => onRemove(meal)} className="flex min-h-[52px] items-center justify-center gap-2 rounded-full text-[15px] font-semibold text-red-700 dark:text-red-400">
              <Trash2 size={18} aria-hidden="true" /> Retirer du planning du foyer
            </button>
          )}
        </div>
      )}
    </BottomSheet>
  );
}
