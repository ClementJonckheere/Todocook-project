import { useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { apiRequest, apiUrl } from "../../lib/api";
import { journalPantryMessage, MEAL_LABELS, type MealType, type PantryMovement } from "../../lib/food-journal";
import { BottomSheet } from "../ui/BottomSheet";
import { decimalInput, sheetStyles, TONES } from "../pantry/PantryItemSheet";
import { StockCheckAlert } from "./StockCheckAlert";
import { usePantryStock } from "./usePantryStock";
import { stockSettled, WITHOUT_DEDUCTION_NOTE } from "../../lib/pantry-stock";
import { colors } from "../../theme/colors";
import { fonts, numeric } from "../../theme/typography";

export interface JournalEntry {
  id: number;
  ingredient_id: number | null;
  name: string;
  brand: string | null;
  grams: number;
  meal_type: MealType;
  calories_100g: number;
  protein_100g: number;
  carbs_100g: number;
  fat_100g: number;
  from_pantry: boolean;
  /** « ml » pour une boisson saisie en ml ; « g » sinon */
  unit?: "g" | "ml";
}

/** Fiche d'une saisie du journal : quantité, repas, garde-manger, suppression. */
export function JournalEntrySheet({ entry, onClose, onChanged }: {
  entry: JournalEntry | null;
  onClose: () => void;
  onChanged: (message: string, removedId?: number) => void;
}) {
  return (
    <BottomSheet open={entry !== null} title={entry?.name ?? "Saisie"} onClose={onClose}>
      {entry && <EntryForm key={entry.id} entry={entry} onClose={onClose} onChanged={onChanged} />}
    </BottomSheet>
  );
}

function EntryForm({ entry, onClose, onChanged }: { entry: JournalEntry; onClose: () => void; onChanged: (message: string, removedId?: number) => void }) {
  const [gramsText, setGramsText] = useState(String(entry.grams).replace(".", ","));
  const [meal, setMeal] = useState<MealType>(entry.meal_type);
  const [fromPantry, setFromPantry] = useState(entry.from_pantry);
  // La case « garde-manger » n'est proposée que si l'aliment y est (ou en avait déjà été retiré)
  const { check, retry } = usePantryStock(entry.ingredient_id, !entry.from_pantry);
  const inStock = entry.from_pantry || (check.status === "ready" && check.line !== null);
  const [withoutDeduction, setWithoutDeduction] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const parsed = Number(gramsText.replace(",", "."));
  const grams = Number.isFinite(parsed) && parsed > 0 && parsed <= 10000 ? parsed : 0;
  const unit = entry.unit ?? "g";
  const delta = unit === "ml" ? 50 : 10;
  const step = (change: number) => setGramsText(String(Math.min(10000, Math.max(10, Math.round(grams + change)))));
  const changed = grams > 0 && (grams !== entry.grams || meal !== entry.meal_type || fromPantry !== entry.from_pantry);
  const savable = changed && !busy && stockSettled(check, withoutDeduction);

  const run = async (path: string, init: RequestInit, success: (data: { pantry?: PantryMovement }) => string, removedId?: number) => {
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest(apiUrl(path), init);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "L’opération n’a pas abouti.");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onChanged(success(data), removedId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "L’opération n’a pas abouti.");
    } finally {
      setBusy(false);
    }
  };

  const save = () => run(
    "/api/food-journal",
    { method: "PATCH", body: JSON.stringify({ id: entry.id, grams, meal_type: meal, ...(inStock ? { from_pantry: fromPantry } : {}) }) },
    (data) => ["Saisie mise à jour.", journalPantryMessage(data.pantry), check.status === "error" ? WITHOUT_DEDUCTION_NOTE : ""].filter(Boolean).join(" ")
  );
  const remove = () => run(
    `/api/food-journal?id=${entry.id}`,
    { method: "DELETE" },
    (data) => [entry.from_pantry ? "Saisie supprimée et remise dans le garde-manger." : "Saisie supprimée.", journalPantryMessage(data.pantry)].filter(Boolean).join(" "),
    entry.id
  );

  return (
    <View style={{ gap: 16, paddingBottom: 8 }}>
      <View style={s.row}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.label}>{unit === "ml" ? "Quantité bue" : "Quantité mangée"}</Text>
          <Text style={s.hint}>{grams ? `${Math.round((entry.calories_100g * grams) / 100)} kcal` : unit === "ml" ? "En millilitres" : "En grammes"}</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable onPress={() => step(-delta)} accessibilityLabel={`${delta} ${unit} de moins`} accessibilityRole="button" style={s.round}>
            <Ionicons name="remove" size={16} color={colors.ink} />
          </Pressable>
          <View style={[s.field, s.fieldFocus]}>
            <TextInput
              accessibilityLabel={unit === "ml" ? "Quantité bue en millilitres" : "Quantité mangée en grammes"}
              keyboardType="decimal-pad"
              value={gramsText}
              onChangeText={(text) => setGramsText(decimalInput(text).slice(0, 6))}
              style={[s.input, { width: 56, fontSize: 20 }]}
              selectTextOnFocus
            />
            <Text style={s.gram}>{unit}</Text>
          </View>
          <Pressable onPress={() => step(delta)} accessibilityLabel={`${delta} ${unit} de plus`} accessibilityRole="button" style={s.round}>
            <Ionicons name="add" size={16} color={colors.ink} />
          </Pressable>
        </View>
      </View>

      <View style={s.chips} accessibilityLabel="Repas">
        {(Object.keys(MEAL_LABELS) as MealType[]).map((value) => {
          const on = meal === value;
          return (
            <Pressable key={value} onPress={() => setMeal(value)} accessibilityRole="button" accessibilityState={{ selected: on }} aria-selected={on} style={[s.chip, on && s.chipOn]}>
              <Text style={[s.chipText, on && { color: colors.primary[700] }]}>{MEAL_LABELS[value]}</Text>
            </Pressable>
          );
        })}
      </View>

      {inStock && (
        <Pressable onPress={() => setFromPantry(!fromPantry)} accessibilityRole="checkbox" accessibilityState={{ checked: fromPantry }} aria-checked={fromPantry} style={s.check}>
          <View style={[s.box, fromPantry && s.boxOn]}>
            {fromPantry && <Ionicons name="checkmark" size={15} color={colors.white} />}
          </View>
          <Text style={s.checkText}>Pris dans mon garde-manger</Text>
        </Pressable>
      )}

      {check.status === "error" && <StockCheckAlert withoutDeduction={withoutDeduction} onToggle={() => setWithoutDeduction(!withoutDeduction)} onRetry={() => { setWithoutDeduction(false); retry(); }} />}
      {error ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>{error}</Text> : null}
      <Pressable disabled={!savable} onPress={save} accessibilityRole="button" style={[s.primary, !savable && s.disabled]}>
        <Text style={[s.primaryText, { fontSize: 16 }]}>Enregistrer</Text>
      </Pressable>
      {!confirmDelete ? (
        <Pressable onPress={() => setConfirmDelete(true)} accessibilityRole="button" style={s.removeLink}>
          <Text style={s.removeText}>Supprimer la saisie</Text>
        </Pressable>
      ) : (
        <View style={s.confirm}>
          <Text style={s.checkText}>Supprimer cette saisie ?</Text>
          <Pressable disabled={busy} onPress={remove} accessibilityRole="button" style={s.danger}>
            <Text style={s.primaryText}>Supprimer</Text>
          </Pressable>
          <Pressable onPress={() => setConfirmDelete(false)} accessibilityRole="button" style={s.ghost}>
            <Text style={s.ghostText}>Non</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  ...sheetStyles,
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  hint: { fontFamily: fonts.regular, fontSize: 13, color: colors.muted, ...numeric },
  gram: { fontFamily: fonts.semibold, fontSize: 16, color: colors.muted },
  round: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.warm[50], alignItems: "center", justifyContent: "center" },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  check: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10 },
  box: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: colors.warm[500], backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: colors.primary[500], borderColor: colors.primary[500] },
  checkText: { flexShrink: 1, fontFamily: fonts.regular, fontSize: 14, color: colors.ink },
  removeLink: { height: 44, alignItems: "center", justifyContent: "center" },
  removeText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.red[700] },
  confirm: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  danger: { height: 40, borderRadius: 999, backgroundColor: colors.red[700], paddingHorizontal: 16, justifyContent: "center" },
});
