import { useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { apiRequest, apiUrl } from "../../lib/api";
import { expiryShortcuts } from "../../lib/expiry";
import { toDisplayDate, toIsoDate } from "../../lib/date-input";
import { unitLabel } from "../../lib/units";
import { isUnsureStatus, requestFor, type PendingRequest } from "../../lib/request-id";
import { clearUnsure, pantryScope, readUnsure, saveUnsure, type PantryWrite } from "../../lib/unsure-writes";
import { BottomSheet } from "../ui/BottomSheet";
import { dateInput, decimalInput, parseAmount, sheetStyles, TONES } from "./PantryItemSheet";
import { colors } from "../../theme/colors";
import { fonts } from "../../theme/typography";

interface Ingredient {
  id: number;
  name: string;
  brand: string | null;
  unit: string | null;
  category: string | null;
}

/** Unités proposées : celle du catalogue, plus g/kg pour ce qui se pèse. */
const unitsFor = (ingredient: Ingredient) => {
  const base = ingredient.unit || "g";
  return base === "g" ? ["g", "kg"] : [base, ...(base === "pièce" ? ["g"] : [])];
};

/** Ajout d'un aliment au garde-manger depuis le catalogue (le scanner reste à un appui). */
export function AddPantrySheet({ open, today, onClose, onAdded }: {
  open: boolean;
  today: string;
  onClose: () => void;
  onAdded: (message: string) => void;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ query: string; items: Ingredient[] }>({ query: "", items: [] });
  const [selected, setSelected] = useState<Ingredient | null>(null);
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState("g");
  const [dateText, setDateText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Ajout envoyé sans réponse sûre : renvoyé avec le même identifiant, il n'est jamais compté deux fois
  const [pending, setPending] = useState<PendingRequest | null>(null);
  const [unsure, setUnsure] = useState(false);
  // Lecture d'un ajout en attente de cet aliment (asynchrone) : l'ajout n'est possible qu'après
  const [restoring, setRestoring] = useState(false);
  const picked = useRef<number | null>(null);

  const term = query.trim();
  useEffect(() => {
    if (term.length < 2) return;
    let active = true;
    const timer = setTimeout(() => {
      apiRequest(apiUrl(`/api/ingredients?search=${encodeURIComponent(term)}`))
        .then((res) => (res.ok ? res.json() : []))
        .then((data) => { if (active) setResults({ query: term, items: Array.isArray(data) ? data : [] }); })
        .catch(() => { if (active) setResults({ query: term, items: [] }); });
    }, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [term]);
  const searched = term.length >= 2 && results.query === term;
  const items = searched ? results.items : [];

  const quantity = parseAmount(amount);
  const expiresAt = dateText.trim() === "" ? null : toIsoDate(dateText);
  const dateValid = dateText.trim() === "" || expiresAt !== null;
  const valid = selected !== null && Number.isFinite(quantity) && quantity > 0 && quantity <= 100000 && dateValid;

  const reset = () => { picked.current = null; setRestoring(false); setSelected(null); setAmount(""); setDateText(""); setError(""); setQuery(""); setPending(null); setUnsure(false); };
  const close = () => {
    // Fermée sans savoir si l'ajout a été enregistré : le garde-manger est rechargé pour le montrer
    if (unsure) onAdded("Garde-manger rechargé : vérifiez si l’aliment a été ajouté.");
    reset();
    onClose();
  };

  const pick = async (ingredient: Ingredient) => {
    setSelected(ingredient);
    setUnit(unitsFor(ingredient)[0]);
    setAmount("");
    setDateText("");
    setError("");
    // Un ajout de cet aliment attend encore sa réponse (fiche fermée, scanner…) : on propose de le
    // vérifier, avec le même identifiant, avant tout nouvel ajout
    picked.current = ingredient.id;
    setRestoring(true);
    const previous = await readUnsure<PantryWrite>(pantryScope(ingredient.id));
    if (picked.current !== ingredient.id) return; // autre aliment choisi entre-temps
    setRestoring(false);
    const body = previous?.data.body;
    if (!previous || !body) return;
    setUnit(String(body.unit ?? unitsFor(ingredient)[0]));
    setAmount(String(body.quantity ?? "").replace(".", ","));
    setDateText(typeof body.expires_at === "string" ? toDisplayDate(body.expires_at) : "");
    setPending({ id: previous.id, key: JSON.stringify(body) });
    setUnsure(true);
    setError(`Un ajout de ${previous.data.label} n’a pas reçu de réponse : il a peut-être déjà été enregistré. Vérifiez l’ajout : il ne sera pas compté deux fois.`);
  };

  const submit = async () => {
    if (!valid || !selected || restoring) return;
    const body = pending && unsure ? JSON.parse(pending.key) as Record<string, unknown>
      : { ingredient_id: selected.id, quantity, unit, ...(expiresAt ? { expires_at: expiresAt } : {}) };
    const attempt = requestFor(pending, body);
    const scope = pantryScope(selected.id);
    const label = `${Number(body.quantity).toLocaleString("fr-FR")} ${unitLabel(String(body.unit), Number(body.quantity))}`;
    setPending(attempt);
    // Gardé sur l'appareil avant l'envoi : si la réponse se perd, rouvrir la fiche proposera de le vérifier
    await saveUnsure<PantryWrite>(scope, attempt.id, { body, label });
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest(apiUrl("/api/pantry"), {
        method: "POST",
        body: JSON.stringify({ ...body, request_id: attempt.id }),
      });
      const data = await res.json().catch(() => null);
      if (isUnsureStatus(res.status) || (res.ok && !data?.item)) {
        setUnsure(true);
        setError("Connexion coupée avant la réponse : l’aliment a peut-être déjà été ajouté. Réessayez : il ne sera pas compté deux fois.");
        return;
      }
      await clearUnsure(scope, attempt.id);
      if (!res.ok) throw new Error(data?.error || data?.errors?.[0]?.message || "Ajout impossible.");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onAdded(`${label} de ${selected.name} ajoutés.`);
      reset();
      onClose();
    } catch (err) {
      const lost = !(err instanceof Error) || err instanceof TypeError;
      setUnsure(lost);
      setError(lost ? "Connexion coupée avant la réponse : l’aliment a peut-être déjà été ajouté. Réessayez : il ne sera pas compté deux fois." : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet open={open} title={selected ? selected.name : "Ajouter un aliment"} onClose={close}>
      {!selected ? (
        <View style={s.form}>
          <View style={s.search}>
            <Ionicons name="search" size={18} color={colors.muted} />
            <TextInput
              accessibilityLabel="Nom de l’aliment"
              value={query}
              onChangeText={setQuery}
              placeholder="Lait, tomates, riz…"
              placeholderTextColor={colors.muted}
              style={s.searchInput}
              autoFocus
              returnKeyType="search"
            />
          </View>
          <Pressable onPress={() => { close(); router.push("/scanner"); }} accessibilityRole="link" style={s.scan}>
            <Ionicons name="barcode-outline" size={20} color={colors.primary[700]} />
            <Text style={s.scanText}>Scanner un code-barres</Text>
          </Pressable>
          {searched && items.length === 0 && <Text accessibilityLiveRegion="polite" style={s.muted}>Aucun aliment trouvé dans le catalogue.</Text>}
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
            <Text style={s.label}>Quantité</Text>
            <View style={s.inline}>
              <View style={[s.field, s.fieldFocus]}>
                <TextInput
                  accessibilityLabel="Quantité"
                  keyboardType="decimal-pad"
                  value={amount}
                  onChangeText={(text) => setAmount(decimalInput(text))}
                  editable={!unsure}
                  placeholder="500"
                  placeholderTextColor={colors.warm[600]}
                  style={[s.input, { width: 64 }]}
                  autoFocus
                />
              </View>
              {unitsFor(selected).map((value) => {
                const on = unit === value;
                return (
                  <Pressable key={value} onPress={() => setUnit(value)} disabled={unsure} accessibilityRole="button" accessibilityState={{ selected: on, disabled: unsure }} aria-selected={on} style={[s.chip, on && s.chipOn]}>
                    <Text style={[s.chipText, on && { color: colors.primary[700] }]}>{unitLabel(value, quantity || 0)}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          <View style={{ gap: 8 }}>
            <View style={s.row}>
              <Text style={s.label}>Date sur l’emballage <Text style={s.optional}>(facultatif)</Text></Text>
              <View style={[s.field, !dateValid && { borderColor: colors.red[600] }]}>
                <TextInput
                  accessibilityLabel="Date sur l’emballage, au format jour mois année"
                  keyboardType="number-pad"
                  placeholder="JJ/MM/AAAA"
                  placeholderTextColor={colors.warm[600]}
                  value={dateText}
                  onChangeText={(text) => setDateText(dateInput(text))}
                  editable={!unsure}
                  style={[s.input, { width: 116, textAlign: "center" }]}
                />
              </View>
            </View>
            <View style={s.chips}>
              {expiryShortcuts(today).map((shortcut) => {
                const on = expiresAt === shortcut.date;
                return (
                  <Pressable key={shortcut.label} onPress={() => setDateText(toDisplayDate(shortcut.date))} disabled={unsure} accessibilityRole="button" accessibilityState={{ selected: on, disabled: unsure }} aria-selected={on} style={[s.chip, on && s.chipOn]}>
                    <Text style={[s.chipText, on && { color: colors.primary[700] }]}>{shortcut.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
          {error ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>{error}</Text> : null}
          <View style={{ flexDirection: "row", gap: 10 }}>
            <Pressable disabled={!valid || busy || restoring} onPress={submit} accessibilityRole="button" style={[s.primary, { flex: 1, height: 48 }, (!valid || busy || restoring) && s.disabled]}>
              <Text style={[s.primaryText, { fontSize: 15 }]}>{busy && unsure ? "Vérification…" : unsure ? "Vérifier l’ajout" : valid ? `Ajouter ${quantity.toLocaleString("fr-FR")} ${unitLabel(unit, quantity)}` : "Ajouter au garde-manger"}</Text>
            </Pressable>
            {/* Ajout peut-être déjà enregistré : rien ne change avant sa vérification (même identifiant renvoyé) */}
            {!unsure && (
              <Pressable onPress={() => setSelected(null)} accessibilityRole="button" style={[s.ghost, { height: 48 }]}>
                <Text style={s.ghostText}>Retour</Text>
              </Pressable>
            )}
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
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  optional: { fontFamily: fonts.regular, color: colors.muted },
  search: { height: 48, borderRadius: 999, backgroundColor: colors.warm[50], flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16 },
  searchInput: { flex: 1, fontFamily: fonts.regular, fontSize: 16, color: colors.ink, paddingVertical: 0 },
  scan: { minHeight: 52, borderRadius: 18, backgroundColor: colors.primary[100], flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 },
  scanText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.primary[700] },
  muted: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  result: { minHeight: 52, justifyContent: "center", paddingVertical: 6 },
  resultBorder: { borderTopWidth: 1, borderTopColor: colors.warm[100] },
  resultName: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
});
