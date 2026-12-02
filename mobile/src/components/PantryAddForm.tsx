import { useState } from "react";
import { View, Text, TextInput, TouchableOpacity, StyleSheet, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { apiRequest, apiUrl } from "../lib/api";
import { expiryShortcuts } from "../lib/expiry";
import { toDisplayDate, toIsoDate } from "../lib/date-input";
import { describePackage, formatAmount, pantryAddition, parseAmount, type PackagedProduct } from "../lib/package-size";
import { colors } from "../theme/colors";

/** Ajout d'un produit scanné au garde-manger : quantité réelle (emballages ou poids) et date de péremption. */
export function PantryAddForm({ product, today, onAdded }: {
  product: PackagedProduct & { id: number; name: string };
  today: string;
  onAdded: (summary: string) => void;
}) {
  const packaged = describePackage(product);
  const [amount, setAmount] = useState(packaged ? "1" : "");
  const [fallbackUnit, setFallbackUnit] = useState<"g" | "ml">("g");
  const [expiryText, setExpiryText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const addition = pantryAddition(product, parseAmount(amount), fallbackUnit);
  const expiresAt = toIsoDate(expiryText);
  const expiryInvalid = expiryText.trim() !== "" && !expiresAt;

  const submit = async () => {
    if (!addition || expiryInvalid) return;
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest(apiUrl("/api/pantry"), {
        method: "POST",
        body: JSON.stringify({ ingredient_id: product.id, ...addition, ...(expiresAt ? { expires_at: expiresAt } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.errors?.[0]?.message || "Ajout impossible.");
      onAdded(`${formatAmount(addition.quantity)} ${addition.unit} ajoutés · ${formatAmount(Number(data.item.quantity))} ${data.item.unit} en stock`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ajout impossible.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={s.box}>
      <Text style={s.title}>Ajouter au garde-manger</Text>
      {packaged ? (
        <View style={s.row}>
          <Text style={s.label}>Emballages ({packaged})</Text>
          <TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" style={[s.input, { width: 64 }]}
            accessibilityLabel="Nombre d'emballages" />
          {addition ? <Text style={s.hint}>= {formatAmount(addition.quantity)} {addition.unit}</Text> : null}
        </View>
      ) : (
        <>
          <View style={s.row}>
            <Text style={s.label}>Quantité</Text>
            <TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="500"
              style={[s.input, { width: 80 }]} accessibilityLabel="Quantité" />
            {(["g", "ml"] as const).map((unit) => (
              <TouchableOpacity key={unit} onPress={() => setFallbackUnit(unit)} style={[s.chip, fallbackUnit === unit && s.chipActive]}
                accessibilityState={{ selected: fallbackUnit === unit }}>
                <Text style={[s.chipText, fallbackUnit === unit && s.chipTextActive]}>{unit}</Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text style={s.hint}>Contenu de l'emballage inconnu : indiquez le poids ou le volume (voir l'étiquette).</Text>
        </>
      )}

      <View style={s.row}>
        <Text style={s.label}>Péremption</Text>
        <TextInput value={expiryText} onChangeText={setExpiryText} placeholder="JJ/MM/AAAA (facultatif)" maxLength={10}
          keyboardType="numbers-and-punctuation" style={[s.input, { flex: 1 }, expiryInvalid && expiryText.length >= 10 && s.inputError]}
          accessibilityLabel="Date de péremption" />
      </View>
      <View style={s.row}>
        {expiryShortcuts(today).map((shortcut) => (
          <TouchableOpacity key={shortcut.label} style={s.chip} onPress={() => setExpiryText(toDisplayDate(shortcut.date))}>
            <Text style={s.chipText}>{shortcut.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      {error ? <Text style={s.error}>{error}</Text> : null}
      <TouchableOpacity style={[s.addBtn, (!addition || expiryInvalid || busy) && s.disabled]} disabled={!addition || expiryInvalid || busy} onPress={submit}>
        {busy ? <ActivityIndicator color={colors.white} /> : (
          <>
            <Ionicons name="add-circle" size={22} color={colors.white} />
            <Text style={s.addText}>Ajouter au garde-manger</Text>
          </>
        )}
      </TouchableOpacity>
    </View>
  );
}

const s = StyleSheet.create({
  box: { width: "100%", marginTop: 16, gap: 10, borderWidth: 1, borderColor: colors.gray[100], borderRadius: 14, padding: 12 },
  title: { fontSize: 14, fontWeight: "700", color: colors.gray[900] },
  row: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 },
  label: { fontSize: 13, color: colors.gray[700] },
  hint: { fontSize: 12, color: colors.gray[500] },
  input: { borderWidth: 1, borderColor: colors.gray[200], borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6, fontSize: 14, color: colors.gray[900] },
  inputError: { borderColor: colors.red[400] },
  chip: { backgroundColor: colors.gray[100], borderRadius: 8, paddingHorizontal: 10, paddingVertical: 6 },
  chipActive: { backgroundColor: colors.primary[500] },
  chipText: { fontSize: 12, color: colors.gray[700] },
  chipTextActive: { color: colors.white, fontWeight: "700" },
  error: { fontSize: 12, color: colors.red[600] },
  addBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, backgroundColor: colors.primary[500], borderRadius: 14, paddingVertical: 14 },
  addText: { color: colors.white, fontSize: 15, fontWeight: "700" },
  disabled: { opacity: 0.5 },
});
