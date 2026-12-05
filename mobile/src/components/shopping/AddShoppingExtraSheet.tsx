import { useEffect, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { apiRequest, apiUrl } from "../../lib/api";
import { unitLabel } from "../../lib/units";
import type { ShoppingExtra } from "../../lib/shopping-extras";
import { BottomSheet } from "../ui/BottomSheet";
import { decimalInput, parseAmount, sheetStyles, TONES } from "../pantry/PantryItemSheet";
import { colors } from "../../theme/colors";
import { fonts } from "../../theme/typography";

interface Ingredient {
  id: number;
  name: string;
  brand: string | null;
  unit: string | null;
  category: string | null;
}

/** Unités proposées : celle du catalogue, plus kg pour ce qui se pèse. */
const unitsFor = (ingredient: Ingredient) => {
  const base = ingredient.unit || "g";
  return base === "g" ? ["g", "kg"] : [base];
};

/**
 * Ajout d'un article à la liste de courses de la semaine : un ingrédient du catalogue
 * (quantité facultative) ou un texte libre (« éponges »).
 */
export function AddShoppingExtraSheet({ open, week, onClose, onAdded }: {
  open: boolean;
  /** Lundi de la semaine */
  week: string;
  onClose: () => void;
  onAdded: (extra: ShoppingExtra) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ query: string; items: Ingredient[] }>({ query: "", items: [] });
  const [selected, setSelected] = useState<Ingredient | null>(null);
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState("g");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const term = query.trim();
  useEffect(() => {
    if (term.length < 2) return;
    let active = true;
    const timer = setTimeout(() => {
      apiRequest(apiUrl(`/api/ingredients?search=${encodeURIComponent(term)}`))
        .then((res) => (res.ok ? res.json() : []))
        .then((data) => { if (active) setResults({ query: term, items: Array.isArray(data) ? data.slice(0, 20) : [] }); })
        .catch(() => { if (active) setResults({ query: term, items: [] }); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [term]);
  const searched = term.length >= 2 && results.query === term;
  const items = searched ? results.items : [];

  const quantity = parseAmount(amount);
  const hasQuantity = amount.trim() !== "";
  const validQuantity = !hasQuantity || (Number.isFinite(quantity) && quantity > 0 && quantity <= 100000);

  const close = () => {
    setSelected(null); setAmount(""); setError(""); setQuery("");
    onClose();
  };

  const pick = (ingredient: Ingredient) => {
    setSelected(ingredient);
    setUnit(unitsFor(ingredient)[0]);
    setAmount("");
    setError("");
  };

  const save = async (body: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest(apiUrl("/api/shopping-list/extras"), {
        method: "POST",
        body: JSON.stringify({ week, ...body }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data?.id !== "number") throw new Error(data?.error || data?.errors?.[0]?.message || "Ajout impossible.");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onAdded(data as ShoppingExtra);
      close();
    } catch (err) {
      setError(err instanceof TypeError ? "Connexion interrompue : l’article n’a pas été ajouté." : err instanceof Error ? err.message : "Ajout impossible.");
    } finally {
      setBusy(false);
    }
  };

  const addIngredient = () => {
    if (!selected || !validQuantity) return;
    save({ ingredient_id: selected.id, ...(hasQuantity ? { quantity, unit } : {}) });
  };

  return (
    <BottomSheet open={open} title={selected ? selected.name : "Ajouter à la liste"} onClose={close}>
      {!selected ? (
        <View style={s.form}>
          <View style={s.search}>
            <Ionicons name="search" size={18} color={colors.muted} />
            <TextInput
              accessibilityLabel="Article à acheter"
              value={query}
              onChangeText={setQuery}
              maxLength={100}
              placeholder="Riz, lait, éponges…"
              placeholderTextColor={colors.muted}
              style={s.searchInput}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={() => { if (term && !busy) save({ name: term }); }}
            />
          </View>
          {term ? (
            <Pressable disabled={busy} onPress={() => save({ name: term })} accessibilityRole="button" style={[s.free, busy && s.disabled]}>
              <Ionicons name="add" size={20} color={colors.primary[700]} />
              <Text style={s.freeText}>Ajouter « {term} »</Text>
            </Pressable>
          ) : null}
          {error ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>{error}</Text> : null}
          {items.length > 0 && <Text style={s.section}>DANS LE CATALOGUE</Text>}
          {searched && items.length === 0 && <Text accessibilityLiveRegion="polite" style={s.muted}>Aucun ingrédient du catalogue : ajoutez-le tel quel.</Text>}
          <View>
            {items.map((ingredient, index) => (
              <Pressable key={ingredient.id} onPress={() => pick(ingredient)} accessibilityRole="button" style={[s.result, index > 0 && s.resultBorder]}>
                <Text style={s.resultName}>{ingredient.name}</Text>
                {ingredient.brand || ingredient.category ? <Text style={s.muted}>{ingredient.brand ?? ingredient.category}</Text> : null}
              </Pressable>
            ))}
          </View>
        </View>
      ) : (
        <View style={s.form}>
          <View style={s.row}>
            <Text style={s.label}>Quantité <Text style={s.optional}>(facultatif)</Text></Text>
            <View style={s.inline}>
              <View style={[s.field, s.fieldFocus]}>
                <TextInput
                  accessibilityLabel="Quantité"
                  keyboardType="decimal-pad"
                  value={amount}
                  onChangeText={(text) => setAmount(decimalInput(text))}
                  placeholder="500"
                  placeholderTextColor={colors.warm[600]}
                  style={[s.input, { width: 64 }]}
                  autoFocus
                />
              </View>
              {unitsFor(selected).map((value) => {
                const on = unit === value;
                return (
                  <Pressable key={value} onPress={() => setUnit(value)} accessibilityRole="button" accessibilityState={{ selected: on }} aria-selected={on} style={[s.chip, on && s.chipOn]}>
                    <Text style={[s.chipText, on && { color: colors.primary[700] }]}>{unitLabel(value, quantity || 0)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          {!validQuantity ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>Quantité invalide.</Text> : null}
          {error ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>{error}</Text> : null}
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Pressable disabled={!validQuantity || busy} onPress={addIngredient} accessibilityRole="button" style={[s.primary, { flex: 1, height: 48 }, (!validQuantity || busy) && s.disabled]}>
              <Text style={[s.primaryText, { fontSize: 15 }]}>
                {hasQuantity && validQuantity ? `Ajouter ${quantity.toLocaleString("fr-FR")} ${unitLabel(unit, quantity)}` : "Ajouter à la liste"}
              </Text>
            </Pressable>
            <Pressable onPress={() => setSelected(null)} accessibilityRole="button" style={[s.ghost, { height: 48 }]}>
              <Text style={s.ghostText}>Retour</Text>
            </Pressable>
          </View>
        </View>
      )}
    </BottomSheet>
  );
}

const s = StyleSheet.create({
  ...sheetStyles,
  form: { gap: 14, paddingBottom: 8 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" },
  inline: { flexDirection: "row", alignItems: "center", gap: 8 },
  optional: { fontFamily: fonts.regular, color: colors.muted },
  search: { height: 48, borderRadius: 999, backgroundColor: colors.warm[50], flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16 },
  searchInput: { flex: 1, fontFamily: fonts.regular, fontSize: 16, color: colors.ink, paddingVertical: 0 },
  free: { minHeight: 52, borderRadius: 18, backgroundColor: colors.primary[100], flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 },
  freeText: { flex: 1, fontFamily: fonts.semibold, fontSize: 15, color: colors.primary[700] },
  section: { fontFamily: fonts.semibold, fontSize: 11, letterSpacing: 0.6, color: colors.muted, paddingHorizontal: 4 },
  muted: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  result: { minHeight: 52, justifyContent: "center", paddingVertical: 6 },
  resultBorder: { borderTopWidth: 1, borderTopColor: colors.warm[100] },
  resultName: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
});
