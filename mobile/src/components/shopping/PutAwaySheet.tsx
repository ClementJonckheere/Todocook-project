import { useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { apiRequest, apiUrl } from "../../lib/api";
import { expiryShortcuts } from "../../lib/expiry";
import { toDisplayDate, toIsoDate } from "../../lib/date-input";
import { purchaseUnits, type PutAwayCandidate } from "../../lib/put-away";
import { newRequestId } from "../../lib/shopping-extras";
import { unitLabel } from "../../lib/units";
import { BottomSheet } from "../ui/BottomSheet";
import { dateInput, decimalInput, parseAmount, sheetStyles, TONES } from "../pantry/PantryItemSheet";
import { colors } from "../../theme/colors";
import { fonts } from "../../theme/typography";

type Storage = "frais" | "congelateur";
interface Row {
  include: boolean;
  amount: string;
  unit: string;
  storage: Storage;
  /** Date saisie (JJ/MM/AAAA), vide : sans date */
  dateText: string;
}

const validAmount = (amount: string) => {
  const value = parseAmount(amount);
  return amount.trim() !== "" && Number.isFinite(value) && value > 0 && value <= 100000;
};

/**
 * « Ranger mes courses » (copie mobile de src/components/shopping/PutAwaySheet.tsx) : les articles
 * cochés entrent au garde-manger avec la quantité réellement achetée, la date et le rangement.
 * Le serveur ignore un article déjà rangé : on peut réessayer après une coupure.
 */
export function PutAwaySheet({ open, week, today, candidates, onClose, onDone }: {
  open: boolean;
  week: string;
  today: string;
  candidates: PutAwayCandidate[];
  onClose: () => void;
  /** refs : articles rangés, dont les coches en attente sur le téléphone sont devenues obsolètes */
  onDone: (message: string, refs: PutAwayCandidate["ref"][]) => void;
}) {
  const [edits, setEdits] = useState<Record<string, Partial<Row>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Demande envoyée sans réponse sûre : renvoyée avec le même identifiant, elle ne range rien deux fois
  const [pending, setPending] = useState<{ id: string; key: string } | null>(null);

  const rowOf = (candidate: PutAwayCandidate): Row => ({
    include: true,
    amount: candidate.quantity !== null ? candidate.quantity.toLocaleString("fr-FR", { maximumFractionDigits: 3, useGrouping: false }) : "",
    unit: candidate.unit,
    storage: "frais",
    dateText: "",
    ...edits[candidate.key],
  });
  const edit = (key: string, change: Partial<Row>) => setEdits((current) => ({ ...current, [key]: { ...current[key], ...change } }));

  const rows = candidates.map((candidate) => {
    const row = rowOf(candidate);
    const expiresAt = row.dateText.trim() === "" ? null : toIsoDate(row.dateText);
    return { candidate, row, expiresAt, dateValid: row.dateText.trim() === "" || expiresAt !== null };
  });
  const chosen = rows.filter(({ row }) => row.include);
  const invalid = chosen.filter(({ row, dateValid }) => !validAmount(row.amount) || !dateValid);

  const close = () => { setEdits({}); setError(""); setPending(null); onClose(); };

  const submit = async () => {
    if (chosen.length === 0 || invalid.length > 0) return;
    const items = chosen.map(({ candidate, row, expiresAt }) => ({
      ...candidate.ref,
      quantity: parseAmount(row.amount),
      unit: row.unit,
      storage: row.storage,
      ...(expiresAt ? { expires_at: expiresAt } : {}),
    }));
    const key = JSON.stringify({ week, items });
    const attempt = pending?.key === key ? pending : { id: newRequestId(), key };
    setPending(attempt);
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest(apiUrl("/api/shopping-list/put-away"), {
        method: "POST",
        body: JSON.stringify({ week, items, request_id: attempt.id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data?.stored)) {
        setError(data?.error || data?.errors?.[0]?.message || "Rangement impossible. Réessayez.");
        return;
      }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      const count = data.stored.length + (data.skipped ?? 0);
      setEdits({});
      setPending(null);
      onDone(`${count} article${count > 1 ? "s" : ""} rangé${count > 1 ? "s" : ""} au garde-manger.`, chosen.map(({ candidate }) => candidate.ref));
    } catch {
      setError("Connexion interrompue. Réessayez : un article déjà rangé ne sera pas ajouté deux fois.");
    } finally {
      setBusy(false);
    }
  };

  const chip = (on: boolean, label: string, onPress: () => void, icon?: keyof typeof Ionicons.glyphMap) => (
    <Pressable key={label} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} aria-selected={on} style={[s.chipSmall, on && s.chipOn]}>
      {icon ? <Ionicons name={icon} size={15} color={on ? colors.primary[700] : colors.ink} /> : null}
      <Text style={[s.chipText, on && { color: colors.primary[700] }]}>{label}</Text>
    </Pressable>
  );

  return (
    <BottomSheet open={open} title="Ranger mes courses" onClose={close}>
      <View style={s.form}>
        <Text style={s.intro}>Indiquez ce que vous avez réellement acheté : la quantité, la date sur l’emballage et où vous le rangez.</Text>
        {rows.map(({ candidate, row, expiresAt, dateValid }) => {
          const id = candidate.key;
          const badAmount = !validAmount(row.amount);
          return (
            <View key={id} style={[s.card, !row.include && s.cardOff]}>
              <Pressable onPress={() => edit(id, { include: !row.include })} accessibilityRole="checkbox" accessibilityState={{ checked: row.include }} aria-checked={row.include} accessibilityLabel={candidate.name} style={s.cardHead}>
                <View style={[s.checkbox, row.include && s.checkboxOn]}>
                  {row.include ? <Ionicons name="checkmark" size={14} color={colors.white} /> : null}
                </View>
                <Text style={[s.name, !row.include && s.struck]}>{candidate.name}</Text>
              </Pressable>
              {row.include ? (
                <>
                  <View style={s.chips}>
                    <View style={[s.fieldSmall, badAmount ? s.fieldError : s.fieldFocus]}>
                      <TextInput
                        accessibilityLabel={`Quantité achetée de ${candidate.name}`}
                        keyboardType="decimal-pad"
                        value={row.amount}
                        onChangeText={(text) => edit(id, { amount: decimalInput(text) })}
                        placeholder="Quantité"
                        placeholderTextColor={colors.warm[600]}
                        style={[s.input, { width: 72 }]}
                      />
                    </View>
                    {purchaseUnits(candidate.unit).map((value) => chip(row.unit === value, unitLabel(value, parseAmount(row.amount) || 0), () => edit(id, { unit: value })))}
                  </View>
                  <View style={s.chips}>
                    {chip(row.storage === "frais", "Frais", () => edit(id, { storage: "frais" }), "leaf-outline")}
                    {chip(row.storage === "congelateur", "Congélateur", () => edit(id, { storage: "congelateur" }), "snow-outline")}
                  </View>
                  <View style={s.chips}>
                    <View style={[s.fieldSmall, !dateValid && s.fieldError]}>
                      <TextInput
                        accessibilityLabel={`Date sur l’emballage de ${candidate.name}, au format jour mois année`}
                        keyboardType="number-pad"
                        placeholder="JJ/MM/AAAA"
                        placeholderTextColor={colors.warm[600]}
                        value={row.dateText}
                        onChangeText={(text) => edit(id, { dateText: dateInput(text) })}
                        style={[s.input, { width: 104, textAlign: "center" }]}
                      />
                    </View>
                    {expiryShortcuts(today).map((shortcut) => chip(expiresAt === shortcut.date, shortcut.label, () => edit(id, { dateText: toDisplayDate(shortcut.date) })))}
                  </View>
                </>
              ) : null}
            </View>
          );
        })}
        {invalid.length > 0 ? (
          <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>
            Vérifiez la quantité et la date de {invalid.map(({ candidate }) => candidate.name).join(", ")}.
          </Text>
        ) : null}
        {error ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>{error}</Text> : null}
        <Pressable disabled={busy || chosen.length === 0 || invalid.length > 0} onPress={submit} accessibilityRole="button"
          style={[s.primary, { height: 48 }, (busy || chosen.length === 0 || invalid.length > 0) && s.disabled]}>
          <Text style={[s.primaryText, { fontSize: 15 }]}>
            {busy ? "Rangement…" : chosen.length === 0 ? "Aucun article choisi" : `Ranger ${chosen.length} article${chosen.length > 1 ? "s" : ""}`}
          </Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  ...sheetStyles,
  form: { gap: 12, paddingBottom: 8 },
  intro: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.muted },
  card: { gap: 12, borderRadius: 20, borderWidth: 1.5, borderColor: colors.warm[300], backgroundColor: colors.white, padding: 14 },
  cardOff: { backgroundColor: colors.warm[50], borderColor: "transparent" },
  cardHead: { flexDirection: "row", alignItems: "center", gap: 12 },
  checkbox: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: colors.warm[400], alignItems: "center", justifyContent: "center" },
  checkboxOn: { backgroundColor: colors.primary[500], borderColor: colors.primary[500] },
  name: { flex: 1, fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  struck: { textDecorationLine: "line-through", color: colors.muted },
  chips: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 },
  chipSmall: { height: 36, borderRadius: 999, paddingHorizontal: 14, flexDirection: "row", alignItems: "center", gap: 6, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.warm[300] },
  fieldError: { borderColor: colors.red[600] },
  fieldSmall: { height: 40, borderRadius: 12, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.warm[400], paddingHorizontal: 10, justifyContent: "center" },
});
