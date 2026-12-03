import { useState } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BottomSheet } from "../ui/BottomSheet";
import { colors } from "../../theme/colors";
import { fonts, numeric } from "../../theme/typography";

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

/** Options d'un repas planifié : recette, portions mangées (0 = non mangé), retrait du planning. */
export function MealActionsSheet({ meal, canEat, onClose, onOpenRecipe, onSavePortions, onRemove }: {
  meal: PlannedMeal | null;
  canEat: boolean;
  onClose: () => void;
  onOpenRecipe: (meal: PlannedMeal) => void;
  onSavePortions: (meal: PlannedMeal, portions: number) => void;
  onRemove: (meal: PlannedMeal) => void;
}) {
  const [draft, setDraft] = useState<{ id: number; portions: number } | null>(null);
  const portions = meal && draft?.id === meal.id ? draft.portions : (meal?.consumed_portions || meal?.planned_portions || 1);
  const step = (delta: number) => meal && setDraft({ id: meal.id, portions: Math.min(20, Math.max(0, portions + delta)) });

  return (
    <BottomSheet open={meal !== null} title={meal?.recipe_name ?? "Repas"} onClose={onClose}>
      {meal && (
        <View style={{ gap: 12, paddingBottom: 8 }}>
          <Pressable onPress={() => onOpenRecipe(meal)} style={s.option} accessibilityRole="button">
            <Ionicons name="book-outline" size={20} color={colors.primary[500]} />
            <Text style={s.optionText}>Voir la recette</Text>
          </Pressable>
          {canEat && (
            <View style={s.box}>
              <View style={s.row}>
                <Text style={s.label}>Portions mangées</Text>
                <View style={s.stepper}>
                  <Pressable accessibilityLabel="Une demi-portion de moins" onPress={() => step(-0.5)} style={s.stepButton}><Ionicons name="remove" size={16} color={colors.ink} /></Pressable>
                  <Text style={[s.stepValue, numeric]}>{portions.toLocaleString("fr-FR")}</Text>
                  <Pressable accessibilityLabel="Une demi-portion de plus" onPress={() => step(0.5)} style={s.stepButton}><Ionicons name="add" size={16} color={colors.ink} /></Pressable>
                </View>
              </View>
              <Text style={s.hint}>
                {portions === 0 ? "Repas non mangé : rien n'est compté ni retiré du garde-manger." : `${Math.round(meal.calories * portions)} kcal`} · prévu : {meal.planned_portions.toLocaleString("fr-FR")}
              </Text>
              <Pressable onPress={() => onSavePortions(meal, portions)} style={s.primary} accessibilityRole="button">
                <Text style={s.primaryText}>{portions === 0 ? "Marquer comme non mangé" : "Enregistrer"}</Text>
              </Pressable>
            </View>
          )}
          {meal.consumed_portions === 0 && (
            <Pressable onPress={() => onRemove(meal)} style={s.remove} accessibilityRole="button">
              <Ionicons name="trash-outline" size={18} color={colors.red[600]} />
              <Text style={s.removeText}>Retirer du planning</Text>
            </Pressable>
          )}
        </View>
      )}
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  option: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: colors.warm[50], borderRadius: 18, paddingHorizontal: 16 },
  optionText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  box: { gap: 12, backgroundColor: colors.warm[50], borderRadius: 18, padding: 16 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  label: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  stepper: { flexDirection: "row", alignItems: "center", gap: 4 },
  stepButton: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  stepValue: { minWidth: 40, textAlign: "center", fontFamily: fonts.semibold, fontSize: 18, color: colors.ink },
  hint: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  primary: { height: 48, borderRadius: 999, backgroundColor: colors.primary[500], alignItems: "center", justifyContent: "center" },
  primaryText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.white },
  remove: { minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  removeText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.red[600] },
});
