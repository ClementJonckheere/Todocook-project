import { useState } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { BottomSheet } from "../ui/BottomSheet";
import type { PrepStorage } from "../../lib/meal-prep";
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
  prep_id?: number | null;
}

/** Options d'un repas planifié : recette, portions mangées (0 = non mangé), retrait du planning. */
export function MealActionsSheet({ meal, canEat, onClose, onOpenRecipe, onSavePortions, onRemove, onCookMore }: {
  meal: PlannedMeal | null;
  canEat: boolean;
  onClose: () => void;
  onOpenRecipe: (meal: PlannedMeal) => void;
  onSavePortions: (meal: PlannedMeal, portions: number) => void;
  onRemove: (meal: PlannedMeal) => void;
  /** « J'ai cuisiné plus » : portions cuisinées en tout, le reste devient un plat préparé */
  onCookMore?: (meal: PlannedMeal, portions: number, storage: PrepStorage) => void;
}) {
  const [draft, setDraft] = useState<{ id: number; portions: number } | null>(null);
  const portions = meal && draft?.id === meal.id ? draft.portions : (meal?.consumed_portions || meal?.planned_portions || 1);
  const step = (delta: number) => meal && setDraft({ id: meal.id, portions: Math.min(20, Math.max(0, portions + delta)) });
  const served = meal?.consumed_portions || meal?.planned_portions || 1;
  const [cook, setCook] = useState<{ id: number; total: number; storage: PrepStorage; open: boolean } | null>(null);
  const cookDraft = meal && cook?.id === meal.id ? cook : { id: meal?.id ?? 0, total: served + 4, storage: "frais" as PrepStorage, open: false };
  const total = Math.max(cookDraft.total, served + 1);
  const setCookDraft = (patch: Partial<typeof cookDraft>) => setCook({ ...cookDraft, ...patch });
  const kept = total - served;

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
          {meal.prep_id ? (
            <View style={[s.box, { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 12 }]}>
              <Ionicons name="restaurant-outline" size={16} color={colors.primary[500]} />
              <Text style={[s.hint, { flex: 1 }]}>Servi depuis un plat préparé : ses ingrédients ont été retirés du garde-manger à la cuisson.</Text>
            </View>
          ) : canEat && onCookMore ? (
            <View style={s.box}>
              <Pressable onPress={() => setCookDraft({ open: !cookDraft.open })} accessibilityRole="button" accessibilityState={{ expanded: cookDraft.open }} style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <Ionicons name="restaurant-outline" size={20} color={colors.primary[500]} />
                <View style={{ flex: 1 }}>
                  <Text style={s.label}>J’ai cuisiné plus</Text>
                  <Text style={[s.hint, { fontSize: 12 }]}>Garder le reste pour d’autres repas</Text>
                </View>
                <Ionicons name={cookDraft.open ? "chevron-up" : "chevron-down"} size={18} color={colors.muted} />
              </Pressable>
              {cookDraft.open && (
                <>
                  <View style={s.row}>
                    <Text style={[s.hint, { color: colors.ink, fontSize: 14 }]}>Portions cuisinées en tout</Text>
                    <View style={s.stepper}>
                      <Pressable accessibilityLabel="Une portion cuisinée de moins" disabled={total <= served + 1} onPress={() => setCookDraft({ total: Math.max(served + 1, total - 1) })} style={[s.stepButton, total <= served + 1 && { opacity: 0.4 }]}><Ionicons name="remove" size={16} color={colors.ink} /></Pressable>
                      <Text style={[s.stepValue, numeric]}>{total.toLocaleString("fr-FR")}</Text>
                      <Pressable accessibilityLabel="Une portion cuisinée de plus" disabled={total >= 40} onPress={() => setCookDraft({ total: Math.min(40, total + 1) })} style={[s.stepButton, total >= 40 && { opacity: 0.4 }]}><Ionicons name="add" size={16} color={colors.ink} /></Pressable>
                    </View>
                  </View>
                  <View style={{ flexDirection: "row", gap: 6 }} accessibilityRole="radiogroup" accessibilityLabel="Conservation du reste">
                    {([["frais", "Au frais (3 jours)"], ["congelateur", "Au congélateur"]] as const).map(([value, label]) => {
                      const on = cookDraft.storage === value;
                      return (
                        <Pressable key={value} onPress={() => setCookDraft({ storage: value })} accessibilityRole="radio" accessibilityState={{ checked: on }}
                          style={[s.storage, on && { backgroundColor: colors.primary[500] }]}>
                          {value === "congelateur" && <Ionicons name="snow-outline" size={14} color={on ? colors.white : colors.ink} />}
                          <Text style={[s.storageText, on && { color: colors.white }]}>{label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Text style={s.hint}>
                    Les ingrédients des {total.toLocaleString("fr-FR")} portions sont retirés du garde-manger ; {kept.toLocaleString("fr-FR")} portion{kept > 1 ? "s" : ""} gardée{kept > 1 ? "s" : ""} pour plus tard.
                  </Text>
                  <Pressable onPress={() => onCookMore(meal, total, cookDraft.storage)} style={s.primary} accessibilityRole="button">
                    <Text style={s.primaryText}>Garder {kept.toLocaleString("fr-FR")} portion{kept > 1 ? "s" : ""}</Text>
                  </Pressable>
                </>
              )}
            </View>
          ) : null}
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
  storage: { flex: 1, height: 40, borderRadius: 999, backgroundColor: colors.white, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  storageText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.ink },
  removeText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.red[600] },
});
