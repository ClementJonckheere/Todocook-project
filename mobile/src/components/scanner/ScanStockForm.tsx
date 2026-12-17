import { useEffect, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { apiRequest, apiUrl } from "../../lib/api";
import { expiryShortcuts } from "../../lib/expiry";
import { toDisplayDate, toIsoDate } from "../../lib/date-input";
import { describePackage, formatAmount, pantryAddition, parseAmount, type PackagedProduct } from "../../lib/package-size";
import { unitLabel } from "../../lib/units";
import { isUnsureStatus, requestFor, type PendingRequest } from "../../lib/request-id";
import { clearUnsure, pantryScope, readUnsure, saveUnsure, type PantryWrite } from "../../lib/unsure-writes";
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
  // Ajout envoyé sans réponse sûre : renvoyé avec le même identifiant, il n'est jamais compté deux fois
  const [pending, setPending] = useState<(PendingRequest & PantryWrite) | null>(null);
  const [unsure, setUnsure] = useState(false);
  // Un ajout de ce produit attend encore sa réponse (fiche fermée, nouveau scan…) : on le propose à la
  // vérification, avec le même identifiant, avant tout nouvel ajout volontaire (lu avant d'autoriser l'ajout)
  const [restoring, setRestoring] = useState(true);
  useEffect(() => {
    let active = true;
    readUnsure<PantryWrite>(pantryScope(product.id)).then((previous) => {
      if (!active) return;
      if (previous) {
        setPending({ id: previous.id, key: JSON.stringify(previous.data.body), ...previous.data });
        setUnsure(true);
      }
      setRestoring(false);
    });
    return () => { active = false; };
  }, [product.id]);
  const count = parseAmount(amount);
  const addition = pantryAddition(product, count, fallbackUnit);
  const expiresAt = dateText.trim() === "" ? null : toIsoDate(dateText);
  const dateValid = dateText.trim() === "" || expiresAt !== null;
  const step = (delta: number) => setAmount(String(Math.min(20, Math.max(1, (Number.isFinite(count) ? Math.round(count) : 0) + delta))));

  const send = async (body: Record<string, unknown>, label: string) => {
    const attempt = { ...requestFor(pending, body), body, label };
    const scope = pantryScope(product.id);
    setPending(attempt);
    // Gardé sur l'appareil avant l'envoi : si la réponse se perd, rescanner proposera de le vérifier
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
      } else if (!res.ok) {
        await clearUnsure(scope, attempt.id);
        setUnsure(false);
        setError(data?.error || data?.errors?.[0]?.message || "Ajout impossible.");
      } else {
        await clearUnsure(scope, attempt.id);
        setPending(null);
        setUnsure(false);
        onDone(`${label} ajoutés · ${formatAmount(Number(data.item.quantity))} ${unitLabel(data.item.unit, Number(data.item.quantity))} en stock`);
      }
    } catch {
      // Réponse perdue : le serveur a peut-être enregistré l'ajout
      setUnsure(true);
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (!addition || !dateValid || restoring) return;
    send({ ingredient_id: product.id, ...addition, ...(expiresAt ? { expires_at: expiresAt } : {}) },
      `${formatAmount(addition.quantity)} ${unitLabel(addition.unit, addition.quantity)}`);
  };

  const chip = (on: boolean, label: string, onPress: () => void) => (
    <Pressable key={label} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }} aria-selected={on} style={[s.chip, on && s.chipOn]}>
      <Text style={[s.chipText, on && { color: colors.primary[700] }]}>{label}</Text>
    </Pressable>
  );

  if (unsure && pending) {
    return (
      <View style={{ gap: 16 }}>
        <View accessibilityRole="alert" style={[s.unsure, { backgroundColor: TONES.warning.backgroundColor }]}>
          <Ionicons name="alert-circle-outline" size={20} color={TONES.warning.color} />
          <Text style={[s.unsureText, { color: TONES.warning.color }]}>
            <Text style={{ fontFamily: fonts.semibold }}>Ajout à vérifier.</Text> La connexion a été coupée avant la réponse : {pending.label} de {product.name} ont
            peut-être déjà été ajoutés. Vérifiez l’ajout : s’il est déjà enregistré, il ne sera pas compté deux fois.
          </Text>
        </View>
        <Pressable disabled={busy} onPress={() => send(pending.body, pending.label)} accessibilityRole="button" style={[s.primary, busy && s.disabled]}>
          <Text style={[s.primaryText, { fontSize: 16 }]}>{busy ? "Vérification…" : "Vérifier l’ajout"}</Text>
        </Pressable>
      </View>
    );
  }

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
      <Pressable disabled={!addition || !dateValid || busy || restoring} onPress={submit} accessibilityRole="button" style={({ pressed }) => [s.primary, (!addition || !dateValid || busy || restoring) && s.disabled, pressed && { transform: [{ scale: 0.98 }] }]}>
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
  unsure: { flexDirection: "row", gap: 12, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 14 },
  unsureText: { flex: 1, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
  stepBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
});
