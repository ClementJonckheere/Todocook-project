import { useEffect, useState } from "react";
import { View, Text, StyleSheet, ActivityIndicator } from "react-native";
import { apiRequest, apiUrl } from "../lib/api";
import { unitLabel } from "../lib/units";
import { BottomSheet } from "./ui/BottomSheet";
import { colors } from "../theme/colors";
import { fonts, numeric } from "../theme/typography";

interface RecipeDetail {
  id: number;
  name: string;
  description: string | null;
  instructions: string | null;
  servings: number;
  calories: number;
  prep_time: number | null;
  cook_time: number | null;
  ingredients: { id: number; name: string; quantity: number; unit: string | null }[];
}

/** Fiche recette en panneau : ingrédients (pour les portions voulues) et préparation. */
export function RecipeSheet({ recipeId, portions = 1, onClose }: { recipeId: number | null; portions?: number; onClose: () => void }) {
  const [loaded, setLoaded] = useState<{ id: number; recipe: RecipeDetail | null } | null>(null);

  useEffect(() => {
    if (recipeId === null) return;
    let active = true;
    apiRequest(apiUrl(`/api/recipes/${recipeId}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((recipe) => { if (active) setLoaded({ id: recipeId, recipe }); })
      .catch(() => { if (active) setLoaded({ id: recipeId, recipe: null }); });
    return () => { active = false; };
  }, [recipeId]);

  const current = loaded && loaded.id === recipeId ? loaded : null;
  const recipe = current?.recipe ?? null;
  const ratio = recipe ? portions / Math.max(recipe.servings || 1, 1) : 1;
  const minutes = recipe ? (recipe.prep_time ?? 0) + (recipe.cook_time ?? 0) : 0;
  const amount = (value: number) => (Math.round(value * ratio * 10) / 10).toLocaleString("fr-FR");

  return (
    <BottomSheet open={recipeId !== null} title={recipe?.name ?? "Recette"} onClose={onClose}>
      {!current ? (
        <ActivityIndicator color={colors.primary[500]} style={{ marginVertical: 24 }} />
      ) : !recipe ? (
        <Text style={s.muted}>Recette introuvable.</Text>
      ) : (
        <View style={{ gap: 18, paddingBottom: 8 }}>
          <View style={s.chips}>
            <Text style={s.chip}>{portions.toLocaleString("fr-FR")} portion{portions > 1 ? "s" : ""}</Text>
            {minutes > 0 && <Text style={s.chip}>{minutes} min</Text>}
            <Text style={[s.chip, numeric]}>{Math.round((recipe.calories / Math.max(recipe.servings || 1, 1)) * portions)} kcal</Text>
          </View>
          {recipe.description ? <Text style={s.description}>{recipe.description}</Text> : null}
          <View style={{ gap: 8 }}>
            <Text style={s.section}>Ingrédients</Text>
            <View style={s.list}>
              {recipe.ingredients.map((ingredient, index) => (
                <View key={ingredient.id} style={[s.row, index > 0 && s.rowBorder]}>
                  <Text style={s.rowText}>{ingredient.name}</Text>
                  <Text style={[s.rowAmount, numeric]}>{amount(ingredient.quantity)} {unitLabel(ingredient.unit, ingredient.quantity * ratio)}</Text>
                </View>
              ))}
            </View>
          </View>
          <View style={{ gap: 8 }}>
            <Text style={s.section}>Préparation</Text>
            <Text style={s.steps}>{recipe.instructions || "Préparation à compléter."}</Text>
          </View>
        </View>
      )}
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  muted: { fontFamily: fonts.regular, fontSize: 14, color: colors.muted, paddingVertical: 16 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { fontFamily: fonts.medium, fontSize: 13, color: colors.muted, backgroundColor: colors.warm[50], borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, overflow: "hidden" },
  description: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 22, color: colors.muted },
  section: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  list: { backgroundColor: colors.warm[50], borderRadius: 18 },
  row: { flexDirection: "row", justifyContent: "space-between", gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.warm[100] },
  rowText: { fontFamily: fonts.regular, fontSize: 15, color: colors.ink, flex: 1 },
  rowAmount: { fontFamily: fonts.regular, fontSize: 15, color: colors.muted },
  steps: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 23, color: colors.ink },
});
