import { useEffect, useState } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { apiRequest, apiUrl } from "../../lib/api";
import { pantryNotice } from "../../lib/pantry-notice";
import { readAdaptDay, writeAdaptDay } from "../../lib/adapt-day";
import { adaptParams, dinnerTargetShort, type DinnerTargetInfo } from "../../lib/dinner-target";
import { colors } from "../../theme/colors";
import { fonts } from "../../theme/typography";

export interface DinnerPlan {
  id: number;
  recipe_id: number;
  recipe_name: string;
  calories: number; // par portion
  planned_portions: number;
  consumed_portions: number;
  prep_time: number | null;
  cook_time: number | null;
}

interface Suggestion {
  id: number;
  name: string;
  calories: number;
  servings: number;
  prep_time: number | null;
  cook_time: number | null;
  suggested_portions: number;
  expiring_ingredient_names?: string[];
}

const portionsLabel = (value: number) => `${value.toLocaleString("fr-FR")} portion${value > 1 ? "s" : ""}`;
const minutesLabel = (prep: number | null, cook: number | null) => {
  const total = (prep ?? 0) + (cook ?? 0);
  return total > 0 ? ` · ${total} min` : "";
};

function Button({ label, onPress, primary, disabled, flex }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean; flex?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      style={({ pressed }) => [primary ? s.primary : s.secondary, flex && { flex: 1 }, disabled && { opacity: 0.6 }, pressed && { transform: [{ scale: 0.98 }] }]}
    >
      <Text style={primary ? s.primaryText : s.secondaryText} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

/**
 * Carte « Ce soir » : aucun dîner → suggestion tirée du stock prévue en un appui ; dîner prévu →
 * « Voir la recette » et « J'ai mangé » ; dîner mangé → « Mangé · 1 portion » et « Ajuster ».
 * « J'ai mangé » s'affiche aussitôt, avant la réponse du serveur.
 */
export function TonightCard({ dinner, today, loading, onChanged, onOpenRecipe }: {
  dinner: DinnerPlan | null;
  today: string;
  loading: boolean;
  onChanged: () => void;
  onOpenRecipe: (recipeId: number, portions: number) => void;
}) {
  const router = useRouter();
  const [optimistic, setOptimistic] = useState<{ id: number; portions: number } | null>(null);
  const [adjusting, setAdjusting] = useState<{ id: number; portions: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [suggestion, setSuggestion] = useState<{ day: string; adapt: boolean; recipe: Suggestion | null; target: DinnerTargetInfo | null } | null>(null);
  // « Adapter à ma journée » : proposé quand des repas sont déjà notés, retenu pour la journée
  const [adapt, setAdapt] = useState(() => ({ day: today, on: readAdaptDay(today) }));
  const adaptOn = adapt.day === today ? adapt.on : readAdaptDay(today);
  const toggleAdapt = () => {
    Haptics.selectionAsync().catch(() => undefined);
    writeAdaptDay(today, !adaptOn);
    setAdapt({ day: today, on: !adaptOn });
  };

  const consumed = dinner ? (optimistic?.id === dinner.id ? optimistic.portions : dinner.consumed_portions) : 0;
  const editing = dinner && adjusting?.id === dinner.id ? adjusting : null;

  useEffect(() => {
    if (loading || dinner) return;
    let active = true;
    const params = new URLSearchParams({ personalize: "dinner", maxMissing: "0", today, ...adaptParams(adaptOn, new Date()) });
    apiRequest(apiUrl(`/api/suggestions?${params}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (active) setSuggestion({ day: today, adapt: adaptOn, recipe: data?.recipes?.[0] ?? null, target: data?.dinner_target ?? null }); })
      .catch(() => { if (active) setSuggestion({ day: today, adapt: adaptOn, recipe: null, target: null }); });
    return () => { active = false; };
  }, [loading, dinner, today, adaptOn]);

  const saveConsumption = async (portions: number) => {
    if (!dinner) return;
    const previous = consumed;
    setOptimistic({ id: dinner.id, portions });
    setAdjusting(null);
    setBusy(true);
    setNotice("");
    if (portions > 0) Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    try {
      const res = await apiRequest(apiUrl("/api/meal-plans"), { method: "PATCH", body: JSON.stringify({ id: dinner.id, portions }) });
      if (!res.ok) throw new Error();
      setNotice(pantryNotice(portions, (await res.json().catch(() => ({}))).pantry));
      onChanged();
    } catch {
      setOptimistic({ id: dinner.id, portions: previous });
      setNotice("Le repas n'a pas pu être enregistré. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  const planSuggestion = async (recipe: Suggestion) => {
    setBusy(true);
    setNotice("");
    try {
      const res = await apiRequest(apiUrl("/api/meal-plans"), {
        method: "POST",
        body: JSON.stringify({ recipe_id: recipe.id, date: today, meal_type: "diner", planned_portions: recipe.suggested_portions || 1 }),
      });
      if (!res.ok) throw new Error();
      onChanged();
    } catch {
      setNotice("Le dîner n'a pas pu être prévu. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  if (loading || (!dinner && (suggestion?.day !== today || suggestion.adapt !== adaptOn))) {
    return <View style={[s.card, { height: 188, opacity: 0.6 }]} accessibilityLabel="Chargement du dîner" />;
  }
  const status = notice ? <Text style={s.notice} accessibilityLiveRegion="polite">{notice}</Text> : null;

  if (!dinner) {
    const recipe = suggestion?.recipe ?? null;
    const perPortion = recipe ? recipe.calories / Math.max(recipe.servings || 1, 1) : 0;
    const planLabel = recipe && recipe.name.length <= 14 ? `Prévoir « ${recipe.name} »` : "Prévoir ce dîner";
    return (
      <View style={s.card}>
        <View style={{ gap: 4 }}>
          <Text style={s.overline}>Rien de prévu pour le dîner</Text>
          <Text style={s.headline}>{recipe ? "Une idée avec ce que vous avez" : "Qu'est-ce qu'on mange ?"}</Text>
        </View>
        {recipe && (
          <Pressable onPress={() => onOpenRecipe(recipe.id, recipe.suggested_portions || 1)} style={s.suggestion} accessibilityRole="button">
            <View style={s.thumb} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={s.name}>{recipe.name}</Text>
              <Text style={s.meta}>
                {portionsLabel(recipe.suggested_portions || 1)} · {Math.round(perPortion * (recipe.suggested_portions || 1))} kcal{minutesLabel(recipe.prep_time, recipe.cook_time)}
              </Text>
              {(recipe.expiring_ingredient_names?.length ?? 0) > 0 && (
                <Text style={s.expiring}>Utilise : {recipe.expiring_ingredient_names!.join(", ")}, à finir bientôt</Text>
              )}
            </View>
          </Pressable>
        )}
        {suggestion?.target?.can_adapt ? (
          <View style={s.adaptRow}>
            <Text style={[s.meta, { flex: 1, fontSize: 12 }]}>{dinnerTargetShort(suggestion.target)}</Text>
            <Pressable onPress={toggleAdapt} accessibilityRole="button" accessibilityState={{ selected: adaptOn }} aria-pressed={adaptOn} style={[s.adapt, adaptOn && s.adaptOn]}>
              {adaptOn ? <Ionicons name="checkmark" size={14} color={colors.primary[700]} /> : null}
              <Text style={s.adaptText}>Adapter à ma journée</Text>
            </Pressable>
          </View>
        ) : null}
        <View style={s.actions}>
          {recipe ? (
            <>
              <Button primary flex label={planLabel} disabled={busy} onPress={() => planSuggestion(recipe)} />
              <Button label="Autres idées" onPress={() => router.push("/suggestions-recettes")} />
            </>
          ) : (
            <Button primary flex label="Trouver mon dîner" onPress={() => router.push("/suggestions-recettes")} />
          )}
        </View>
        {status}
      </View>
    );
  }

  const kcal = (portions: number) => Math.round(dinner.calories * portions);

  if (consumed > 0) {
    return (
      <View style={s.card}>
        <View style={s.eatenRow}>
          <View style={s.check}><Ionicons name="checkmark" size={22} color={colors.primary[500]} /></View>
          <Pressable style={{ flex: 1, gap: 2 }} onPress={() => onOpenRecipe(dinner.recipe_id, consumed)} accessibilityRole="button">
            <Text style={s.eatenTitle}>Mangé · {portionsLabel(consumed)}</Text>
            <Text style={s.meta} numberOfLines={1}>{dinner.recipe_name} · {kcal(consumed)} kcal</Text>
          </Pressable>
          {!editing && <Button label="Ajuster" disabled={busy} onPress={() => setAdjusting({ id: dinner.id, portions: consumed })} />}
        </View>
        {editing && (
          <View style={s.adjust}>
            <View style={s.adjustRow}>
              <Text style={s.adjustLabel}>Portions mangées</Text>
              <View style={s.stepper}>
                <Pressable accessibilityLabel="Une demi-portion de moins" onPress={() => setAdjusting({ id: dinner.id, portions: Math.max(0.5, editing.portions - 0.5) })} style={s.stepButton}><Ionicons name="remove" size={16} color={colors.ink} /></Pressable>
                <Text style={s.stepValue}>{editing.portions.toLocaleString("fr-FR")}</Text>
                <Pressable accessibilityLabel="Une demi-portion de plus" onPress={() => setAdjusting({ id: dinner.id, portions: Math.min(20, editing.portions + 0.5) })} style={s.stepButton}><Ionicons name="add" size={16} color={colors.ink} /></Pressable>
              </View>
              <Pressable onPress={() => saveConsumption(editing.portions)} style={s.ok} accessibilityRole="button"><Text style={s.okText}>OK</Text></Pressable>
            </View>
            <Pressable onPress={() => saveConsumption(0)} accessibilityRole="button" hitSlop={6}>
              <Text style={s.link}>Je ne l'ai finalement pas mangé</Text>
            </Pressable>
          </View>
        )}
        {status}
      </View>
    );
  }

  return (
    <View style={s.card}>
      <View style={s.plannedHeader}>
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={s.plannedName}>{dinner.recipe_name}</Text>
          <Text style={s.meta}>{portionsLabel(dinner.planned_portions)} · {kcal(dinner.planned_portions)} kcal{minutesLabel(dinner.prep_time, dinner.cook_time)}</Text>
        </View>
        <Text style={s.badge}>Dîner</Text>
      </View>
      <View style={s.actions}>
        <Button primary flex label="Voir la recette" onPress={() => onOpenRecipe(dinner.recipe_id, dinner.planned_portions)} />
        <Button label="J'ai mangé" disabled={busy} onPress={() => saveConsumption(dinner.planned_portions)} />
      </View>
      {status}
    </View>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: colors.white, borderRadius: 24, padding: 16, gap: 14 },
  overline: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  headline: { fontFamily: fonts.displaySemibold, fontSize: 19, color: colors.ink },
  suggestion: { flexDirection: "row", alignItems: "center", gap: 12, padding: 10, borderRadius: 18, backgroundColor: colors.warm[50] },
  thumb: { width: 56, height: 56, borderRadius: 14, backgroundColor: colors.primary[100] },
  name: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  meta: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  expiring: { alignSelf: "flex-start", fontFamily: fonts.semibold, fontSize: 12, color: colors.accent[700], backgroundColor: colors.accent[100], borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2, overflow: "hidden" },
  actions: { flexDirection: "row", gap: 10 },
  adaptRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  adapt: { height: 36, borderRadius: 999, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: colors.warm[50], borderWidth: 1.5, borderColor: colors.warm[300] },
  adaptOn: { backgroundColor: colors.primary[100], borderColor: colors.primary[500] },
  adaptText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.ink },
  primary: { height: 48, borderRadius: 999, backgroundColor: colors.primary[500], alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  primaryText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.white },
  secondary: { height: 48, borderRadius: 999, borderWidth: 1.5, borderColor: colors.warm[400], backgroundColor: colors.white, alignItems: "center", justifyContent: "center", paddingHorizontal: 16 },
  secondaryText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  notice: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  eatenRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  check: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.primary[100], alignItems: "center", justifyContent: "center" },
  eatenTitle: { fontFamily: fonts.semibold, fontSize: 16, color: colors.ink },
  adjust: { gap: 8, backgroundColor: colors.warm[50], borderRadius: 18, padding: 10, paddingLeft: 14 },
  adjustRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 },
  adjustLabel: { fontFamily: fonts.medium, fontSize: 14, color: colors.ink },
  stepper: { flexDirection: "row", alignItems: "center", gap: 4 },
  stepButton: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  stepValue: { minWidth: 36, textAlign: "center", fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  ok: { height: 36, borderRadius: 999, backgroundColor: colors.primary[500], paddingHorizontal: 14, justifyContent: "center" },
  okText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.white },
  link: { fontFamily: fonts.medium, fontSize: 13, color: colors.muted, textDecorationLine: "underline" },
  plannedHeader: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  plannedName: { fontFamily: fonts.semibold, fontSize: 17, color: colors.ink },
  badge: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary[700], backgroundColor: colors.primary[100], borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5, overflow: "hidden" },
});
