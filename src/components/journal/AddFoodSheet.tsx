"use client";

import { BottomSheet } from "@/components/ui/BottomSheet";
import { ScanJournalForm } from "@/components/scanner/ScanJournalForm";
import { hasNutrition } from "@/lib/open-food-facts";

export interface JournalFood {
  id: number;
  name: string;
  brand: string | null;
  calories: number | null;
  protein: number | null;
  carbs: number | null;
  fat: number | null;
  /** « ml » : produit vendu en ml (boisson), valeurs pour 100 ml */
  package_unit?: string | null;
}

/** Ajout d'un aliment au journal : même formulaire que le scanner « Au journal ». */
export function AddFoodSheet({ food, day, onClose, onAdded }: {
  food: JournalFood | null;
  day: string;
  onClose: () => void;
  onAdded: (message: string) => void;
}) {
  return (
    <BottomSheet open={food !== null} title={food?.name ?? "Aliment"} onClose={onClose}>
      {food && (
        <div className="flex flex-col gap-3 pb-2 text-ink dark:text-white">
          {(food.brand || food.calories !== null) && (
            <span className="text-[13px] text-muted dark:text-gray-400">
              {[food.brand, food.calories !== null ? `${Math.round(food.calories)} kcal / 100 ${food.package_unit === "ml" ? "ml" : "g"}` : null].filter(Boolean).join(" · ")}
            </span>
          )}
          <ScanJournalForm key={food.id} product={food} day={day} nutritionComplete={hasNutrition(food)} onDone={(message) => { onAdded(message); onClose(); }} />
        </div>
      )}
    </BottomSheet>
  );
}
