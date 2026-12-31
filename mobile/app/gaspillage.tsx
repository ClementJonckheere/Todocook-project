import { useEffect, useRef, useState } from "react";
import { View, Text, Pressable, ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { apiRequest, apiUrl } from "../src/lib/api";
import { useToday } from "../src/lib/use-today";
import { quantityText, unitLabel } from "../src/lib/units";
import { shortDate } from "../src/lib/progress";
import {
  addDaysTo, foodAmountText, formatShare, formatWasteKcal, formatWeight, reasonLabel, wasteHeadline, wastePeriodStart,
  wasteTrendText, type WasteEntry, type WasteResponse,
} from "../src/lib/waste";
import { colors } from "../src/theme/colors";
import { fonts, numeric } from "../src/theme/typography";

const PERIODS = [4, 12] as const;
/** Produits listés avant « Voir tout » */
const FOODS_SHOWN = 5;

const unitText = (quantity: number, unit: string) => `${quantity.toLocaleString("fr-FR")} ${unitLabel(unit, quantity)}`;
const entryAmount = (entry: WasteEntry) =>
  entry.unit === "portion" ? `${entry.quantity.toLocaleString("fr-FR")} portion${entry.quantity > 1 ? "s" : ""}` : quantityText(entry.quantity, entry.unit);

/** Analyse du gaspillage (identique à la PWA) : bilan, à sauver, conseils, produits, motifs, derniers gestes. */
export default function WasteScreen() {
  const router = useRouter();
  const today = useToday();
  const [weeks, setWeeks] = useState<(typeof PERIODS)[number]>(4);
  const [data, setData] = useState<WasteResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [allFoods, setAllFoods] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  // Gestes en cours d'annulation ou déjà annulés : un second appui n'envoie rien (sinon « introuvable »)
  const undoing = useRef(new Set<number>());
  const [undone, setUndone] = useState<number[]>([]);

  useEffect(() => {
    let active = true;
    apiRequest(apiUrl(`/api/waste?today=${today}&weeks=${weeks}`))
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: WasteResponse) => { if (active) { setData(body); setFailed(false); } })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [today, weeks, revision]);

  const shownData = data?.today === today ? data : null;
  const current = shownData?.weeks_count === weeks;

  const undo = async (entry: WasteEntry) => {
    if (undoing.current.has(entry.id)) return;
    undoing.current.add(entry.id);
    setUndone((ids) => [...ids, entry.id]);
    const release = () => { undoing.current.delete(entry.id); setUndone((ids) => ids.filter((id) => id !== entry.id)); };
    setError("");
    try {
      const res = await apiRequest(apiUrl(`/api/waste?id=${entry.id}`), { method: "DELETE" });
      const body = await res.json().catch(() => null);
      if (!res.ok) { release(); setError(body?.error ?? "Non annulé. Réessayez."); return; }
      setNotice(body?.restored
        ? `${entry.name} : ${entryAmount(entry)} ${entry.source === "plat" ? "de nouveau disponibles" : "remis au garde-manger"}.`
        : `${entry.name} retiré de l’analyse (il n’a pas pu être remis au garde-manger).`);
      setRevision((n) => n + 1);
    } catch {
      release();
      setError("Pas de connexion : non annulé. Réessayez.");
    }
  };

  const start = shownData?.weeks[0]?.start ?? wastePeriodStart(today, weeks);
  const end = shownData?.weeks.at(-1)?.end ?? addDaysTo(start, weeks * 7 - 1);
  const maxWeek = Math.max(1, ...(shownData?.weeks.map((w) => w.grams) ?? [0]));
  const trend = shownData ? wasteTrendText(shownData) : null;
  const trendIcon = trend?.startsWith("En hausse") || trend?.startsWith("Plus jeté") ? "trending-up" : trend?.startsWith("En baisse") ? "trending-down" : "remove";
  const foods = shownData?.foods ?? [];
  const maxReason = Math.max(1, ...(shownData?.reasons.map((r) => r.count) ?? [0]));

  return (
    <SafeAreaView style={s.container} edges={["top"]}>
      <ScrollView contentContainerStyle={s.content}>
        <View style={s.header}>
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/garde-manger"))} accessibilityRole="button" accessibilityLabel="Retour" style={s.back}>
            <Ionicons name="arrow-back" size={20} color={colors.ink} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={s.title} accessibilityRole="header">Gaspillage</Text>
            <Text style={s.subtitle}>Du {shortDate(start)} au {shortDate(end < today ? end : today)}</Text>
          </View>
        </View>

        <View style={s.segment} accessibilityRole="radiogroup" accessibilityLabel="Période">
          {PERIODS.map((count) => (
            <Pressable key={count} onPress={() => setWeeks(count)} accessibilityRole="radio" accessibilityState={{ checked: weeks === count }}
              style={[s.segmentItem, weeks === count && s.segmentActive]}>
              <Text style={[s.segmentText, weeks === count && s.segmentTextActive]}>{count} semaines</Text>
            </Pressable>
          ))}
        </View>

        {(notice || error) ? (
          <Text style={error ? s.error : s.notice} accessibilityRole={error ? "alert" : undefined} accessibilityLiveRegion="polite">{error || notice}</Text>
        ) : null}

        {!shownData ? (
          failed ? (
            <View style={s.card}>
              <Text style={s.body}>Analyse indisponible pour le moment.</Text>
              <Pressable onPress={() => setRevision((n) => n + 1)} accessibilityRole="button" style={s.secondary}><Text style={s.secondaryText}>Réessayer</Text></Pressable>
            </View>
          ) : (
            [0, 1].map((i) => <View key={i} style={[s.card, { height: 128, opacity: 0.6 }]} />)
          )
        ) : (
          <View style={{ gap: 24, opacity: current ? 1 : 0.6 }}>
            <View style={s.hero} accessibilityLabel="Bilan">
              <Text style={s.heroTitle}>{wasteHeadline(shownData, shownData.weeks_count)}</Text>
              {shownData.household_cost && <Text style={s.heroText}>
                Gaspillage du foyer · {shownData.household_cost.priced
                  ? (shownData.household_cost.cents/100).toFixed(2).replace(".",",")+" € estimés"
                  : "Estimation indisponible"}
                {" · "+shownData.household_cost.priced+" geste(s) chiffré(s) depuis l’activation du suivi"}
                {shownData.household_cost.missing>0 && " · "+shownData.household_cost.missing+" sans prix complet"}
              </Text>}
              {shownData.totals.count > 0 && (
                <Text style={s.heroText}>
                  {formatWasteKcal(shownData.totals.calories)} perdues
                  {shownData.share !== null && shownData.eaten_calories > 0 ? ` · ${formatShare(shownData.share)} des calories de la période` : ""}
                  {shownData.totals.unweighed > 0 ? ` · ${shownData.totals.unweighed} sans poids connu` : ""}
                </Text>
              )}
              {trend && (
                <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                  <Ionicons name={trendIcon} size={16} color={colors.white} />
                  <Text style={[s.heroText, { flex: 1 }]}>{trend}</Text>
                </View>
              )}
              <View style={s.bars} accessibilityLabel="Poids jeté par semaine">
                {shownData.weeks.map((week) => (
                  <View key={week.start} style={s.barSlot} accessibilityLabel={`Semaine du ${shortDate(week.start)} : ${formatWeight(week.grams)}`}>
                    <View style={[s.bar, { height: `${Math.max(4, (week.grams / maxWeek) * 100)}%`, backgroundColor: week.grams > 0 ? colors.accent[300] : "rgba(255,255,255,0.15)" }]} />
                  </View>
                ))}
              </View>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={s.heroCaption}>{shortDate(shownData.weeks[0].start)}</Text>
                <Text style={s.heroCaption}>Cette semaine</Text>
              </View>
            </View>

            {shownData.at_risk.length > 0 && (
              <View style={{ gap: 12 }}>
                <Text style={s.sectionTitle} accessibilityRole="header">À sauver cette semaine</Text>
                <View style={s.list}>
                  {shownData.at_risk.map((risk, index) => (
                    <View key={risk.id} style={[s.row, index > 0 && s.rowBorder]}>
                      <View style={{ flex: 1 }}>
                        <Text style={s.rowTitle}>{risk.name}</Text>
                        <Text style={s.rowMeta}>
                          {quantityText(risk.quantity, risk.unit)} · {risk.expired ? `date passée le ${shortDate(risk.expires_at)}` : risk.expires_at === today ? "à consommer aujourd’hui" : `jusqu’au ${shortDate(risk.expires_at)}`}
                        </Text>
                      </View>
                      <Pressable onPress={() => router.push({ pathname: "/suggestions-recettes", params: { aliment: String(risk.ingredient_id) } })} accessibilityRole="link" style={s.pill}>
                        <Ionicons name="restaurant-outline" size={14} color={colors.primary[700]} />
                        <Text style={s.pillText}>Une recette</Text>
                      </Pressable>
                    </View>
                  ))}
                </View>
              </View>
            )}

            {shownData.tips.length > 0 && (
              <View style={{ gap: 12 }}>
                <Text style={s.sectionTitle} accessibilityRole="header">Conseils</Text>
                {shownData.tips.map((tip) => (
                  <View key={tip} style={s.tip}>
                    <Ionicons name="bulb-outline" size={18} color={colors.accent[500]} />
                    <Text style={[s.body, { flex: 1, lineHeight: 21 }]}>{tip}</Text>
                  </View>
                ))}
              </View>
            )}

            {shownData.totals.count === 0 ? (
              <View style={s.tip}>
                <Ionicons name="leaf-outline" size={20} color={colors.primary[500]} />
                <Text style={[s.body, { flex: 1, lineHeight: 21 }]}>Quand un aliment part à la poubelle, ouvrez-le dans le garde-manger et touchez « Jeter » : il sera compté ici, avec des conseils pour en jeter moins.</Text>
              </View>
            ) : (
              <>
                <View style={{ gap: 12 }}>
                  <Text style={s.sectionTitle} accessibilityRole="header">Les plus jetés</Text>
                  <View style={s.list}>
                    {(allFoods ? foods : foods.slice(0, FOODS_SHOWN)).map((food, index) => (
                      <View key={food.key} style={[s.row, index > 0 && s.rowBorder]}>
                        <View style={{ flex: 1 }}>
                          <Text style={s.rowTitle}>{food.name}</Text>
                          <Text style={s.rowMeta}>{food.count} fois · {reasonLabel(food.reason).toLowerCase()}{food.calories > 0 ? ` · ${formatWasteKcal(food.calories)}` : ""}</Text>
                        </View>
                        <Text style={[s.rowValue, numeric]}>{foodAmountText(food, unitText)}</Text>
                      </View>
                    ))}
                  </View>
                  {foods.length > FOODS_SHOWN && !allFoods && (
                    <Pressable onPress={() => setAllFoods(true)} accessibilityRole="button"><Text style={s.link}>Voir les {foods.length} produits</Text></Pressable>
                  )}
                </View>

                <View style={{ gap: 12 }}>
                  <Text style={s.sectionTitle} accessibilityRole="header">Pourquoi</Text>
                  <View style={[s.card, { gap: 12 }]}>
                    {shownData.reasons.map((r) => (
                      <View key={r.reason} style={{ gap: 6 }}>
                        <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                          <Text style={s.rowTitle}>{reasonLabel(r.reason)}</Text>
                          <Text style={[s.rowMeta, numeric]}>{r.count} fois{r.grams > 0 ? ` · ${formatWeight(r.grams)}` : ""}</Text>
                        </View>
                        <View style={s.track}><View style={[s.fill, { width: `${(r.count / maxReason) * 100}%` }]} /></View>
                      </View>
                    ))}
                  </View>
                </View>

                <View style={{ gap: 12 }}>
                  <Text style={s.sectionTitle} accessibilityRole="header">Derniers gestes</Text>
                  <View style={s.list}>
                    {shownData.recent.map((entry, index) => (
                      <View key={entry.id} style={[s.row, index > 0 && s.rowBorder]}>
                        <View style={{ flex: 1 }}>
                          <Text style={s.rowTitle}>{entry.name}</Text>
                          <Text style={s.rowMeta}>{shortDate(entry.date)} · {entryAmount(entry)} · {reasonLabel(entry.reason).toLowerCase()}</Text>
                        </View>
                        <Pressable disabled={undone.includes(entry.id)} onPress={() => undo(entry)} accessibilityRole="button" accessibilityState={{ disabled: undone.includes(entry.id) }} accessibilityLabel={`Annuler : ${entry.name} du ${shortDate(entry.date)}`} style={[s.undo, undone.includes(entry.id) && { opacity: 0.5 }]}>
                          <Ionicons name="arrow-undo-outline" size={14} color={colors.muted} />
                          <Text style={s.undoText}>Annuler</Text>
                        </Pressable>
                      </View>
                    ))}
                  </View>
                </View>
              </>
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.warm[50] },
  content: { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 48, gap: 16 },
  header: { flexDirection: "row", alignItems: "center", gap: 12 },
  back: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  title: { fontFamily: fonts.display, fontSize: 26, color: colors.ink, letterSpacing: -0.5 },
  subtitle: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  segment: { flexDirection: "row", gap: 4, backgroundColor: colors.warm[100], borderRadius: 999, padding: 4 },
  segmentItem: { flex: 1, height: 36, borderRadius: 999, alignItems: "center", justifyContent: "center" },
  segmentActive: { backgroundColor: colors.white },
  segmentText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.muted },
  segmentTextActive: { color: colors.ink },
  notice: { fontFamily: fonts.medium, fontSize: 14, color: colors.primary[800], backgroundColor: colors.primary[100], borderRadius: 16, padding: 12, overflow: "hidden" },
  error: { fontFamily: fonts.medium, fontSize: 14, color: colors.red[700], backgroundColor: colors.red[50], borderRadius: 16, padding: 12, overflow: "hidden" },
  card: { backgroundColor: colors.white, borderRadius: 22, padding: 16, gap: 8 },
  body: { fontFamily: fonts.regular, fontSize: 14, color: colors.ink },
  secondary: { alignSelf: "flex-start", height: 38, borderRadius: 999, backgroundColor: colors.primary[100], paddingHorizontal: 16, justifyContent: "center" },
  secondaryText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.primary[700] },
  hero: { backgroundColor: colors.ink, borderRadius: 24, padding: 20, gap: 10 },
  heroTitle: { fontFamily: fonts.displaySemibold, fontSize: 22, lineHeight: 27, color: colors.white },
  heroText: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: "rgba(255,255,255,0.85)" },
  heroCaption: { fontFamily: fonts.regular, fontSize: 11, color: "rgba(255,255,255,0.6)" },
  bars: { height: 96, flexDirection: "row", alignItems: "flex-end", gap: 6, marginTop: 6 },
  barSlot: { flex: 1, height: "100%", justifyContent: "flex-end" },
  bar: { width: "100%", borderTopLeftRadius: 6, borderTopRightRadius: 6 },
  sectionTitle: { fontFamily: fonts.displaySemibold, fontSize: 20, color: colors.ink },
  list: { backgroundColor: colors.white, borderRadius: 22, overflow: "hidden" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16, paddingVertical: 12 },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.warm[100] },
  rowTitle: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  rowMeta: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  rowValue: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  pill: { height: 36, borderRadius: 999, backgroundColor: colors.primary[100], paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 6 },
  pillText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary[700] },
  tip: { flexDirection: "row", gap: 12, backgroundColor: colors.white, borderRadius: 18, padding: 16 },
  link: { fontFamily: fonts.semibold, fontSize: 14, color: colors.primary[500] },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.warm[100], overflow: "hidden" },
  fill: { height: "100%", borderRadius: 4, backgroundColor: colors.accent[400] },
  undo: { height: 36, borderRadius: 999, borderWidth: 1.5, borderColor: colors.warm[300], paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 6 },
  undoText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.muted },
});
