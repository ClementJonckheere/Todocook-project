import { useEffect, useState } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { apiRequest, apiUrl } from "../../lib/api";
import { hasNutrition } from "../../lib/food-journal";
import { eatNowEmpty, eatNowIntro, eatNowReason, type EatNowResponse, type EatNowSuggestion } from "../../lib/eat-now-text";
import { BottomSheet } from "../ui/BottomSheet";
import { ScanJournalForm } from "../scanner/ScanJournalForm";
import { colors } from "../../theme/colors";
import { fonts, numeric } from "../../theme/typography";

/**
 * « Que puis-je manger maintenant ? » : ce qui reste de la journée, puis les aliments du garde-manger
 * que l'on mange d'habitude (portion qui tient dans la part visée) et, pour un repas, des recettes
 * faisables sans rien acheter. Un aliment s'ajoute au journal avec le formulaire habituel, prérempli.
 */
export function EatNowSheet({ open, today, onClose, onAdded, onOpenRecipe, onMoreIdeas }: {
  open: boolean;
  today: string;
  onClose: () => void;
  onAdded: (message: string) => void;
  onOpenRecipe: (recipeId: number, portions: number) => void;
  onMoreIdeas: () => void;
}) {
  return (
    <BottomSheet open={open} title="Que puis-je manger maintenant ?" onClose={onClose}>
      {open && (
        <EatNow today={today} onAdded={(message) => { onAdded(message); onClose(); }}
          onOpenRecipe={(id, portions) => { onClose(); onOpenRecipe(id, portions); }}
          onMoreIdeas={() => { onClose(); onMoreIdeas(); }} />
      )}
    </BottomSheet>
  );
}

function EatNow({ today, onAdded, onOpenRecipe, onMoreIdeas }: {
  today: string;
  onAdded: (message: string) => void;
  onOpenRecipe: (id: number, portions: number) => void;
  onMoreIdeas: () => void;
}) {
  const [state, setState] = useState<{ attempt: number; data: EatNowResponse | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [chosen, setChosen] = useState<EatNowSuggestion | null>(null);

  useEffect(() => {
    let active = true;
    const hour = new Date().getHours();
    apiRequest(apiUrl(`/api/eat-now?today=${today}&hour=${hour}`))
      .then(async (res) => {
        const data = res.ok ? await res.json().catch(() => null) : null;
        if (active) setState({ attempt, data: data && Array.isArray(data.foods) ? data : null });
      })
      .catch(() => { if (active) setState({ attempt, data: null }); });
    return () => { active = false; };
  }, [today, attempt]);

  const loading = state?.attempt !== attempt;
  const data = loading ? null : state?.data ?? null;

  if (chosen && data) {
    return (
      <View style={{ gap: 12, paddingBottom: 8 }}>
        <Pressable onPress={() => setChosen(null)} accessibilityRole="button" style={s.back} hitSlop={6}>
          <Ionicons name="chevron-back" size={18} color={colors.primary[700]} />
          <Text style={s.backText}>Autres idées</Text>
        </Pressable>
        <Text style={s.chosen}>{chosen.name}{chosen.brand ? <Text style={s.muted}> · {chosen.brand}</Text> : null}</Text>
        <ScanJournalForm key={chosen.ingredient_id} day={today} initialAmount={chosen.amount} initialMeal={data.moment}
          product={{ id: chosen.ingredient_id, name: chosen.name, calories: chosen.calories, package_unit: chosen.package_unit }}
          nutritionComplete={hasNutrition(chosen)} onDone={onAdded} />
      </View>
    );
  }

  if (loading) return <Text accessibilityLiveRegion="polite" style={[s.muted, { textAlign: "center", paddingVertical: 24 }]}>Recherche dans votre garde-manger…</Text>;
  if (!data) {
    return (
      <View style={s.error} accessibilityRole="alert">
        <Text style={s.errorText}>Idées indisponibles pour le moment.</Text>
        <Pressable onPress={() => setAttempt((n) => n + 1)} accessibilityRole="button" hitSlop={8}>
          <Text style={[s.errorText, { fontFamily: fonts.semibold, textDecorationLine: "underline" }]}>Réessayer</Text>
        </Pressable>
      </View>
    );
  }

  const empty = eatNowEmpty(data);
  return (
    <View style={{ gap: 16, paddingBottom: 8 }}>
      <Text style={s.intro}>{eatNowIntro(data)}</Text>

      {data.foods.length > 0 ? (
        <View style={{ gap: 8 }}>
          <Text style={s.title} accessibilityRole="header">Déjà chez vous</Text>
          <View style={s.list}>
            {data.foods.map((food, index) => {
              const reason = eatNowReason(food);
              return (
                <Pressable key={food.ingredient_id} onPress={() => setChosen(food)} accessibilityRole="button" style={[s.row, index > 0 && s.rowBorder]}>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text numberOfLines={1} style={s.name}>{food.name}</Text>
                    <Text style={[s.meta, numeric]}>{food.amount.toLocaleString("fr-FR")} {food.unit} · {food.kcal} kcal · {food.protein_g.toLocaleString("fr-FR")} g de protéines</Text>
                    {reason ? <Text style={[s.badge, food.expiring && s.badgeSoon]}>{reason}</Text> : null}
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : empty ? (
        <Text style={s.empty}>{empty}</Text>
      ) : null}

      {data.recipes.length > 0 && (
        <View style={{ gap: 8 }}>
          <Text style={s.title} accessibilityRole="header">À cuisiner sans rien acheter</Text>
          <View style={s.list}>
            {data.recipes.map((recipe, index) => (
              <Pressable key={recipe.id} onPress={() => onOpenRecipe(recipe.id, recipe.portions)} accessibilityRole="button" style={[s.row, index > 0 && s.rowBorder]}>
                <Ionicons name="restaurant-outline" size={20} color={colors.primary[500]} />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text numberOfLines={1} style={s.name}>{recipe.name}</Text>
                  <Text style={[s.meta, numeric]}>
                    {recipe.portions.toLocaleString("fr-FR")} portion{recipe.portions > 1 ? "s" : ""} · {recipe.kcal} kcal{recipe.minutes ? ` · ${recipe.minutes} min` : ""}
                  </Text>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Pressable>
            ))}
          </View>
        </View>
      )}

      <Pressable onPress={onMoreIdeas} accessibilityRole="link" style={{ alignSelf: "center", minHeight: 44, justifyContent: "center" }}>
        <Text style={s.link}>Plus d’idées de recettes</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  intro: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.muted },
  title: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  list: { backgroundColor: colors.white, borderRadius: 20, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 60, paddingHorizontal: 16, paddingVertical: 10 },
  rowBorder: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.warm[100] },
  name: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  meta: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  muted: { fontFamily: fonts.regular, fontSize: 14, color: colors.muted },
  badge: { alignSelf: "flex-start", fontFamily: fonts.semibold, fontSize: 12, color: colors.muted, backgroundColor: colors.warm[50], borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: "hidden" },
  badgeSoon: { color: colors.accent[700], backgroundColor: colors.accent[100] },
  empty: { fontFamily: fonts.regular, fontSize: 14, color: colors.muted, backgroundColor: colors.white, borderRadius: 16, padding: 12, overflow: "hidden" },
  error: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 16, backgroundColor: "#fef2f2", padding: 12 },
  errorText: { flex: 1, fontFamily: fonts.regular, fontSize: 14, color: "#991b1b" },
  back: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", minHeight: 44 },
  backText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.primary[700] },
  chosen: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  link: { fontFamily: fonts.semibold, fontSize: 14, color: colors.primary[700] },
});
