import { useRef, useState } from "react";
import { View, Text, Pressable, ScrollView, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { apiRequest, apiUrl } from "../../lib/api";
import { capitalize } from "../../lib/units";
import { addDays, limitLabel, portionsText, prepState, prepSummary, type MealPrep } from "../../lib/meal-prep";
import { BottomSheet } from "../ui/BottomSheet";
import { requestFor, type PendingRequest } from "../../lib/request-id";
import { colors } from "../../theme/colors";
import { fonts, numeric } from "../../theme/typography";

const MEALS = [
  { id: "petit-dejeuner", label: "Petit-déj." },
  { id: "dejeuner", label: "Déjeuner" },
  { id: "collation", label: "Collation" },
  { id: "diner", label: "Dîner" },
];
const MEAL_LABELS: Record<string, string> = { "petit-dejeuner": "Petit-déjeuner", dejeuner: "Déjeuner", collation: "Collation", diner: "Dîner" };

const dayText = (day: string, today: string) =>
  day === today ? "Aujourd’hui" : day === addDays(today, 1) ? "Demain" : capitalize(format(parseISO(day), "EEE d", { locale: fr }).replace(".", ""));

/** Badge de conservation : abricot quand il faut finir le plat bientôt (identique à la PWA) */
export function UseByBadge({ prep, today }: { prep: MealPrep; today: string }) {
  const urgent = prepState(prep, today) !== "ok" && prep.storage === "frais";
  return (
    <View style={[st.badge, urgent ? st.badgeUrgent : st.badgeOk]}>
      {prep.storage === "congelateur" && <Ionicons name="snow-outline" size={12} color={colors.primary[700]} />}
      <Text style={[st.badgeText, { color: urgent ? colors.accent[700] : colors.primary[700] }]}>{limitLabel(prep, today)}</Text>
    </View>
  );
}

type Draft = { id: number; day: string | null; meal: string; portions: number; confirmDiscard: boolean; confirmCancel: boolean };

/**
 * Fiche d'un plat cuisiné en avance : prévoir des portions (d'aujourd'hui à la date limite), congeler
 * ou décongeler, jeter les portions libres, annuler le plat.
 */
export function PrepSheet({ prep, today, initialDay, onClose, onDone }: {
  prep: MealPrep | null;
  today: string;
  initialDay?: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const fresh: Draft = { id: prep?.id ?? 0, day: null, meal: "dejeuner", portions: 1, confirmDiscard: false, confirmCancel: false };
  const [draft, setDraft] = useState<Draft>(fresh);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const current = prep && draft.id === prep.id ? draft : fresh;
  const set = (patch: Partial<Draft>) => setDraft({ ...current, ...patch });
  const first = prep && prep.cooked_on > today ? prep.cooked_on : today;
  const days = prep ? Array.from({ length: 7 }, (_, i) => addDays(first, i)).filter((day) => day <= prep.use_by) : [];
  const day = current.day ?? (initialDay && days.includes(initialDay) ? initialDay : days[0] ?? null);
  const portions = Math.min(current.portions, prep?.available ?? 0);
  const expired = prep ? prepState(prep, today) === "expired" : false;

  // « Jeter » renvoyé après une coupure : même identifiant, les portions ne sont comptées qu'une fois
  const discardRequest = useRef<PendingRequest | null>(null);
  // « Prévoir » renvoyé après une coupure : même identifiant, le repas n'est pas ajouté deux fois
  const planRequest = useRef<PendingRequest | null>(null);
  const send = async (path: string, init: RequestInit, message: string) => {
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest(apiUrl(path), init);
      const body = await res.json().catch(() => null);
      if (res.status < 500) { discardRequest.current = null; planRequest.current = null; }
      if (!res.ok) { setError(body?.error ?? "Action impossible. Réessayez."); return; }
      onDone(message);
    } catch {
      setError("Pas de connexion. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  const plan = () => {
    if (!prep || !day) return;
    const payload = { prep_id: prep.id, date: day, meal_type: current.meal, planned_portions: portions, today };
    planRequest.current = requestFor(planRequest.current, payload);
    send("/api/meal-plans",
      { method: "POST", body: JSON.stringify({ ...payload, request_id: planRequest.current.id }) },
      `${portionsText(portions)} de « ${prep.recipe_name} » ${portions > 1 ? "prévues" : "prévue"} : ${dayText(day, today).toLowerCase()}, ${MEAL_LABELS[current.meal].toLowerCase()}.`);
  };
  const keep = (action: "freeze" | "thaw") => prep && send("/api/meal-preps",
    { method: "PATCH", body: JSON.stringify({ id: prep.id, action, today }) },
    action === "freeze" ? `« ${prep.recipe_name} » mis au congélateur.` : `« ${prep.recipe_name} » décongelé : à finir d’ici demain.`);
  const discard = () => {
    if (!prep) return;
    if (!current.confirmDiscard) { set({ confirmDiscard: true }); return; }
    const request = requestFor(discardRequest.current, { id: prep.id, available: prep.available });
    discardRequest.current = request;
    send("/api/meal-preps", { method: "PATCH", body: JSON.stringify({ id: prep.id, action: "discard", today, request_id: request.id }) },
      `${portionsText(prep.available)} de « ${prep.recipe_name} » ${prep.available > 1 ? "jetées" : "jetée"} : compté dans « Gaspillage ».`);
  };
  const cancel = () => {
    if (!prep) return;
    if (!current.confirmCancel) { set({ confirmCancel: true }); return; }
    send(`/api/meal-preps?id=${prep.id}`, { method: "DELETE" }, "Plat annulé : le garde-manger ne compte plus que les portions mangées.");
  };

  return (
    <BottomSheet open={prep !== null} title={prep?.recipe_name ?? "Plat préparé"} onClose={() => { setError(""); onClose(); }}>
      {prep && (
        <View style={{ gap: 12, paddingBottom: 8 }}>
          <View style={{ gap: 6 }}>
            <Text style={st.body}>{prepSummary(prep)} · {prep.calories} kcal la portion</Text>
            <UseByBadge prep={prep} today={today} />
          </View>

          {prep.plans.length > 0 && (
            <View style={st.planned} accessibilityLabel="Portions prévues">
              {prep.plans.map((p) => (
                <Text key={p.id} style={st.body}>{dayText(p.date, today)} · {MEAL_LABELS[p.meal_type] ?? p.meal_type} · {portionsText(p.planned_portions)}</Text>
              ))}
            </View>
          )}

          {error ? <Text style={st.error} accessibilityRole="alert">{error}</Text> : null}

          {!expired && prep.available > 0 && day && (
            <View style={st.box}>
              <Text style={st.label}>Prévoir dans le planning</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} accessibilityRole="radiogroup" accessibilityLabel="Jour">
                {days.map((d) => (
                  <Pressable key={d} onPress={() => set({ day: d })} accessibilityRole="radio" accessibilityState={{ checked: d === day }}
                    style={[st.chip, d === day && st.chipOn]}>
                    <Text style={[st.chipText, d === day && st.chipTextOn]}>{dayText(d, today)}</Text>
                  </Pressable>
                ))}
              </ScrollView>
              <View style={st.mealRow} accessibilityRole="radiogroup" accessibilityLabel="Repas">
                {MEALS.map((m) => (
                  <Pressable key={m.id} onPress={() => set({ meal: m.id })} accessibilityRole="radio" accessibilityState={{ checked: m.id === current.meal }}
                    style={[st.chip, { flex: 1, paddingHorizontal: 4 }, m.id === current.meal && st.chipOn]}>
                    <Text style={[st.chipText, { fontSize: 13 }, m.id === current.meal && st.chipTextOn]}>{m.label}</Text>
                  </Pressable>
                ))}
              </View>
              <View style={st.row}>
                <Text style={st.body}>Portions</Text>
                <View style={st.stepper}>
                  <Pressable accessibilityLabel="Une demi-portion de moins" disabled={portions <= 0.5} onPress={() => set({ portions: Math.max(0.5, portions - 0.5) })} style={[st.stepButton, portions <= 0.5 && { opacity: 0.4 }]}><Ionicons name="remove" size={16} color={colors.ink} /></Pressable>
                  <Text style={[st.stepValue, numeric]}>{portions.toLocaleString("fr-FR")}</Text>
                  <Pressable accessibilityLabel="Une demi-portion de plus" disabled={portions + 0.5 > prep.available} onPress={() => set({ portions: Math.min(prep.available, portions + 0.5) })} style={[st.stepButton, portions + 0.5 > prep.available && { opacity: 0.4 }]}><Ionicons name="add" size={16} color={colors.ink} /></Pressable>
                </View>
              </View>
              <Pressable onPress={plan} disabled={busy || portions <= 0} accessibilityRole="button" style={[st.primary, busy && { opacity: 0.6 }]}>
                <Text style={st.primaryText}>Prévoir {portionsText(portions)}</Text>
              </Pressable>
            </View>
          )}

          {prep.storage === "frais" && !expired && (
            <Pressable onPress={() => keep("freeze")} disabled={busy} accessibilityRole="button" style={st.option}>
              <Ionicons name="snow-outline" size={20} color={colors.primary[500]} />
              <View><Text style={st.label}>Mettre au congélateur</Text><Text style={st.hint}>Se garde alors 3 mois</Text></View>
            </Pressable>
          )}
          {/* Date dépassée au congélateur : plus rien à décongeler, il est à jeter */}
          {prep.storage === "congelateur" && !expired && (
            <Pressable onPress={() => keep("thaw")} disabled={busy} accessibilityRole="button" style={st.option}>
              <Ionicons name="thermometer-outline" size={20} color={colors.primary[500]} />
              <View><Text style={st.label}>Décongeler</Text><Text style={st.hint}>Au réfrigérateur, à finir d’ici demain</Text></View>
            </Pressable>
          )}

          {prep.available > 0 && (
            <Pressable onPress={discard} disabled={busy} accessibilityRole="button" style={st.danger}>
              <Ionicons name="trash-outline" size={18} color={colors.red[600]} />
              <Text style={st.dangerText}>
                {current.confirmDiscard ? `Confirmer : jeter ${portionsText(prep.available)}` : `Jeter ${prep.reserved > 0 ? "les portions non prévues" : "le reste"} (${portionsText(prep.available)})`}
              </Text>
            </Pressable>
          )}
          {prep.available <= 0 && prep.reserved > 0 && (
            <Text style={[st.hint, { textAlign: "center" }]}>Toutes les portions sont prévues : retirez un repas du planning pour les jeter.</Text>
          )}
          <Pressable onPress={cancel} disabled={busy} accessibilityRole="button" style={st.cancel}>
            <Ionicons name="arrow-undo-outline" size={14} color={colors.muted} />
            <Text style={st.cancelText}>{current.confirmCancel ? "Confirmer : annuler ce plat" : "Annuler ce plat (erreur de saisie)"}</Text>
          </Pressable>
        </View>
      )}
    </BottomSheet>
  );
}

const st = StyleSheet.create({
  badge: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 },
  badgeUrgent: { backgroundColor: colors.accent[100] },
  badgeOk: { backgroundColor: colors.primary[100] },
  badgeText: { fontFamily: fonts.semibold, fontSize: 12 },
  body: { fontFamily: fonts.regular, fontSize: 14, color: colors.ink },
  label: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  hint: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  planned: { gap: 4, backgroundColor: colors.warm[50], borderRadius: 18, padding: 12 },
  error: { fontFamily: fonts.medium, fontSize: 14, color: colors.red[700], backgroundColor: colors.red[50], borderRadius: 16, padding: 12, overflow: "hidden" },
  box: { gap: 12, backgroundColor: colors.warm[50], borderRadius: 18, padding: 16 },
  chip: { height: 36, borderRadius: 999, backgroundColor: colors.white, paddingHorizontal: 12, alignItems: "center", justifyContent: "center" },
  chipOn: { backgroundColor: colors.primary[500] },
  chipText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  chipTextOn: { color: colors.white },
  mealRow: { flexDirection: "row", gap: 6 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  stepper: { flexDirection: "row", alignItems: "center", gap: 4 },
  stepButton: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  stepValue: { minWidth: 40, textAlign: "center", fontFamily: fonts.semibold, fontSize: 18, color: colors.ink },
  primary: { height: 48, borderRadius: 999, backgroundColor: colors.primary[500], alignItems: "center", justifyContent: "center" },
  primaryText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.white },
  option: { minHeight: 56, flexDirection: "row", alignItems: "center", gap: 12, backgroundColor: colors.warm[50], borderRadius: 18, paddingHorizontal: 16, paddingVertical: 8 },
  danger: { minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  dangerText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.red[600] },
  cancel: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 },
  cancelText: { fontFamily: fonts.semibold, fontSize: 13, color: colors.muted },
});
