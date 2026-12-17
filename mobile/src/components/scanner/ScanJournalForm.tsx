import { useRef, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Crypto from "expo-crypto";
import { apiRequest, apiUrl } from "../../lib/api";
import { journalPantryMessage, journalUnit, MEAL_LABELS, type MealType } from "../../lib/food-journal";
import { formatAmount } from "../../lib/package-size";
import { unitLabel } from "../../lib/units";
import { decimalInput, sheetStyles, TONES } from "../pantry/PantryItemSheet";
import { StockCheckAlert } from "../journal/StockCheckAlert";
import { usePantryStock } from "../journal/usePantryStock";
import { stockSettled, WITHOUT_DEDUCTION_NOTE } from "../../lib/pantry-stock";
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
 * Un produit vendu en ml (boisson, valeurs pour 100 ml) se saisit en ml : « J'ai bu 200 ml ».
 */
export function ScanJournalForm({ product, day, nutritionComplete, onDone, initialAmount, initialMeal }: {
  product: { id: number; name: string; calories: number | null; package_unit?: string | null };
  day: string;
  nutritionComplete: boolean;
  onDone: (message: string) => void;
  /** Quantité proposée (« Que puis-je manger maintenant ? ») */
  initialAmount?: number;
  /** Repas proposé ; sinon, celui de l'heure */
  initialMeal?: MealType;
}) {
  const [gramsText, setGramsText] = useState(initialAmount ? String(initialAmount) : "");
  const [meal, setMeal] = useState<MealType>(() => initialMeal ?? mealForHour(new Date().getHours()));
  const { check, retry } = usePantryStock(product.id, nutritionComplete);
  const stock = check.status === "ready" ? check.line : null;
  const [fromPantry, setFromPantry] = useState(true);
  const [withoutDeduction, setWithoutDeduction] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Clé d'idempotence : un nouvel envoi après une coupure réseau ne crée pas de doublon
  const entryKey = useRef("");
  // Envoi sans réponse sûre (coupure, serveur en panne) : la saisie a peut-être été enregistrée, avec ou sans
  // retrait du stock. L'option est figée pour que le renvoi (même clé) corresponde à ce qui a été enregistré.
  const [locked, setLocked] = useState(false);

  const parsed = Number(gramsText.replace(",", "."));
  const grams = Number.isFinite(parsed) && parsed > 0 && parsed <= 10000 ? parsed : 0;
  const step = (change: number) => setGramsText(String(Math.min(10000, Math.max(10, Math.round(grams + change)))));
  const kcal = product.calories !== null ? Math.round((product.calories * grams) / 100) : null;
  const unit = journalUnit(product);
  const drink = unit === "ml";
  const delta = drink ? 50 : 10;

  const ready = grams > 0 && !busy && stockSettled(check, withoutDeduction);

  const submit = async () => {
    if (!grams || !stockSettled(check, withoutDeduction)) return;
    setBusy(true);
    setError("");
    if (!entryKey.current) entryKey.current = Crypto.randomUUID();
    let answered = false;
    try {
      const res = await apiRequest(apiUrl("/api/food-journal"), {
        method: "POST",
        body: JSON.stringify({ date: day, meal_type: meal, grams, unit, ingredient_id: product.id, entry_key: entryKey.current, ...(stock ? { from_pantry: fromPantry } : {}) }),
      });
      answered = res.status < 500;
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.errors?.[0]?.message || "Ajout impossible.");
      onDone([`${formatAmount(grams)} ${unit} de ${product.name} ajoutés au journal (${MEAL_LABELS[meal].toLowerCase()}).`, journalPantryMessage(data.pantry), check.status === "error" ? WITHOUT_DEDUCTION_NOTE : ""].filter(Boolean).join(" "));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ajout impossible.");
    } finally {
      if (!answered) setLocked(true);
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
          <Text style={s.label}>{drink ? "Quantité bue" : "Quantité mangée"}</Text>
          <Text style={s.hint}>{kcal !== null && grams ? `${kcal} kcal` : drink ? "En millilitres" : "En grammes"}</Text>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Pressable onPress={() => step(-delta)} accessibilityLabel={`${delta} ${unit} de moins`} accessibilityRole="button" style={s.round}>
            <Ionicons name="remove" size={16} color={colors.ink} />
          </Pressable>
          <View style={[s.field, s.fieldFocus]}>
            <TextInput
              accessibilityLabel={drink ? "Quantité bue en millilitres" : "Quantité mangée en grammes"}
              keyboardType="decimal-pad"
              placeholder={drink ? "200" : "60"}
              placeholderTextColor={colors.warm[600]}
              value={gramsText}
              onChangeText={(text) => setGramsText(decimalInput(text).slice(0, 6))}
              style={[s.input, { width: 56, fontSize: 20 }]}
            />
            <Text style={s.gram}>{unit}</Text>
          </View>
          <Pressable onPress={() => step(delta)} accessibilityLabel={`${delta} ${unit} de plus`} accessibilityRole="button" style={s.round}>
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
        <Pressable onPress={() => setFromPantry(!fromPantry)} disabled={locked} accessibilityRole="checkbox" accessibilityState={{ checked: fromPantry, disabled: locked }} aria-checked={fromPantry} style={[s.check, locked && { opacity: 0.6 }]}>
          <View style={[s.box, fromPantry && s.boxOn]}>
            {fromPantry && <Ionicons name="checkmark" size={15} color={colors.white} />}
          </View>
          <Text style={s.checkText}>
            Pris dans mon garde-manger <Text style={{ color: colors.muted }}>({formatAmount(stock.quantity)} {unitLabel(stock.unit, stock.quantity)} en stock)</Text>
          </Text>
        </Pressable>
      )}

      {check.status === "error" && <StockCheckAlert withoutDeduction={withoutDeduction} onToggle={() => setWithoutDeduction(!withoutDeduction)} onRetry={() => { setWithoutDeduction(false); retry(); }} />}
      {error ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>{error}</Text> : null}
      <Pressable disabled={!ready} onPress={submit} accessibilityRole="button" style={({ pressed }) => [s.primary, !ready && s.disabled, pressed && { transform: [{ scale: 0.98 }] }]}>
        <Text style={[s.primaryText, { fontSize: 16 }]}>{check.status === "loading" ? "Vérification du stock…" : grams ? (drink ? `J’ai bu ${formatAmount(grams)} ml` : `Ajouter ${formatAmount(grams)} g au journal`) : drink ? "Indiquez la quantité bue" : "Indiquez la quantité mangée"}</Text>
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
