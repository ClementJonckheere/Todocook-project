import { View, Text, StyleSheet } from "react-native";
import { BottomSheet } from "../ui/BottomSheet";
import { ScanJournalForm } from "../scanner/ScanJournalForm";
import { hasNutrition } from "../../lib/food-journal";
import { colors } from "../../theme/colors";
import { fonts } from "../../theme/typography";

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
        <View style={{ gap: 12, paddingBottom: 8 }}>
          {(food.brand || food.calories !== null) && (
            <Text style={s.meta}>
              {[food.brand, food.calories !== null ? `${Math.round(food.calories)} kcal / 100 ${food.package_unit === "ml" ? "ml" : "g"}` : null].filter(Boolean).join(" · ")}
            </Text>
          )}
          <ScanJournalForm key={food.id} product={food} day={day} nutritionComplete={hasNutrition(food)} onDone={(message) => { onAdded(message); onClose(); }} />
        </View>
      )}
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  meta: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
});
