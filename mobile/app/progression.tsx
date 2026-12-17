import { useEffect, useState } from "react";
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { apiRequest, apiUrl } from "../src/lib/api";
import { useToday } from "../src/lib/use-today";
import {
  addDaysTo, formatKcal, formatKg, maintenanceMessage, periodStart, progressMessage, shortDate, trendHeadline, weekLabel,
  type ProgressResponse,
} from "../src/lib/progress";
import { IntakeChart, WeightChart } from "../src/components/progress/ProgressCharts";
import { colors } from "../src/theme/colors";
import { fonts, numeric } from "../src/theme/typography";

const PERIODS = [4, 8, 12] as const;
/** Écart à partir duquel on propose de mettre à jour le poids du profil (il sert au calcul des objectifs) */
const PROFILE_GAP = 0.5;
/** Pesées listées avant « Voir les N pesées » */
const WEIGH_INS_SHOWN = 6;

const parseWeight = (text: string) => {
  const value = Number(text.replace(",", ".").trim());
  return Number.isFinite(value) && value >= 20 && value <= 300 ? value : null;
};

export default function ProgressionScreen() {
  const router = useRouter();
  const today = useToday();
  const [weeks, setWeeks] = useState<(typeof PERIODS)[number]>(8);
  const [data, setData] = useState<ProgressResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision((n) => n + 1);
  const [weightText, setWeightText] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [allWeighIns, setAllWeighIns] = useState(false);

  useEffect(() => {
    let active = true;
    apiRequest(apiUrl(`/api/progress?today=${today}&weeks=${weeks}`))
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: ProgressResponse) => {
        if (!active) return;
        setData(body);
        setFailed(false);
        setWeightText((text) => text || (body.latest_weight ? String(body.latest_weight.weight).replace(".", ",") : ""));
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [today, weeks, revision]);

  const current = data?.today === today ? data : null;
  const todayWeight = current?.latest_weight?.date === today ? current.latest_weight.weight : null;

  const saveWeight = async () => {
    const weight = parseWeight(weightText);
    if (weight === null) { setError("Indiquez un poids entre 20 et 300 kg."); return; }
    setSaving(true);
    setError("");
    try {
      const res = await apiRequest(apiUrl("/api/weights"), { method: "POST", body: JSON.stringify({ date: today, weight }) });
      const body = await res.json().catch(() => null);
      if (!res.ok) { setError(body?.error ?? "Pesée non enregistrée. Réessayez."); return; }
      setNotice(`Pesée enregistrée : ${formatKg(body.weight)}.`);
      reload();
    } catch {
      setError("Pas de connexion : pesée non enregistrée. Réessayez.");
    } finally {
      setSaving(false);
    }
  };

  const removeWeight = async (date: string) => {
    setError("");
    try {
      const res = await apiRequest(apiUrl(`/api/weights?date=${date}`), { method: "DELETE" });
      if (!res.ok) { setError("Pesée non supprimée. Réessayez."); return; }
      setNotice(`Pesée du ${shortDate(date)} supprimée.`);
      reload();
    } catch {
      setError("Pas de connexion : pesée non supprimée. Réessayez.");
    }
  };

  const updateProfile = async (patch: { weight?: number; daily_calorie_goal?: number }, done: string) => {
    setError("");
    try {
      const res = await apiRequest(apiUrl("/api/users"), { method: "PUT", body: JSON.stringify(patch) });
      const body = await res.json().catch(() => null);
      if (!res.ok) { setError(body?.error ?? "Profil non mis à jour. Réessayez."); return; }
      setNotice(done);
      reload();
    } catch {
      setError("Pas de connexion : profil non mis à jour. Réessayez.");
    }
  };

  const analysis = current?.analysis;
  const trend = analysis?.trend;
  const trendIcon = !trend ? "scale-outline" : trend.kg_per_week <= -0.1 ? "trending-down" : trend.kg_per_week >= 0.1 ? "trending-up" : "remove";
  const latest = current?.latest_weight ?? null;
  const profileGap = !!latest && current?.profile_weight != null && Math.abs(latest.weight - current.profile_weight) >= PROFILE_GAP;
  const start = current?.weeks[0]?.start ?? periodStart(today, weeks);
  const end = current?.weeks[current.weeks.length - 1]?.end ?? addDaysTo(start, weeks * 7 - 1);
  const maintenance = analysis ? maintenanceMessage(analysis) : null;

  return (
    <SafeAreaView style={s.container} edges={["top"]}>
      <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
        <View style={s.header}>
          <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} accessibilityRole="button" accessibilityLabel="Retour" style={s.back}>
            <Ionicons name="arrow-back" size={20} color={colors.ink} />
          </Pressable>
          <View style={{ flex: 1 }}>
            <Text style={s.title}>Progression</Text>
            <Text style={s.subtitle}>Poids et apports notés, semaine par semaine</Text>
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

        <View style={s.card} accessibilityLabel="Pesée du jour">
          <Text style={s.cardTitle}>Pesée du jour</Text>
          <Text style={s.cardMeta}>
            {todayWeight !== null ? `Enregistrée : ${formatKg(todayWeight)}. Une nouvelle saisie la remplace.` : "Idéalement le matin, à jeun, sur la même balance."}
          </Text>
          <View style={s.weightRow}>
            <View style={s.inputWrap}>
              <TextInput
                value={weightText}
                onChangeText={setWeightText}
                keyboardType="decimal-pad"
                placeholder="72,5"
                placeholderTextColor={colors.gray[400]}
                accessibilityLabel="Poids en kg"
                style={[s.input, numeric]}
                onSubmitEditing={saveWeight}
              />
              <Text style={s.inputUnit}>kg</Text>
            </View>
            <Pressable onPress={saveWeight} disabled={saving} accessibilityRole="button" style={[s.primary, saving && { opacity: 0.6 }]}>
              <Text style={s.primaryText}>{saving ? "…" : "Enregistrer"}</Text>
            </Pressable>
          </View>
        </View>

        {failed && !current ? (
          <View style={s.card}>
            <Text style={s.body}>Progression indisponible pour le moment.</Text>
            <Pressable onPress={reload} accessibilityRole="button" style={s.secondary}><Text style={s.secondaryText}>Réessayer</Text></Pressable>
          </View>
        ) : !current || !analysis ? (
          <Text style={[s.cardMeta, { textAlign: "center" }]}>Chargement…</Text>
        ) : (
          <>
            <View style={s.card}>
              <View style={s.trendHeader}>
                <View style={s.trendIcon}><Ionicons name={trendIcon} size={20} color={colors.primary[700]} /></View>
                <View style={{ flex: 1 }}>
                  <Text style={s.trendTitle}>{trend ? trendHeadline(trend) : "Tendance du poids"}</Text>
                  <Text style={s.cardMeta}>{trend ? `Sur 4 semaines · ${trend.count} pesées` : "Sur les 4 dernières semaines"}</Text>
                </View>
              </View>
              <Text style={s.body}>{progressMessage(current.goal, analysis)}</Text>
              {maintenance ? <Text style={s.bodyMuted}>{maintenance}</Text> : null}
              {analysis.suggested_calories !== null ? (
                <View style={s.suggestion}>
                  <Text style={s.body}>
                    Objectif conseillé : <Text style={{ fontFamily: fonts.semibold }}>{formatKcal(analysis.suggested_calories)}</Text> par jour
                    {current.goals.calories ? ` (actuellement ${formatKcal(current.goals.calories)})` : ""}.
                  </Text>
                  <Pressable accessibilityRole="button" style={[s.primary, { alignSelf: "flex-start", height: 40 }]}
                    onPress={() => updateProfile({ daily_calorie_goal: analysis.suggested_calories! }, `Objectif passé à ${formatKcal(analysis.suggested_calories!)} par jour.`)}>
                    <Text style={s.primaryText}>Appliquer cet objectif</Text>
                  </Pressable>
                </View>
              ) : null}
              {profileGap && latest ? (
                <View style={s.profileRow}>
                  <Text style={s.bodyMuted}>Votre profil indique {formatKg(current.profile_weight!)}, votre dernière pesée {formatKg(latest.weight)}.</Text>
                  <Pressable accessibilityRole="button" style={s.secondary}
                    onPress={() => updateProfile({ weight: latest.weight }, `Poids du profil mis à jour : ${formatKg(latest.weight)}.`)}>
                    <Text style={s.secondaryText}>Mettre à jour le profil</Text>
                  </Pressable>
                </View>
              ) : null}
              <Text style={s.caption}>Estimation : le poids varie d’un jour à l’autre (eau, sel, repas). Elle s’affine avec des pesées régulières et un journal complet.</Text>
            </View>

            <View style={s.card}>
              <Text style={s.cardTitle}>Poids (kg)</Text>
              {current.weigh_ins.length
                ? <WeightChart weighIns={current.weigh_ins} start={start} end={end} />
                : <Text style={s.bodyMuted}>Aucune pesée sur la période.</Text>}
            </View>

            <View style={s.card}>
              <Text style={s.cardTitle}>Apports moyens par jour noté (kcal)</Text>
              <IntakeChart weeks={current.weeks} goal={current.goals.calories} />
              {current.goals.calories ? (
                <View style={s.legend}>
                  <View style={s.legendDash} />
                  <Text style={s.legendText}>Objectif : {formatKcal(current.goals.calories)} par jour</Text>
                </View>
              ) : null}
              <Text style={s.caption}>Un jour noté à moins de la moitié de l’objectif est jugé incomplet et n’entre pas dans la moyenne.</Text>
            </View>

            <View style={s.card}>
              <Text style={s.cardTitle}>Semaine par semaine</Text>
              <View style={s.tableHead}>
                <Text style={[s.th, { flex: 1.4, textAlign: "left" }]}>Semaine</Text>
                <Text style={s.th}>Apports</Text>
                <Text style={s.th}>Prot.</Text>
                <Text style={s.th}>Poids</Text>
              </View>
              {[...current.weeks].reverse().map((week) => (
                <View key={week.start} style={s.tableRow}>
                  <View style={{ flex: 1.4 }}>
                    <Text style={s.td0}>{weekLabel(week).replace("Semaine du ", "")}</Text>
                    <Text style={s.tdMeta}>{week.logged_days}/{week.days} j notés</Text>
                  </View>
                  <Text style={[s.td, numeric]}>{week.calories === null ? "—" : week.calories.toLocaleString("fr-FR")}</Text>
                  <Text style={[s.td, numeric]}>{week.protein === null ? "—" : `${week.protein} g`}</Text>
                  <Text style={[s.td, numeric]}>{week.weight === null ? "—" : week.weight.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</Text>
                </View>
              ))}
            </View>

            {current.weigh_ins.length > 0 ? (
              <View style={s.card}>
                <Text style={s.cardTitle}>Pesées</Text>
                {[...current.weigh_ins].reverse().slice(0, allWeighIns ? undefined : WEIGH_INS_SHOWN).map((w) => (
                  <View key={w.date} style={s.weighRow}>
                    <Text style={s.body}>{shortDate(w.date)}</Text>
                    <Text style={[s.body, numeric, { marginLeft: "auto", marginRight: 8 }]}>{formatKg(w.weight)}</Text>
                    <Pressable onPress={() => removeWeight(w.date)} accessibilityRole="button" accessibilityLabel={`Supprimer la pesée du ${shortDate(w.date)}`} hitSlop={8} style={s.trash}>
                      <Ionicons name="trash-outline" size={16} color={colors.muted} />
                    </Pressable>
                  </View>
                ))}
                {!allWeighIns && current.weigh_ins.length > WEIGH_INS_SHOWN ? (
                  <Pressable onPress={() => setAllWeighIns(true)} accessibilityRole="button" hitSlop={8}>
                    <Text style={s.more}>Voir les {current.weigh_ins.length} pesées</Text>
                  </Pressable>
                ) : null}
              </View>
            ) : null}
          </>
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
  cardTitle: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  cardMeta: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  body: { fontFamily: fonts.regular, fontSize: 14, color: colors.ink },
  bodyMuted: { fontFamily: fonts.regular, fontSize: 14, color: colors.muted },
  caption: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  weightRow: { flexDirection: "row", gap: 8, marginTop: 4 },
  inputWrap: { flex: 1, justifyContent: "center" },
  input: { height: 48, borderRadius: 16, borderWidth: 1, borderColor: colors.warm[300], backgroundColor: colors.warm[50], paddingHorizontal: 16, paddingRight: 40, fontFamily: fonts.regular, fontSize: 16, color: colors.ink },
  inputUnit: { position: "absolute", right: 16, fontFamily: fonts.regular, fontSize: 14, color: colors.muted },
  primary: { height: 48, borderRadius: 16, backgroundColor: colors.primary[500], paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  primaryText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.white },
  secondary: { alignSelf: "flex-start", height: 38, borderRadius: 999, backgroundColor: colors.primary[100], paddingHorizontal: 16, justifyContent: "center" },
  secondaryText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.primary[700] },
  trendHeader: { flexDirection: "row", alignItems: "center", gap: 12 },
  trendIcon: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.primary[100], alignItems: "center", justifyContent: "center" },
  trendTitle: { fontFamily: fonts.semibold, fontSize: 17, color: colors.ink },
  suggestion: { backgroundColor: colors.accent[50], borderRadius: 16, padding: 12, gap: 8 },
  profileRow: { borderTopWidth: 1, borderTopColor: colors.warm[200], paddingTop: 12, gap: 8 },
  tableHead: { flexDirection: "row", paddingVertical: 4 },
  th: { flex: 1, fontFamily: fonts.medium, fontSize: 12, color: colors.muted, textAlign: "right" },
  tableRow: { flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderTopColor: colors.warm[200], paddingVertical: 8 },
  td0: { fontFamily: fonts.regular, fontSize: 14, color: colors.ink },
  tdMeta: { fontFamily: fonts.regular, fontSize: 11, color: colors.muted },
  td: { flex: 1, fontFamily: fonts.regular, fontSize: 14, color: colors.ink, textAlign: "right" },
  weighRow: { flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderTopColor: colors.warm[200], paddingVertical: 6 },
  legend: { flexDirection: "row", alignItems: "center", gap: 8 },
  legendDash: { width: 20, borderTopWidth: 1.5, borderStyle: "dashed", borderColor: colors.ink },
  legendText: { fontFamily: fonts.regular, fontSize: 12, color: colors.ink },
  more: { fontFamily: fonts.semibold, fontSize: 14, color: colors.primary[500], paddingVertical: 6 },
  trash: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
});
