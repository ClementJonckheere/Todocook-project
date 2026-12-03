import { useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { apiRequest, apiUrl } from "../../lib/api";
import { expiryShortcuts } from "../../lib/expiry";
import { toDisplayDate, toIsoDate } from "../../lib/date-input";
import { describePackage, formatAmount, pantryAddition, parseAmount, type PackagedProduct } from "../../lib/package-size";
import { unitLabel } from "../../lib/units";
import { dateInput, decimalInput, sheetStyles, TONES } from "../pantry/PantryItemSheet";
import { colors } from "../../theme/colors";
import { fonts, numeric } from "../../theme/typography";

/**
 * Scanner → garde-manger : nombre d'emballages (taille connue) ou poids/volume saisi, date facultative.
 * Le bouton annonce le résultat : « Ajouter 800 g au garde-manger ».
 */
export function ScanStockForm({ product, today, onDone }: {
  product: PackagedProduct & { id: number; name: string };
  today: string;
  onDone: (message: string) => void;
}) {
  const packaged = describePackage(product);
  const [amount, setAmount] = useState(packaged ? "1" : "");
  const [fallbackUnit, setFallbackUnit] = useState<"g" | "ml">("g");
  const [dateText, setDateText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const count = parseAmount(amount);
  const addition = pantryAddition(product, count, fallbackUnit);
  const expiresAt = dateText.trim() === "" ? null : toIsoDate(dateText);
  const dateValid = dateText.trim() === "" || expiresAt !== null;
  const step = (delta: number) => setAmount(String(Math.min(20, Math.max(1, (Number.isFinite(count) ? Math.round(count) : 0) + delta))));

  const submit = async () => {
    if (!addition || !dateValid) return;
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest(apiUrl("/api/pantry"), {
        method: "POST",
        body: JSON.stringify({ ingredient_id: product.id, ...addition, ...(expiresAt ? { expires_at: expiresAt } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.errors?.[0]?.message || "Ajout impossible.");
      onDone(`${formatAmount(addition.quantity)} ${unitLabel(addition.unit, addition.quantity)} ajoutés · ${formatAmount(Number(data.item.quantity))} ${unitLabel(data.item.unit, Number(data.item.quantity))} en stock`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ajout impossible.");
    } finally {
      setBusy(false);
    }
  };

  const chip = (on: boolean, label: string, onPress: () => void) => (
    <Pressable key={label} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} aria-selected={on} style={[s.chip, on && s.chipOn]}>
      <Text style={[s.chipText, on && { color: colors.primary[700] }]}>{label}</Text>
    </Pressable>
  );

  return (
    <View style={{ gap: 16 }}>
      {packaged ? (
        <View style={s.row}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={s.label}>Emballages</Text>
            <Text style={s.hint}>{packaged} chacun{addition ? ` · ${formatAmount(addition.quantity)} ${addition.unit} au total` : ""}</Text>
          </View>
          <View style={s.stepper}>
            <Pressable onPress={() => step(-1)} accessibilityLabel="Un emballage de moins" accessibilityRole="button" style={s.stepBtn}>
              <Ionicons name="remove" size={16} color={colors.ink} />
            </Pressable>
            <TextInput
              accessibilityLabel="Nombre d’emballages"
              keyboardType="decimal-pad"
              value={amount}
              onChangeText={(text) => setAmount(decimalInput(text).slice(0, 5))}
              style={[s.input, { width: 44, textAlign: "center" }]}
              selectTextOnFocus
            />
            <Pressable onPress={() => step(1)} accessibilityLabel="Un emballage de plus" accessibilityRole="button" style={s.stepBtn}>
              <Ionicons name="add" size={16} color={colors.ink} />
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={{ gap: 8 }}>
          <View style={s.row}>
            <Text style={s.label}>Quantité</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={[s.field, s.fieldFocus]}>
                <TextInput
                  accessibilityLabel="Quantité"
                  keyboardType="decimal-pad"
                  placeholder="500"
                  placeholderTextColor={colors.warm[600]}
                  value={amount}
                  onChangeText={(text) => setAmount(decimalInput(text).slice(0, 7))}
                  style={[s.input, { width: 64 }]}
                />
              </View>
              {(["g", "ml"] as const).map((unit) => chip(fallbackUnit === unit, unit, () => setFallbackUnit(unit)))}
            </View>
          </View>
          <Text style={s.hint}>Contenu de l’emballage inconnu : indiquez le poids ou le volume (voir l’étiquette).</Text>
        </View>
      )}

      <View style={{ gap: 8 }}>
        <View style={s.row}>
          <Text style={s.label}>À consommer avant <Text style={s.optional}>(facultatif)</Text></Text>
          <View style={[s.field, { height: 44 }, !dateValid && { borderColor: colors.red[600] }]}>
            <TextInput
              accessibilityLabel="Date sur l’emballage, au format jour mois année"
              keyboardType="number-pad"
              placeholder="JJ/MM/AAAA"
              placeholderTextColor={colors.warm[600]}
              value={dateText}
              onChangeText={(text) => setDateText(dateInput(text))}
              style={[s.input, { width: 108, textAlign: "center", fontSize: 15 }]}
            />
          </View>
        </View>
        <View style={s.chips}>
          {expiryShortcuts(today).map((shortcut) =>
            chip(expiresAt === shortcut.date, shortcut.label, () => setDateText(expiresAt === shortcut.date ? "" : toDisplayDate(shortcut.date))))}
        </View>
      </View>

      {error ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>{error}</Text> : null}
      <Pressable disabled={!addition || !dateValid || busy} onPress={submit} accessibilityRole="button" style={({ pressed }) => [s.primary, (!addition || !dateValid || busy) && s.disabled, pressed && { transform: [{ scale: 0.98 }] }]}>
        <Text style={[s.primaryText, { fontSize: 16 }]}>
          {addition ? `Ajouter ${formatAmount(addition.quantity)} ${unitLabel(addition.unit, addition.quantity)} au garde-manger` : "Ajouter au garde-manger"}
        </Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  ...sheetStyles,
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" },
  hint: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted, ...numeric },
  optional: { fontFamily: fonts.regular, color: colors.muted },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  stepper: { flexDirection: "row", alignItems: "center", gap: 4, borderRadius: 999, backgroundColor: colors.warm[50], padding: 6 },
  stepBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
});
