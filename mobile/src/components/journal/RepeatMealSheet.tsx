import { useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Crypto from "expo-crypto";
import * as Haptics from "expo-haptics";
import { format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { apiRequest, apiUrl } from "../../lib/api";
import { journalPantryMessage, type MealType } from "../../lib/food-journal";
import { lastMealTitle, lineAmount, repeatButtonLabel, repeatDoneMessage, repeatItems, repeatSelection, toRepeatLines, type LastMeal, type RepeatLine } from "../../lib/repeat-meal";
import { clearUnsure, readUnsure, repeatScope, saveUnsure } from "../../lib/unsure-writes";
import { BottomSheet } from "../ui/BottomSheet";

/** Repas repris envoyé sans réponse : lignes, option garde-manger et clés, gardés sur le téléphone. */
interface RepeatWrite {
  lines: RepeatLine[];
  fromPantry: boolean;
  keys: [string, string][];
}
import { decimalInput, sheetStyles, TONES } from "../pantry/PantryItemSheet";
import { colors } from "../../theme/colors";
import { fonts, numeric } from "../../theme/typography";

/**
 * « Reprendre mon dernier repas » : les aliments du dernier petit-déjeuner (par exemple), quantités
 * modifiables, aliments décochables, puis tout est ajouté au journal en un geste.
 */
export function RepeatMealSheet({ meal, day, onClose, onAdded }: {
  meal: LastMeal | null;
  day: string;
  onClose: () => void;
  onAdded: (message: string) => void;
}) {
  // Fermée sans savoir si le repas a été ajouté : le journal est rechargé pour le montrer (la carte
  // « Reprendre » disparaît s'il l'a été ; sinon, la rouvrir propose de vérifier le même envoi)
  const unsure = useRef(false);
  const close = () => {
    if (unsure.current) onAdded("Journal rechargé : vérifiez si le repas a été ajouté.");
    unsure.current = false;
    onClose();
  };
  return (
    <BottomSheet open={meal !== null} title={meal ? lastMealTitle(meal.meal_type) : "Reprendre"} onClose={close}>
      {meal && <RepeatForm key={`${meal.date}-${meal.meal_type}`} meal={meal} day={day} onUnsure={(value) => { unsure.current = value; }}
        onDone={(message) => { unsure.current = false; onAdded(message); onClose(); }} />}
    </BottomSheet>
  );
}

function Box({ on }: { on: boolean }) {
  return (
    <View style={[s.box, on && s.boxOn]}>
      {on && <Ionicons name="checkmark" size={15} color={colors.white} />}
    </View>
  );
}

function RepeatForm({ meal, day, onDone, onUnsure }: {
  meal: LastMeal;
  day: string;
  onDone: (message: string) => void;
  onUnsure: (unsure: boolean) => void;
}) {
  const mealType: MealType = meal.meal_type;
  const scope = repeatScope(day, mealType);
  const [lines, setLines] = useState<RepeatLine[]>(() => toRepeatLines(meal.items));
  const [fromPantry, setFromPantry] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Coupure pendant l'envoi : quantités figées et envoi gardé sur le téléphone jusqu'à la confirmation,
  // même si la fiche est fermée : le renvoi (mêmes clés) ne l'ajoute jamais deux fois
  const [unsure, setUnsureState] = useState(false);
  const setUnsure = (value: boolean) => { setUnsureState(value); onUnsure(value); };
  const keys = useRef(new Map<string, string>());
  const writeId = useRef("");
  // Envoi resté sans réponse lors d'une ouverture précédente : repris tel quel (lu avant d'autoriser l'ajout)
  const [restoring, setRestoring] = useState(true);
  useEffect(() => {
    let active = true;
    readUnsure<RepeatWrite>(scope).then((previous) => {
      if (!active) return;
      if (previous) {
        setLines(previous.data.lines);
        setFromPantry(previous.data.fromPantry);
        keys.current = new Map(previous.data.keys);
        writeId.current = previous.id;
        setUnsureState(true);
      }
      setRestoring(false);
    });
    return () => { active = false; };
  }, [scope]);
  const { chosen, ready, kcal } = repeatSelection(lines);
  const locked = busy || unsure || restoring;

  const update = (index: number, change: Partial<RepeatLine>) =>
    setLines((current) => current.map((line, i) => (i === index ? { ...line, ...change } : line)));
  const step = (index: number, delta: number) => {
    const value = lineAmount(lines[index]);
    update(index, { amountText: String(Math.min(10000, Math.max(delta > 0 ? delta : 10, Math.round(value + delta)))) });
  };

  const submit = async () => {
    if (!ready || busy || restoring) return;
    setBusy(true);
    setError("");
    const items = repeatItems(chosen, keys.current, () => Crypto.randomUUID());
    if (!unsure || !writeId.current) writeId.current = Crypto.randomUUID();
    const id = writeId.current;
    await saveUnsure<RepeatWrite>(scope, id, { lines, fromPantry, keys: [...keys.current] });
    try {
      const res = await apiRequest(apiUrl("/api/food-journal/repeat"), {
        method: "POST",
        body: JSON.stringify({ date: day, meal_type: mealType, from_pantry: fromPantry, items }),
      });
      const data = await res.json().catch(() => null);
      // Réponse reçue (ajout confirmé ou refus définitif) : plus rien à vérifier
      if ((res.ok && data) || (!res.ok && res.status < 500)) await clearUnsure(scope, id);
      if (res.ok && data) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
        const replayed = Array.isArray(data.ids) && data.ids.length === 0;
        onDone([repeatDoneMessage(chosen, mealType, replayed), journalPantryMessage(data.pantry)].filter(Boolean).join(" "));
        return;
      }
      if (res.status >= 500 || res.ok) { setUnsure(true); return; }
      setError(data?.error || data?.errors?.[0]?.message || "L’ajout n’a pas abouti.");
    } catch {
      setUnsure(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 16, paddingBottom: 8 }}>
      <Text style={s.meta}>Du {format(parseISO(meal.date), "EEEE d MMMM", { locale: fr })} · ajustez les quantités puis validez.</Text>
      <View style={s.list}>
        {lines.map((line, index) => {
          const delta = line.unit === "ml" ? 50 : 10;
          const value = lineAmount(line);
          const off = !line.included;
          return (
            <View key={line.line} style={[s.line, index > 0 && s.lineBorder]}>
              <Pressable onPress={() => update(index, { included: !line.included })} disabled={locked} accessibilityRole="checkbox" accessibilityLabel={`Inclure ${line.name}`}
                accessibilityState={{ checked: line.included, disabled: locked }} aria-checked={line.included} style={s.tick}>
                <Box on={line.included} />
              </Pressable>
              <View style={[{ flex: 1, minWidth: 0 }, off && s.faded]}>
                <Text numberOfLines={1} style={s.name}>{line.name}</Text>
                <Text style={s.kcal}>{value ? `${Math.round((line.calories * value) / 100)} kcal` : "Quantité ?"}</Text>
              </View>
              <View style={[s.amount, off && s.faded]}>
                <Pressable onPress={() => step(index, -delta)} disabled={locked || off} accessibilityRole="button" accessibilityLabel={`${delta} ${line.unit} de moins de ${line.name}`} style={s.round}>
                  <Ionicons name="remove" size={15} color={colors.ink} />
                </Pressable>
                <View style={[s.field, { height: 40, paddingHorizontal: 8 }]}>
                  <TextInput
                    accessibilityLabel={`Quantité de ${line.name} en ${line.unit === "ml" ? "millilitres" : "grammes"}`}
                    keyboardType="decimal-pad"
                    editable={!locked && !off}
                    value={line.amountText}
                    onChangeText={(text) => update(index, { amountText: decimalInput(text).slice(0, 6) })}
                    style={[s.input, { width: 44 }]}
                  />
                  <Text style={s.unit}>{line.unit}</Text>
                </View>
                <Pressable onPress={() => step(index, delta)} disabled={locked || off} accessibilityRole="button" accessibilityLabel={`${delta} ${line.unit} de plus de ${line.name}`} style={s.round}>
                  <Ionicons name="add" size={15} color={colors.ink} />
                </Pressable>
              </View>
            </View>
          );
        })}
      </View>
      <Pressable onPress={() => setFromPantry(!fromPantry)} disabled={locked} accessibilityRole="checkbox" accessibilityState={{ checked: fromPantry }} aria-checked={fromPantry} style={s.check}>
        <Box on={fromPantry} />
        <Text style={s.checkText}>Retirer du garde-manger ce qui y est</Text>
      </Pressable>
      {unsure ? (
        <Text accessibilityRole="alert" style={[s.notice, TONES.warning]}>
          <Text style={{ fontFamily: fonts.semibold }}>Ajout à vérifier.</Text> La connexion a été coupée avant la réponse : le repas a peut-être déjà été ajouté. Réessayez : il ne sera pas compté deux fois.
        </Text>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>{error}</Text> : null}
      <Pressable disabled={!ready || busy || restoring} onPress={submit} accessibilityRole="button" style={({ pressed }) => [s.primary, (!ready || busy || restoring) && s.disabled, pressed && { transform: [{ scale: 0.98 }] }]}>
        <Text style={[s.primaryText, { fontSize: 16 }]}>{busy ? "Ajout…" : unsure ? "Réessayer l’ajout" : repeatButtonLabel(chosen, mealType)}</Text>
        {ready && !busy && !unsure ? <Text style={[s.primaryText, { fontSize: 12, opacity: 0.9, ...numeric }]}>{kcal} kcal</Text> : null}
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  ...sheetStyles,
  meta: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 19, color: colors.muted },
  list: { backgroundColor: colors.white, borderRadius: 20, overflow: "hidden" },
  line: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 8 },
  lineBorder: { borderTopWidth: 1, borderTopColor: colors.warm[100] },
  tick: { width: 36, height: 44, alignItems: "center", justifyContent: "center" },
  faded: { opacity: 0.5 },
  name: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  kcal: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted, ...numeric },
  amount: { flexDirection: "row", alignItems: "center", gap: 4 },
  round: { width: 36, height: 36, borderRadius: 18, backgroundColor: colors.warm[50], alignItems: "center", justifyContent: "center" },
  unit: { fontFamily: fonts.semibold, fontSize: 14, color: colors.muted },
  check: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 10 },
  box: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: colors.warm[500], backgroundColor: colors.white, alignItems: "center", justifyContent: "center" },
  boxOn: { backgroundColor: colors.primary[500], borderColor: colors.primary[500] },
  checkText: { flexShrink: 1, fontFamily: fonts.regular, fontSize: 14, color: colors.ink },
});
