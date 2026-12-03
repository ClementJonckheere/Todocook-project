import { useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Crypto from "expo-crypto";
import { apiRequest, apiUrl } from "../../lib/api";
import { journalPantryMessage, MEAL_LABELS, type MealType } from "../../lib/food-journal";
import { formatAmount } from "../../lib/package-size";
import { unitLabel } from "../../lib/units";
import { decimalInput, sheetStyles, TONES } from "../pantry/PantryItemSheet";
import { colors } from "../../theme/colors";
import { fonts, numeric } from "../../theme/typography";

/** Repas proposé selon l'heure (modifiable). */
export function mealForHour(hour: number): MealType {
  if (hour < 10) return "petit-dejeuner";
  if (hour < 15) return "dejeuner";
  if (hour < 18) return "collation";
  return "diner";
}

const SHORT_LABELS: Record<MealType, string> = {
  "petit-dejeuner": "Petit-déj.",
  dejeuner: "Déjeuner",
  diner: "Dîner",
  collation: "Collation",
};

/**
 * Scanner → journal : grammes mangés tapés au clavier (la balance affiche 73 g ? on recopie 73),
 * boutons ±10 g, repas, « Pris dans mon garde-manger » si le produit est en stock.
 */
export function ScanJournalForm({ product, day, nutritionComplete, onDone }: {
  product: { id: number; name: string; calories: number | null };
  day: string;
  nutritionComplete: boolean;
  onDone: (message: string) => void;
}) {
  const [gramsText, setGramsText] = useState("");
  const [meal, setMeal] = useState<MealType>(() => mealForHour(new Date().getHours()));
  const [stock, setStock] = useState<{ quantity: number; unit: string } | null>(null);
  const [fromPantry, setFromPantry] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Clé d'idempotence : un nouvel envoi après une coupure réseau ne crée pas de doublon
  const entryKey = useRef("");

  // Le produit est-il au frais dans le garde-manger ?
  useEffect(() => {
    let active = true;
    apiRequest(apiUrl("/api/pantry"))
      .then((res) => (res.ok ? res.json() : []))
      .then((items: { ingredient_id: number; quantity: number; unit: string; storage?: string }[]) => {
        if (!active || !Array.isArray(items)) return;
        const line = items.find((item) => item.ingredient_id === product.id && (item.storage ?? "frais") === "frais" && Number(item.quantity) > 0);
        setStock(line ? { quantity: Number(line.quantity), unit: line.unit } : null);
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [product.id]);

  const parsed = Number(gramsText.replace(",", "."));
  const grams = Number.isFinite(parsed) && parsed > 0 && parsed <= 10000 ? parsed : 0;
  const step = (delta: number) => setGramsText(String(Math.min(10000, Math.max(10, Math.round(grams + delta)))));
  const kcal = product.calories !== null ? Math.round((product.calories * grams) / 100) : null;

  const submit = async () => {
    if (!grams) return;
    setBusy(true);
    setError("");
    if (!entryKey.current) entryKey.current = Crypto.randomUUID();
    try {
      const res = await apiRequest(apiUrl("/api/food-journal"), {
        method: "POST",
        body: JSON.stringify({ date: day, meal_type: meal, grams, ingredient_id: product.id, entry_key: entryKey.current, ...(stock ? { from_pantry: fromPantry } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.errors?.[0]?.message || "Ajout impossible.");
      onDone([`${formatAmount(grams)} g de ${product.name} ajoutés au journal (${MEAL_LABELS[meal].toLowerCase()}).`, journalPantryMessage(data.pantry)].filter(Boolean).join(" "));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ajout impossible.");
    } finally {
      setBusy(false);
    }
  };

  if (!nutritionComplete) {
    return (
      <Text accessibilityLiveRegion="polite" style={[s.notice, TONES.warning, { fontSize: 14 }]}>
        Valeurs nutritionnelles incomplètes sur Open Food Facts : ce produit ne peut pas être ajouté au journal.
        Cherchez un aliment équivalent par son nom dans le journal.
      </Text>
    );
  }

  return (
    <View style={{ gap: 16 }}>
      <View style={s.row}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={s.label}>Quantité mangée</Text>
          <Text style={s.hint}>{kcal !== null && grams ? `${kcal} kcal` : "En grammes"}</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable onPress={() => step(-10)} accessibilityLabel="10 g de moins" accessibilityRole="button" style={s.round}>
            <Ionicons name="remove" size={16} color={colors.ink} />
          </Pressable>
          <View style={[s.field, s.fieldFocus]}>
            <TextInput
              accessibilityLabel="Quantité mangée en grammes"
              keyboardType="decimal-pad"
              placeholder="60"
              placeholderTextColor={colors.warm[600]}
              value={gramsText}
              onChangeText={(text) => setGramsText(decimalInput(text).slice(0, 6))}
              style={[s.input, { width: 56, fontSize: 20 }]}
            />
            <Text style={s.gram}>g</Text>
          </View>
          <Pressable onPress={() => step(10)} accessibilityLabel="10 g de plus" accessibilityRole="button" style={s.round}>
            <Ionicons name="add" size={16} color={colors.ink} />
          </Pressable>
        </View>
      </View>

      <View style={s.chips} accessibilityLabel="Repas">
        {(Object.keys(SHORT_LABELS) as MealType[]).map((value) => {
          const on = meal === value;
          return (
            <Pressable key={value} onPress={() => setMeal(value)} accessibilityRole="button" accessibilityState={{ selected: on }} aria-selected={on} style={[s.chip, on && s.chipOn]}>
              <Text style={[s.chipText, on && { color: colors.primary[700] }]}>{SHORT_LABELS[value]}</Text>
            </Pressable>
          );
        })}
      </View>

      {stock && (
        <Pressable onPress={() => setFromPantry(!fromPantry)} accessibilityRole="checkbox" accessibilityState={{ checked: fromPantry }} aria-checked={fromPantry} style={s.check}>
          <View style={[s.box, fromPantry && s.boxOn]}>
            {fromPantry && <Ionicons name="checkmark" size={15} color={colors.white} />}
          </View>
          <Text style={s.checkText}>
            Pris dans mon garde-manger <Text style={{ color: colors.muted }}>({formatAmount(stock.quantity)} {unitLabel(stock.unit, stock.quantity)} en stock)</Text>
          </Text>
        </Pressable>
      )}

      {error ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>{error}</Text> : null}
      <Pressable disabled={!grams || busy} onPress={submit} accessibilityRole="button" style={({ pressed }) => [s.primary, (!grams || busy) && s.disabled, pressed && { transform: [{ scale: 0.98 }] }]}>
        <Text style={[s.primaryText, { fontSize: 16 }]}>{grams ? `Ajouter ${formatAmount(grams)} g au journal` : "Indiquez la quantité mangée"}</Text>
      </Pressable>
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
  checkText: { flex: 1, fontFamily: fonts.regular, fontSize: 14, color: colors.ink },
});
