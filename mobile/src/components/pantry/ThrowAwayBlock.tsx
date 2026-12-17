import { useRef, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { apiRequest, apiUrl } from "../../lib/api";
import { unitLabel } from "../../lib/units";
import { requestFor, type PendingRequest } from "../../lib/request-id";
import { PANTRY_REASONS, type WasteReason } from "../../lib/waste";
import { colors } from "../../theme/colors";
import { fonts, numeric } from "../../theme/typography";

interface ThrowableItem {
  id: number;
  name: string;
  quantity: number;
  unit: string;
  lots?: { quantity: number; expires_at: string | null }[];
}

const parseAmount = (text: string) => Number(text.replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
const shown = (value: number) => (Math.round(value * 1000) / 1000).toLocaleString("fr-FR");

/** Quantité dont la date est dépassée (lots), proposée par défaut */
export function expiredAmount(item: ThrowableItem, today: string): number {
  const lots = item.lots ?? [];
  return Math.round(lots.filter((lot) => lot.expires_at && lot.expires_at < today).reduce((sum, lot) => sum + Number(lot.quantity), 0) * 1000) / 1000;
}

/**
 * « Jeter » un aliment du garde-manger : quantité (par défaut ce qui est périmé, sinon tout) et motif.
 * Compté dans l'analyse du gaspillage, contrairement à « Retirer du stock » (identique à la PWA).
 */
export function ThrowAwayBlock({ item, today, disabled, defaultOpen = false, onDone }: {
  item: ThrowableItem;
  today: string;
  disabled?: boolean;
  defaultOpen?: boolean;
  onDone: (message: string) => void;
}) {
  const expired = expiredAmount(item, today);
  const [open, setOpen] = useState(defaultOpen);
  const [text, setText] = useState(shown(expired > 0 ? expired : Number(item.quantity)));
  const [reason, setReason] = useState<WasteReason>(expired > 0 ? "perime" : "abime");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [focused, setFocused] = useState(false);
  // Même demande renvoyée après une coupure : même identifiant, l'aliment n'est jeté qu'une fois
  const pending = useRef<PendingRequest | null>(null);

  const amount = parseAmount(text);
  const valid = Number.isFinite(amount) && amount > 0 && amount <= Number(item.quantity) + 0.0005;
  const unit = (value: number) => unitLabel(item.unit, value);

  const submit = async () => {
    const payload = { pantry_item_id: item.id, quantity: amount, reason, today };
    const request = requestFor(pending.current, payload);
    pending.current = request;
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest(apiUrl("/api/waste"), { method: "POST", body: JSON.stringify({ ...payload, request_id: request.id }) });
      const data = await res.json().catch(() => ({}));
      if (res.status >= 500) { setError("Non enregistré : réessayez, rien ne sera jeté deux fois."); return; }
      pending.current = null;
      if (!res.ok) { setError(data.error || data.errors?.[0]?.message || "Non enregistré."); return; }
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onDone(`${shown(amount)} ${unit(amount)} de ${item.name.toLowerCase()} ${amount > 1 ? "jetés" : "jeté"} : compté dans « Gaspillage ».`);
    } catch {
      setError("Connexion interrompue : réessayez, rien ne sera jeté deux fois.");
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <Pressable disabled={disabled} onPress={() => setOpen(true)} accessibilityRole="button" style={st.link}>
        <Ionicons name="trash-outline" size={16} color={colors.red[700]} />
        <Text style={st.linkText}>Jeter{expired > 0 ? ` · ${shown(expired)} ${unit(expired)} à date dépassée` : ""}</Text>
      </Pressable>
    );
  }

  return (
    <View style={st.box} accessibilityLabel="Jeter">
      <View style={st.row}>
        <Text style={st.label}>Quantité jetée</Text>
        <View style={[st.field, focused && st.fieldFocus]}>
          <TextInput
            accessibilityLabel="Quantité jetée"
            keyboardType="decimal-pad"
            value={text}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            onChangeText={(value) => setText(value.replace(/[^0-9.,]/g, "").slice(0, 8))}
            style={st.input}
          />
          <Text style={st.unit}>{unit(amount)}</Text>
        </View>
      </View>
      <View style={st.reasons} accessibilityRole="radiogroup" accessibilityLabel="Motif">
        {PANTRY_REASONS.map((option) => {
          const on = reason === option.value;
          return (
            <Pressable key={option.value} onPress={() => setReason(option.value)} accessibilityRole="radio" accessibilityState={{ checked: on }}
              style={[st.chip, on && st.chipOn]}>
              <Text style={[st.chipText, on && { color: colors.white }]}>{option.label}</Text>
            </Pressable>
          );
        })}
      </View>
      {!valid && <Text style={st.hint}>Entre 0 et {shown(Number(item.quantity))} {unit(Number(item.quantity))}.</Text>}
      {error ? <Text accessibilityRole="alert" style={st.error}>{error}</Text> : null}
      <View style={{ flexDirection: "row", gap: 8 }}>
        <Pressable disabled={!valid || busy || disabled} onPress={submit} accessibilityRole="button" style={[st.danger, (!valid || busy || disabled) && { opacity: 0.5 }]}>
          <Text style={st.dangerText}>Jeter {valid ? `${shown(amount)} ${unit(amount)}` : ""}</Text>
        </Pressable>
        <Pressable onPress={() => { setOpen(false); setError(""); }} accessibilityRole="button" style={st.ghost}>
          <Text style={st.ghostText}>Annuler</Text>
        </Pressable>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  link: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  linkText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.red[700] },
  box: { gap: 12, backgroundColor: colors.red[50], borderRadius: 18, padding: 16 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  label: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  field: { height: 48, borderRadius: 14, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.warm[400], paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 4 },
  fieldFocus: { borderWidth: 2, borderColor: colors.primary[500] },
  input: { width: 64, fontFamily: fonts.semibold, fontSize: 16, color: colors.ink, textAlign: "right", paddingVertical: 0, outlineWidth: 0, ...numeric },
  unit: { fontFamily: fonts.regular, fontSize: 14, color: colors.muted },
  reasons: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: { height: 40, borderRadius: 999, paddingHorizontal: 14, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.warm[300], justifyContent: "center" },
  chipOn: { backgroundColor: colors.ink, borderColor: colors.ink },
  chipText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  hint: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted },
  error: { fontFamily: fonts.medium, fontSize: 14, color: colors.red[700] },
  danger: { flex: 1, height: 44, borderRadius: 999, backgroundColor: colors.red[700], alignItems: "center", justifyContent: "center" },
  dangerText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.white },
  ghost: { height: 44, borderRadius: 999, paddingHorizontal: 16, justifyContent: "center" },
  ghostText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
});
