import { useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import * as Haptics from "expo-haptics";
import { apiRequest, apiUrl } from "../../lib/api";
import { unitLabel } from "../../lib/units";
import { extraUnitChoices, type ShoppingExtra } from "../../lib/shopping-extras";
import { BottomSheet } from "../ui/BottomSheet";
import { decimalInput, parseAmount, sheetStyles, TONES } from "../pantry/PantryItemSheet";
import { colors } from "../../theme/colors";

/** Modification de la quantité (et de l'unité) d'un article ajouté à la liste de courses. */
export function EditShoppingExtraSheet({ extra, onClose, onSaved }: {
  extra: ShoppingExtra | null;
  onClose: () => void;
  onSaved: (extra: ShoppingExtra) => void;
}) {
  return (
    <BottomSheet open={extra !== null} title={extra?.name ?? ""} onClose={onClose}>
      {/* Remonté pour chaque article : le formulaire repart de ses valeurs */}
      {extra ? <EditForm key={extra.id} extra={extra} onClose={onClose} onSaved={onSaved} /> : null}
    </BottomSheet>
  );
}

function EditForm({ extra, onClose, onSaved }: { extra: ShoppingExtra; onClose: () => void; onSaved: (extra: ShoppingExtra) => void }) {
  const [amount, setAmount] = useState(extra.quantity === null ? "" : String(extra.quantity).replace(".", ","));
  const [unit, setUnit] = useState<string | null>(extra.unit);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const quantity = parseAmount(amount);
  const hasQuantity = amount.trim() !== "";
  const valid = !hasQuantity || (Number.isFinite(quantity) && quantity > 0 && quantity <= 100000);

  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest(apiUrl(`/api/shopping-list/extras/${extra.id}`), {
        method: "PATCH",
        body: JSON.stringify({ quantity: hasQuantity ? quantity : null, unit }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data?.id !== "number") throw new Error(data?.error || data?.errors?.[0]?.message || "Modification impossible.");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onSaved(data as ShoppingExtra);
      onClose();
    } catch (err) {
      setError(err instanceof TypeError ? "Connexion interrompue : la quantité n’a pas été modifiée." : err instanceof Error ? err.message : "Modification impossible.");
    } finally {
      setBusy(false);
    }
  };

  const chip = (value: string | null, label: string) => {
    const on = unit === value;
    return (
      <Pressable key={label} onPress={() => setUnit(value)} accessibilityRole="button" accessibilityState={{ selected: on }} aria-selected={on} style={[s.chip, on && s.chipOn]}>
        <Text style={[s.chipText, on && { color: colors.primary[700] }]}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <View style={s.form}>
      <View style={{ gap: 8 }}>
        <Text style={s.label}>Quantité</Text>
        <View style={[s.field, s.fieldFocus, { alignSelf: "flex-start" }]}>
          <TextInput
            accessibilityLabel="Quantité"
            keyboardType="decimal-pad"
            value={amount}
            onChangeText={(text) => setAmount(decimalInput(text))}
            onSubmitEditing={save}
            placeholder="Sans quantité"
            placeholderTextColor={colors.warm[600]}
            style={[s.input, { width: 120 }]}
            autoFocus
          />
        </View>
      </View>
      <View style={{ gap: 8 }}>
        <Text style={s.label}>Unité</Text>
        <View style={s.chips} accessibilityRole="radiogroup" accessibilityLabel="Unité">
          {chip(null, "Aucune")}
          {extraUnitChoices(extra.unit).map((value) => chip(value, unitLabel(value, quantity || 0)))}
        </View>
      </View>
      {!valid ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>Quantité invalide.</Text> : null}
      {error ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>{error}</Text> : null}
      <View style={{ flexDirection: "row", gap: 10 }}>
        <Pressable disabled={!valid || busy} onPress={save} accessibilityRole="button" style={[s.primary, { flex: 1, height: 48 }, (!valid || busy) && s.disabled]}>
          <Text style={[s.primaryText, { fontSize: 15 }]}>Enregistrer</Text>
        </Pressable>
        <Pressable onPress={onClose} accessibilityRole="button" style={[s.ghost, { height: 48 }]}>
          <Text style={s.ghostText}>Annuler</Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  ...sheetStyles,
  form: { gap: 16, paddingBottom: 8 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
});
