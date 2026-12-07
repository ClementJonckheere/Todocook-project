import { useEffect, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { apiRequest, apiUrl } from "../../lib/api";
import { unitLabel } from "../../lib/units";
import { newRequestId, readAddResponse, type AddOutcome, type ShoppingExtra } from "../../lib/shopping-extras";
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

/** Ajout envoyé dont le résultat n'est pas encore confirmé : renvoyé tel quel, avec le même identifiant */
interface PendingAdd {
  id: string;
  key: string;
  body: Record<string, unknown>;
  label: string;
}

/**
 * Ajout d'un article à la liste de courses de la semaine : un ingrédient du catalogue
 * (quantité facultative) ou un texte libre (« éponges »).
 * Chaque ajout porte un identifiant, réutilisé quand on le renvoie : après une coupure, l'article
 * est « à vérifier » et le renvoi ne peut pas l'ajouter deux fois.
 */
export function AddShoppingExtraSheet({ open, week, onClose, onAdded, onUnsure }: {
  open: boolean;
  /** Lundi de la semaine */
  week: string;
  onClose: () => void;
  onAdded: (extra: ShoppingExtra) => void;
  /** Fermée sans savoir si le dernier ajout a été enregistré : la liste doit être rechargée */
  onUnsure?: () => void;
}) {
  const [query, setQuery] = useState("");
  // failed : la recherche a échoué (panne, coupure) : ce n'est pas un catalogue vide
  const [results, setResults] = useState<{ query: string; items: Ingredient[]; failed: boolean }>({ query: "", items: [], failed: false });
  const [searchAttempt, setSearchAttempt] = useState(0);
  const [selected, setSelected] = useState<Ingredient | null>(null);
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState("g");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<PendingAdd | null>(null);
  const [unsure, setUnsure] = useState(false);

  const term = query.trim();
  useEffect(() => {
    if (term.length < 2) return;
    let active = true;
    const timer = setTimeout(() => {
      apiRequest(apiUrl(`/api/ingredients?search=${encodeURIComponent(term)}`))
        .then(async (res) => {
          const data = await res.json().catch(() => null);
          if (!res.ok || !Array.isArray(data)) throw new Error("Catalogue indisponible");
          if (active) setResults({ query: term, items: data.slice(0, 20), failed: false });
        })
        .catch(() => { if (active) setResults({ query: term, items: [], failed: true }); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [term, searchAttempt]);
  const searched = term.length >= 2 && results.query === term;
  const searchFailed = searched && results.failed;
  const items = searched ? results.items : [];
  const retrySearch = () => {
    setResults({ query: "", items: [], failed: false });
    setSearchAttempt((n) => n + 1);
  };

  const quantity = parseAmount(amount);
  const hasQuantity = amount.trim() !== "";
  const validQuantity = !hasQuantity || (Number.isFinite(quantity) && quantity > 0 && quantity <= 100000);

  const reset = () => { setSelected(null); setAmount(""); setError(""); setQuery(""); setPending(null); setUnsure(false); };
  const close = () => {
    if (unsure) onUnsure?.();
    reset();
    onClose();
  };

  const pick = (ingredient: Ingredient) => {
    setSelected(ingredient);
    setUnit(unitsFor(ingredient)[0]);
    setAmount("");
    setError("");
  };

  // Le même ajout renvoyé garde son identifiant : le serveur ne l'applique qu'une fois
  const save = async (body: Record<string, unknown>, label: string) => {
    const key = JSON.stringify({ week, ...body });
    const attempt = pending?.key === key ? pending : { id: newRequestId(), key, body, label };
    setPending(attempt);
    setBusy(true);
    setError("");
    let outcome: AddOutcome;
    try {
      const res = await apiRequest(apiUrl("/api/shopping-list/extras"), {
        method: "POST",
        body: JSON.stringify({ week, ...body, request_id: attempt.id }),
      });
      outcome = await readAddResponse(res);
    } catch {
      outcome = { kind: "unsure" };
    }
    setBusy(false);
    if (outcome.kind === "saved") {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onAdded(outcome.extra);
      reset();
      onClose();
    } else if (outcome.kind === "refused") {
      setUnsure(false);
      setError(outcome.message);
    } else {
      setUnsure(true);
    }
  };

  const addIngredient = () => {
    if (!selected || !validQuantity) return;
    save({ ingredient_id: selected.id, ...(hasQuantity ? { quantity, unit } : {}) },
      hasQuantity ? `${quantity.toLocaleString("fr-FR")} ${unitLabel(unit, quantity)} de ${selected.name}` : selected.name);
  };

  return (
    <BottomSheet open={open} title={unsure ? "Ajout à vérifier" : selected ? selected.name : "Ajouter à la liste"} onClose={close}>
      {unsure && pending ? (
        <View style={s.form}>
          <View accessibilityRole="alert" style={[s.unsure, { backgroundColor: TONES.warning.backgroundColor }]}>
            <Ionicons name="alert-circle-outline" size={20} color={TONES.warning.color} />
            <Text style={[s.unsureText, { color: TONES.warning.color }]}>
              La connexion a été coupée avant la réponse : <Text style={{ fontFamily: fonts.semibold }}>« {pending.label} »</Text> a peut-être déjà été ajouté.
              Vérifiez l’ajout : s’il est déjà enregistré, il ne sera pas compté deux fois.
            </Text>
          </View>
          <Pressable disabled={busy} onPress={() => save(pending.body, pending.label)} accessibilityRole="button" style={[s.primary, { height: 48 }, busy && s.disabled]}>
            <Text style={[s.primaryText, { fontSize: 15 }]}>{busy ? "Vérification…" : "Vérifier l’ajout"}</Text>
          </Pressable>
        </View>
      ) : !selected ? (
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
              onSubmitEditing={() => { if (term && !busy) save({ name: term }, term); }}
            />
          </View>
          {term ? (
            <Pressable disabled={busy} onPress={() => save({ name: term }, term)} accessibilityRole="button" style={[s.free, busy && s.disabled]}>
              <Ionicons name="add" size={20} color={colors.primary[700]} />
              <Text style={s.freeText}>Ajouter « {term} »</Text>
            </Pressable>
          ) : null}
          {error ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>{error}</Text> : null}
          {items.length > 0 && <Text style={s.section}>DANS LE CATALOGUE</Text>}
          {searchFailed ? (
            <View accessibilityRole="alert" style={s.unavailable}>
              <Text style={s.unavailableText}>
                <Text style={{ fontFamily: fonts.semibold, color: colors.ink }}>Catalogue indisponible.</Text> Vous pouvez quand même l’ajouter tel quel.
              </Text>
              <Pressable onPress={retrySearch} accessibilityRole="button" style={s.retry}>
                <Text style={s.retryText}>Réessayer</Text>
              </Pressable>
            </View>
          ) : searched && items.length === 0 ? <Text accessibilityLiveRegion="polite" style={s.muted}>Aucun ingrédient du catalogue : ajoutez-le tel quel.</Text> : null}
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
  unavailable: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 16, backgroundColor: colors.warm[50], paddingHorizontal: 16, paddingVertical: 12 },
  unavailableText: { flex: 1, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.muted },
  retry: { height: 36, borderRadius: 999, borderWidth: 1.5, borderColor: colors.warm[300], backgroundColor: colors.white, justifyContent: "center", paddingHorizontal: 14 },
  retryText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  unsure: { flexDirection: "row", gap: 12, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 14 },
  unsureText: { flex: 1, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
});
