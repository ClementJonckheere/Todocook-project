import { useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { format, isValid, parse, parseISO } from "date-fns";
import { apiRequest, apiUrl } from "../lib/api";
import { expiryInfo, expiryShortcuts, type ExpiryStatus } from "../lib/expiry";
import { colors } from "../theme/colors";

export const EXPIRY_COLORS: Record<ExpiryStatus, { text: string; background: string }> = {
  expired: { text: colors.red[700], background: colors.red[50] },
  soon: { text: colors.orange[700], background: colors.orange[50] },
  ok: { text: colors.gray[500], background: "transparent" },
  none: { text: colors.gray[400], background: "transparent" },
};

const toDisplay = (iso: string | null) => (iso ? format(parseISO(iso), "dd/MM/yyyy") : "");

/** JJ/MM/AAAA → AAAA-MM-JJ, ou null si la date est invalide. */
function toIso(text: string): string | null {
  const date = parse(text.trim(), "dd/MM/yyyy", new Date());
  return /^\d{2}\/\d{2}\/\d{4}$/.test(text.trim()) && isValid(date) ? format(date, "yyyy-MM-dd") : null;
}

/** Date de péremption d'un aliment du garde-manger : affichage et modification. */
export function PantryExpiry({ id, name, expiresAt, today, onSaved }: {
  id: number;
  name: string;
  expiresAt: string | null;
  today: string;
  onSaved: () => void | Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(toDisplay(expiresAt));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const info = expiryInfo(expiresAt, today);
  const iso = toIso(text);

  const save = async (date: string | null) => {
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest(apiUrl("/api/pantry"), {
        method: "PATCH",
        body: JSON.stringify({ id, expires_at: date }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || "La date n'a pas pu être enregistrée.");
      }
      setEditing(false);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "La date n'a pas pu être enregistrée.");
    } finally {
      setBusy(false);
    }
  };

  if (!editing) {
    const palette = EXPIRY_COLORS[info.status];
    return (
      <TouchableOpacity
        onPress={() => { setText(toDisplay(expiresAt)); setEditing(true); }}
        style={[s.badge, { backgroundColor: palette.background }]}
        accessibilityLabel={`Date de péremption de ${name}${info.label ? ` : ${info.label}` : ""}. Modifier`}
        hitSlop={6}
      >
        <Ionicons name="calendar-outline" size={12} color={palette.text} />
        <Text style={[s.badgeText, { color: palette.text }]}>{info.label || "Ajouter une date de péremption"}</Text>
      </TouchableOpacity>
    );
  }

  return (
    <View style={s.editor}>
      <TextInput
        value={text}
        onChangeText={setText}
        placeholder="JJ/MM/AAAA"
        keyboardType="numbers-and-punctuation"
        maxLength={10}
        style={[s.input, text.length === 10 && !iso && s.inputError]}
        accessibilityLabel={`Date de péremption de ${name}`}
      />
      <View style={s.row}>
        {expiryShortcuts(today).map((shortcut) => (
          <TouchableOpacity key={shortcut.label} style={s.chip} onPress={() => setText(toDisplay(shortcut.date))}>
            <Text style={s.chipText}>{shortcut.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
      <View style={s.row}>
        <TouchableOpacity style={[s.save, (!iso || busy) && s.disabled]} disabled={!iso || busy} onPress={() => save(iso)}>
          {busy ? <ActivityIndicator size="small" color={colors.white} /> : <Text style={s.saveText}>Enregistrer</Text>}
        </TouchableOpacity>
        {expiresAt ? (
          <TouchableOpacity disabled={busy} onPress={() => save(null)} hitSlop={6}>
            <Text style={s.link}>Retirer la date</Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity disabled={busy} onPress={() => setEditing(false)} hitSlop={6}>
          <Text style={s.cancel}>Annuler</Text>
        </TouchableOpacity>
      </View>
      {error ? <Text style={s.error}>{error}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  badge: { flexDirection: "row", alignItems: "center", gap: 4, alignSelf: "flex-start", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, marginTop: 4 },
  badgeText: { fontSize: 11, fontWeight: "500" },
  editor: { marginTop: 8, gap: 8 },
  input: { borderWidth: 1, borderColor: colors.gray[200], borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, fontSize: 14, color: colors.gray[900], width: 140 },
  inputError: { borderColor: colors.red[400] },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 },
  chip: { backgroundColor: colors.gray[100], borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  chipText: { fontSize: 12, color: colors.gray[700] },
  save: { backgroundColor: colors.primary[500], borderRadius: 8, paddingHorizontal: 12, paddingVertical: 7, minWidth: 96, alignItems: "center" },
  saveText: { color: colors.white, fontWeight: "700", fontSize: 12 },
  disabled: { opacity: 0.5 },
  link: { fontSize: 12, color: colors.gray[700], textDecorationLine: "underline" },
  cancel: { fontSize: 12, color: colors.gray[500] },
  error: { fontSize: 12, color: colors.red[600] },
});
