import { useEffect, useState } from "react";
import { View, Text, Pressable, StyleSheet } from "react-native";
import * as Crypto from "expo-crypto";
import { apiRequest, apiUrl } from "../../lib/api";
import { mealAtHour, portionsText, prepState, prepSummary, type MealPrep } from "../../lib/meal-prep";
import { UseByBadge } from "../planning/PrepSheet";
import { colors } from "../../theme/colors";
import { fonts } from "../../theme/typography";

/**
 * Accueil : plats cuisinés en avance dont il reste des portions, avec « J'en mange une » (repas noté
 * tout de suite comme mangé, sans rien retirer du garde-manger). Se charge seul (identique à la PWA).
 */
export function PrepQuickList({ today, revision, onEaten, onManage }: {
  today: string;
  revision: number;
  onEaten: (message: string) => void;
  onManage: () => void;
}) {
  const [preps, setPreps] = useState<MealPrep[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<{ id: number; text: string } | null>(null);
  // Identifiant de chaque « J'en mange une » en cours : renvoyé tel quel après une coupure (pas de doublon)
  const [requests, setRequests] = useState<Record<number, string>>({});

  useEffect(() => {
    let active = true;
    apiRequest(apiUrl(`/api/meal-preps?today=${today}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((list) => { if (active) setPreps(Array.isArray(list) ? list : null); })
      .catch(() => { if (active) setPreps(null); });
    return () => { active = false; };
  }, [revision, today]);

  if (!preps?.length) return null;

  const eat = async (prep: MealPrep) => {
    const portions = Math.min(1, prep.available);
    const requestId = requests[prep.id] ?? Crypto.randomUUID();
    setRequests((current) => ({ ...current, [prep.id]: requestId }));
    setBusy(prep.id);
    setError(null);
    try {
      const res = await apiRequest(apiUrl("/api/meal-plans"), {
        method: "POST",
        body: JSON.stringify({ prep_id: prep.id, date: today, meal_type: mealAtHour(new Date().getHours()), planned_portions: portions, eaten: true, request_id: requestId, today }),
      });
      const body = await res.json().catch(() => null);
      if (res.status >= 500) { setError({ id: prep.id, text: "Non enregistré, réessayez." }); return; }
      setRequests(({ [prep.id]: _done, ...rest }) => rest);
      if (!res.ok) { setError({ id: prep.id, text: body?.error ?? "Non enregistré." }); return; }
      onEaten(`${portionsText(portions)} de « ${prep.recipe_name} » ${portions > 1 ? "notées" : "notée"} : ${Math.round(prep.calories * portions)} kcal.`);
    } catch {
      setError({ id: prep.id, text: "Pas de connexion, réessayez." });
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={st.section}>
      <View style={st.header}>
        <Text style={st.title} accessibilityRole="header">Déjà cuisiné</Text>
        <Pressable onPress={onManage} hitSlop={8}><Text style={st.link}>Planning</Text></Pressable>
      </View>
      <View style={st.list}>
        {preps.map((prep, index) => {
          const canEat = prep.available > 0 && prepState(prep, today) !== "expired" && prep.storage === "frais" && prep.cooked_on <= today;
          return (
            <View key={prep.id} style={[st.row, index > 0 && st.rowBorder]}>
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={st.name} numberOfLines={2}>{prep.recipe_name}</Text>
                <Text style={st.meta}>{prepSummary(prep)} · {prep.calories} kcal la portion</Text>
                <UseByBadge prep={prep} today={today} />
                {error?.id === prep.id ? <Text style={st.error} accessibilityRole="alert">{error.text}</Text> : null}
              </View>
              {canEat ? (
                <Pressable onPress={() => eat(prep)} disabled={busy === prep.id} accessibilityRole="button" style={[st.eat, busy === prep.id && { opacity: 0.6 }]}>
                  <Text style={st.eatText}>{busy === prep.id ? "…" : prep.available >= 1 ? "J’en mange une" : `J’en mange ${prep.available.toLocaleString("fr-FR")}`}</Text>
                </Pressable>
              ) : (
                <Pressable onPress={onManage} accessibilityRole="button" style={st.manage}><Text style={st.manageText}>Gérer</Text></Pressable>
              )}
            </View>
          );
        })}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  section: { gap: 12 },
  header: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" },
  title: { fontFamily: fonts.displaySemibold, fontSize: 20, color: colors.ink },
  link: { fontFamily: fonts.semibold, fontSize: 13, color: colors.primary[500] },
  list: { backgroundColor: colors.white, borderRadius: 20, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.warm[100] },
  name: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  meta: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  error: { fontFamily: fonts.medium, fontSize: 12, color: colors.accent[700] },
  eat: { height: 40, borderRadius: 999, backgroundColor: colors.primary[500], paddingHorizontal: 14, justifyContent: "center" },
  eatText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.white },
  manage: { height: 40, borderRadius: 999, backgroundColor: colors.primary[100], paddingHorizontal: 14, justifyContent: "center" },
  manageText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.primary[700] },
});
