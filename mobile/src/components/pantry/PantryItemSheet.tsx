import { useEffect, useRef, useState } from "react";
import { View, Text, TextInput, Pressable, StyleSheet } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import * as Crypto from "expo-crypto";
import { addMonths, addYears, format, parseISO } from "date-fns";
import { apiRequest, apiUrl } from "../../lib/api";
import { freshness, FREEZER_MONTHS, THAWED_DAYS, type DateType } from "../../lib/expiry";
import { toDisplayDate, toIsoDate } from "../../lib/date-input";
import { unitLabel } from "../../lib/units";
import { moveKeyFor, pantryMoveEdit, pantrySaveBody, type MoveKey } from "../../lib/pantry-edit";
import { clearPendingMove, pendingMoveFor, savePendingMove, type MoveEdit, type PendingMove } from "../../lib/pending-moves";
import { BottomSheet } from "../ui/BottomSheet";
import { ThrowAwayBlock } from "./ThrowAwayBlock";
import { colors } from "../../theme/colors";
import { fonts, numeric } from "../../theme/typography";

export interface PantryLine {
  id: number;
  ingredient_id: number;
  name: string;
  category: string | null;
  quantity: number;
  unit: string;
  expires_at: string | null;
  date_type: DateType;
  storage: "frais" | "congelateur";
  /** Lots (un par achat), du plus proche de l'expiration au plus lointain */
  lots?: PantryLot[];
}

export interface PantryLot {
  id: number;
  quantity: number;
  expires_at: string | null;
  date_type: DateType;
}

/** Changement à refléter tout de suite dans la liste : valeurs modifiées, ou null si retiré. */
export type PantryUpdate = { id: number; next: Partial<PantryLine> | null };

// Espaces retirées : « 1 500 » (séparateur de milliers affiché par toLocaleString) vaut 1500
export const parseAmount = (text: string) => Number(text.replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
export const shown = (value: number) => (Math.round(value * 1000) / 1000).toLocaleString("fr-FR");
export const decimalInput = (text: string) => text.replace(/[^0-9.,]/g, "").slice(0, 8);
/** Saisie JJ/MM/AAAA : les barres s'ajoutent toutes seules. */
export const dateInput = (text: string) => {
  const digits = text.replace(/\D/g, "").slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join("/");
};

export const TONES = {
  danger: { backgroundColor: colors.red[50], color: colors.red[700] },
  warning: { backgroundColor: colors.accent[100], color: colors.accent[800] },
  ok: { backgroundColor: colors.primary[100], color: colors.primary[700] },
};

/**
 * Fiche d'un aliment du garde-manger : quantité, date et type de date (DLC/DDM), congeler une partie
 * (ou la décongeler), une recette qui l'utilise, retirer du stock.
 */
export function PantryItemSheet({ item, today, onClose, onChanged }: {
  item: PantryLine | null;
  today: string;
  onClose: () => void;
  onChanged: (message: string, update?: PantryUpdate) => void;
}) {
  return (
    <BottomSheet open={item !== null} title={item ? (item.storage === "congelateur" ? `${item.name} · congelé` : item.name) : "Aliment"} onClose={onClose}>
      {/* Clé : la fiche repart des valeurs de l'aliment à chaque ouverture */}
      {item && <PantryItemForm key={`${item.id}-${item.quantity}-${item.expires_at}-${item.date_type}-${(item.lots ?? []).map((lot) => `${lot.id}:${lot.quantity}:${lot.expires_at}:${lot.date_type}`).join()}`} item={item} today={today} onClose={onClose} onChanged={onChanged} />}
    </BottomSheet>
  );
}

function PantryItemForm({ item, today, onClose, onChanged }: {
  item: PantryLine;
  today: string;
  onClose: () => void;
  onChanged: (message: string, update?: PantryUpdate) => void;
}) {
  const router = useRouter();
  const frozen = item.storage === "congelateur";
  const stock = Number(item.quantity);
  const [quantityText, setQuantityText] = useState(shown(stock));
  const [dateText, setDateText] = useState(toDisplayDate(item.expires_at));
  const [dateType, setDateType] = useState<DateType>(item.date_type);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveText, setMoveText] = useState(shown(frozen ? stock : Math.min(stock, Math.round(stock / 2))));
  const [moveMonths, setMoveMonths] = useState(FREEZER_MONTHS);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Plusieurs achats : chaque lot garde sa date ET son type (DLC/DDM), modifiables séparément
  const lots = item.lots ?? [];
  const multiLots = lots.length > 1;
  const [lotEdits, setLotEdits] = useState<Record<number, { text: string; date_type: DateType }>>(
    () => Object.fromEntries(lots.map((lot) => [lot.id, { text: toDisplayDate(lot.expires_at), date_type: lot.date_type }]))
  );
  const lotEdit = (lot: PantryLot) => lotEdits[lot.id] ?? { text: toDisplayDate(lot.expires_at), date_type: lot.date_type };
  const setLot = (lot: PantryLot, next: Partial<{ text: string; date_type: DateType }>) =>
    setLotEdits({ ...lotEdits, [lot.id]: { ...lotEdit(lot), ...next } });
  const lotDate = (lot: PantryLot) => (lotEdit(lot).text.trim() === "" ? null : toIsoDate(lotEdit(lot).text));
  const lotValid = (lot: PantryLot) => lotEdit(lot).text.trim() === "" || lotDate(lot) !== null;

  const quantity = parseAmount(quantityText);
  const quantityValid = quantityText.trim() !== "" && Number.isFinite(quantity) && quantity >= 0 && quantity <= 100000;
  // Date vide = sans date ; une saisie incomplète ou impossible (31/02) bloque l'enregistrement
  const expiresAt = dateText.trim() === "" ? null : toIsoDate(dateText);
  const dateValid = multiLots ? lots.every(lotValid) : dateText.trim() === "" || expiresAt !== null;
  const unit = (value: number) => unitLabel(item.unit, value);
  // Chaque lot jugé avec son propre type de date
  const lotStates = lots.map((lot) => (multiLots ? freshness(lotDate(lot), today, lotEdit(lot).date_type) : freshness(expiresAt, today, dateType)));
  const firstIndex = multiLots
    ? lots.map((lot, index) => ({ date: lotDate(lot), index })).filter(({ date }) => date !== null).sort((x, y) => x.date!.localeCompare(y.date!))[0]?.index ?? 0
    : 0;
  const state = multiLots
    ? { ...lotStates[firstIndex], canFreeze: lotStates.some((lotState) => lotState.canFreeze) }
    : freshness(expiresAt, today, dateType);
  const throwFirst = Number(item.quantity) > 0 && state.expired && state.tone === "danger";
  const moveAmount = parseAmount(moveText);
  const moveValid = Number.isFinite(moveAmount) && moveAmount > 0 && moveAmount <= stock;
  // Une seule requête, avec seulement ce qui a changé : enregistrée entièrement ou pas du tout
  const fieldEdits = multiLots
    ? { lots: Object.fromEntries(lots.map((lot) => [lot.id, { expires_at: lotDate(lot), date_type: lotEdit(lot).date_type }])) }
    : { expires_at: expiresAt, date_type: dateType };
  const bodyFor = (nextQuantity: number) => pantrySaveBody(item, { ...fieldEdits, quantity: nextQuantity });
  const changed = quantityValid && dateValid && bodyFor(quantity) !== null;
  const freezeDate = format(moveMonths === 12 ? addYears(parseISO(today), 1) : addMonths(parseISO(today), moveMonths), "yyyy-MM-dd");
  const canMove = (frozen || state.canFreeze) && stock > 0 && dateValid;

  const run = async (path: string, init: RequestInit, success: string, update?: PantryUpdate, answered?: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      const res = await apiRequest(apiUrl(path), init).catch(() => {
        throw new Error("Connexion interrompue : vérifiez le réseau puis réessayez.");
      });
      await answered?.();
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.errors?.[0]?.message || "L’opération n’a pas abouti.");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onChanged(success, update);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "L’opération n’a pas abouti.");
    } finally {
      setBusy(false);
    }
  };

  const patch = async (body: Record<string, unknown>) => {
    // Requête unique et valeurs absolues : après une coupure, un nouvel essai donne le même résultat
    const res = await apiRequest(apiUrl("/api/pantry"), { method: "PATCH", body: JSON.stringify(body) }).catch(() => {
      throw new Error("Connexion interrompue : vérifiez le réseau puis réessayez.");
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || data.errors?.[0]?.message || "L’opération n’a pas abouti.");
    return data as PantryLine;
  };

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      // Réponse du serveur : quantité totale, date du premier lot et lots à jour
      const body = bodyFor(quantity);
      const saved = body ? await patch(body) : null;
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
      onChanged(`${item.name} mis à jour.`, saved ? { id: item.id, next: saved } : undefined);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "L’opération n’a pas abouti.");
    } finally {
      setBusy(false);
    }
  };

  const moveKey = useRef<MoveKey | null>(null);
  // Déplacement envoyé sans réponse reçue, fiche fermée entre-temps : on demande au serveur s'il a été fait
  const [held, setHeld] = useState<PendingMove | null>(null);
  const [heldNotice, setHeldNotice] = useState("");
  useEffect(() => {
    let active = true;
    pendingMoveFor(item.id).then(async (move) => {
      if (!active || !move) return;
      const verb = move.to === "congelateur" ? "congélation" : "décongélation";
      setHeld(move);
      setHeldNotice(`Vérification de la ${verb} de ${move.label}, envoyée sans réponse…`);
      try {
        const res = await apiRequest(apiUrl(`/api/pantry/move?move_key=${move.key}`));
        if (!res.ok) throw new Error("vérification impossible");
        const data = await res.json();
        if (!active) return;
        if (data.status === "done") {
          await clearPendingMove(move.key);
          setHeld(null);
          setHeldNotice("");
          // Rechargement : la fiche affiche le stock après le déplacement
          onChanged(`La ${verb} de ${move.label} avait bien été faite.`);
          return;
        }
        // Jamais arrivé au serveur : rien n'a été déplacé, on propose de relancer (avec la même clé)
        await clearPendingMove(move.key);
        setHeldNotice(`La ${verb} de ${move.label} n’a pas abouti : rien n’a été déplacé. Vous pouvez la relancer.`);
      } catch {
        if (!active) return;
        setHeldNotice(`Impossible de vérifier la ${verb} de ${move.label} : relancez-la quand la connexion revient, elle ne sera pas faite deux fois.`);
      }
      // La demande telle qu'elle avait été faite : quantité, durée et dates ou types modifiés dans la fiche
      setMoveText(shown(move.quantity));
      if (move.months) setMoveMonths(move.months);
      const edit = move.edit;
      if (edit?.lots) {
        setLotEdits((current) => {
          const next = { ...current };
          for (const change of edit.lots ?? []) {
            const lot = next[change.lot_id];
            if (!lot) continue;
            next[change.lot_id] = {
              text: change.expires_at !== undefined ? toDisplayDate(change.expires_at) : lot.text,
              date_type: change.date_type !== undefined ? change.date_type : lot.date_type,
            };
          }
          return next;
        });
      }
      if (edit && edit.expires_at !== undefined) setDateText(toDisplayDate(edit.expires_at));
      if (edit && edit.date_type !== undefined) setDateType(edit.date_type);
      setMoveOpen(true);
    });
    return () => { active = false; };
  }, [item.id, onChanged]);

  const moveTo = async () => {
    const to = frozen ? "frais" : "congelateur";
    const request = {
      id: item.id, quantity: moveAmount, to, ...(frozen ? {} : { expires_at: freezeDate }),
      // Dates et types modifiés dans la fiche : enregistrés avec le déplacement, tout ou rien
      edit: pantryMoveEdit(item, fieldEdits),
    };
    // Même demande après une erreur : même identifiant, le serveur ne déplace pas le stock deux fois.
    // Déplacement précédent non confirmé : sa clé, quelle que soit la demande (le serveur confirme ou refuse).
    const key = held ? { key: held.key, request: JSON.stringify(request) } : moveKeyFor(moveKey.current, request, () => Crypto.randomUUID());
    moveKey.current = key;
    const label = `${shown(moveAmount)} ${unit(moveAmount)} de ${item.name}`;
    await savePendingMove({
      itemId: item.id, key: key.key, request: key.request, quantity: moveAmount, to, label,
      ...(frozen ? {} : { months: moveMonths }), edit: request.edit as MoveEdit | undefined,
    });
    return run("/api/pantry/move", {
      method: "POST",
      body: JSON.stringify({ ...request, today, move_key: key.key }),
    }, frozen
      ? `${label} décongelés : à consommer sous ${THAWED_DAYS} jours.`
      : `${label} au congélateur.`, undefined, async () => {
      // Le serveur a répondu : déplacement fait, ou refusé et entièrement annulé
      await clearPendingMove(key.key);
      setHeld(null);
      setHeldNotice("");
    });
  };

  const remove = () => run(`/api/pantry?id=${item.id}`, { method: "DELETE" }, `${item.name} retiré du garde-manger.`, { id: item.id, next: null });

  const moveHint = frozen
    ? `Revient au frais, à consommer sous ${THAWED_DAYS} jours`
    : stock <= 0 ? "Plus rien en stock"
    : state.canFreeze ? "Une ligne au congélateur, avec sa propre date"
    : (multiLots ? lotEdit(lots[firstIndex]).date_type : dateType) === "dlc" ? "Impossible : la date limite est dépassée"
    : "Précisez d’abord le type de date";

  const typeCard = (value: Exclude<DateType, null>, title: string, hint: string) => {
    const on = dateType === value;
    return (
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked: on }}
        aria-checked={on}
        onPress={() => setDateType(on ? null : value)}
        style={[s.typeCard, on && s.typeCardOn]}
      >
        <Text style={s.typeTitle}>{title}</Text>
        <Text style={s.small}>{hint}</Text>
      </Pressable>
    );
  };

  return (
    <View style={s.form}>
      <View style={s.row}>
        <Text style={s.label} nativeID="pantry-quantity">{frozen ? "Au congélateur" : "En stock"}</Text>
        <View style={s.field}>
          <TextInput
            accessibilityLabel={frozen ? "Quantité au congélateur" : "Quantité en stock"}
            keyboardType="decimal-pad"
            value={quantityText}
            onChangeText={(text) => setQuantityText(decimalInput(text))}
            style={[s.input, { width: 72 }]}
            selectTextOnFocus
          />
          <Text style={s.fieldUnit}>{unit(quantity)}</Text>
        </View>
      </View>

      <View style={{ gap: 10 }}>
        {multiLots ? (
          <View style={{ gap: 8 }}>
            <Text style={s.label}>{lots.length} achats · dates sur l’emballage</Text>
            {lots.map((lot, index) => (
              <View key={lot.id} style={s.lot}>
                <View style={s.lotRow}>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={[s.label, numeric]}>{shown(lot.quantity)} {unit(lot.quantity)}</Text>
                    {lotStates[index].label ? (
                      <Text style={[s.small, lotStates[index].tone !== "ok" && { color: TONES[lotStates[index].tone].color }]}>{lotStates[index].label}</Text>
                    ) : null}
                  </View>
                  <View style={[s.field, !lotValid(lot) && s.fieldError]}>
                    <TextInput
                      accessibilityLabel={`Date du lot de ${shown(lot.quantity)} ${unit(lot.quantity)}, au format jour mois année`}
                      keyboardType="number-pad"
                      placeholder="JJ/MM/AAAA"
                      placeholderTextColor={colors.warm[600]}
                      value={lotEdit(lot).text}
                      onChangeText={(text) => setLot(lot, { text: dateInput(text) })}
                      style={[s.input, { width: 116, textAlign: "center" }]}
                    />
                  </View>
                </View>
                {!frozen && (
                  <View style={s.lotTypes} accessibilityRole="radiogroup" accessibilityLabel={`Type de date du lot de ${shown(lot.quantity)} ${unit(lot.quantity)}`}>
                    {([["dlc", "DLC", "DLC · à consommer jusqu’au"], ["ddm", "DDM", "DDM · de préférence avant"]] as const).map(([value, short, label]) => {
                      const on = lotEdit(lot).date_type === value;
                      return (
                        <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: on }} aria-checked={on} accessibilityLabel={label}
                          onPress={() => setLot(lot, { date_type: on ? null : value })} style={[s.lotType, on && s.lotTypeOn]}>
                          <Text style={[s.lotTypeText, on && { color: colors.primary[700] }]}>{short}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </View>
            ))}
          </View>
        ) : (
          <View style={s.row}>
            <Text style={s.label}>Date sur l’emballage</Text>
            <View style={[s.field, !dateValid && s.fieldError]}>
              <TextInput
                accessibilityLabel="Date sur l’emballage, au format jour mois année"
                keyboardType="number-pad"
                placeholder="JJ/MM/AAAA"
                placeholderTextColor={colors.warm[600]}
                value={dateText}
                onChangeText={(text) => setDateText(dateInput(text))}
                style={[s.input, { width: 116, textAlign: "center" }]}
              />
            </View>
          </View>
        )}
        {!frozen && !multiLots && (
          <View style={s.typeRow} accessibilityRole="radiogroup" accessibilityLabel="Type de date">
            {typeCard("dlc", "À consommer jusqu’au", "DLC · produits frais")}
            {typeCard("ddm", "De préférence avant", "DDM · se garde au-delà")}
          </View>
        )}
        {!dateValid ? (
          <Text style={[s.notice, TONES.danger]}>Date incomplète ou impossible : JJ/MM/AAAA.</Text>
        ) : state.message ? (
          <Text accessibilityRole="text" accessibilityLiveRegion="polite" style={[s.notice, TONES[state.tone]]}>{state.message}</Text>
        ) : null}
      </View>

      {heldNotice ? (
        <Text accessibilityRole="text" accessibilityLiveRegion="polite" style={[s.notice, TONES.warning]}>{heldNotice}</Text>
      ) : null}
      <View style={s.panel}>
        {!moveOpen ? (
          <Pressable
            disabled={!canMove}
            onPress={() => setMoveOpen(true)}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canMove }}
            style={[s.panelRow, !canMove && { opacity: 0.55 }]}
          >
            <Ionicons name={frozen ? "sunny-outline" : "snow-outline"} size={20} color={colors.ink} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={s.panelTitle}>{frozen ? "Sortir du congélateur" : "Congeler une partie"}</Text>
              <Text style={s.small}>{moveHint}</Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </Pressable>
        ) : (
          <View style={{ padding: 16, gap: 12 }}>
            <View style={s.row}>
              <Text style={s.label}>{frozen ? "Quantité à décongeler" : "Quantité à congeler"}</Text>
              <View style={[s.field, s.fieldFocus]}>
                <TextInput
                  accessibilityLabel={frozen ? "Quantité à décongeler" : "Quantité à congeler"}
                  keyboardType="decimal-pad"
                  value={moveText}
                  onChangeText={(text) => setMoveText(decimalInput(text))}
                  style={[s.input, { width: 64 }]}
                  selectTextOnFocus
                />
                <Text style={s.fieldUnit}>{unit(moveAmount)}</Text>
              </View>
            </View>
            {!frozen && (
              <View style={s.chips} accessibilityLabel="Conservation au congélateur">
                {[{ months: 3, label: "3 mois" }, { months: 6, label: "6 mois" }, { months: 12, label: "1 an" }].map((option) => {
                  const on = moveMonths === option.months;
                  return (
                    <Pressable key={option.months} onPress={() => setMoveMonths(option.months)} accessibilityRole="button" accessibilityState={{ selected: on }} aria-selected={on} style={[s.chip, on && s.chipOn]}>
                      <Text style={[s.chipText, on && { color: colors.primary[700] }]}>{option.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
            <Text style={s.moveSummary}>
              {moveValid
                ? frozen
                  ? `Au frais : ${shown(moveAmount)} ${unit(moveAmount)}, à consommer sous ${THAWED_DAYS} jours.\nReste au congélateur : ${shown(stock - moveAmount)} ${unit(stock - moveAmount)}.`
                  : `Au congélateur : ${shown(moveAmount)} ${unit(moveAmount)}, jusqu’au ${format(parseISO(freezeDate), "dd/MM/yyyy")}.\nReste au frais : ${shown(stock - moveAmount)} ${unit(stock - moveAmount)}, date inchangée.`
                : `Entre 0 et ${shown(stock)} ${unit(stock)}.`}
            </Text>
            <View style={{ flexDirection: "row", gap: 8 }}>
              <Pressable disabled={!moveValid || busy} onPress={moveTo} accessibilityRole="button" style={[s.primarySmall, (!moveValid || busy) && s.disabled]}>
                <Text style={s.primaryText}>{frozen ? "Décongeler" : "Congeler"}{moveValid ? ` ${shown(moveAmount)} ${unit(moveAmount)}` : ""}</Text>
              </Pressable>
              <Pressable onPress={() => setMoveOpen(false)} accessibilityRole="button" style={s.ghost}>
                <Text style={s.ghostText}>Annuler</Text>
              </Pressable>
            </View>
          </View>
        )}
        <Pressable
          onPress={() => { onClose(); router.push({ pathname: "/suggestions-recettes", params: { aliment: String(item.ingredient_id) } }); }}
          accessibilityRole="link"
          style={[s.panelRow, s.panelBorder]}
        >
          <Ionicons name="restaurant-outline" size={20} color={colors.ink} />
          <Text style={[s.panelTitle, { flex: 1 }]}>Une recette avec {item.name.toLowerCase()}</Text>
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
      </View>

      {error ? <Text accessibilityRole="alert" style={[s.notice, TONES.danger]}>{error}</Text> : null}

      {/* Date limite dépassée : jeter est l'action attendue, proposée avant « Enregistrer » */}
      {throwFirst && <ThrowAwayBlock item={item} today={today} disabled={busy} defaultOpen onDone={(message) => { onChanged(message); onClose(); }} />}

      <View style={{ gap: 6 }}>
        <Pressable disabled={!changed || busy} onPress={save} accessibilityRole="button" style={[s.primary, (!changed || busy) && s.disabled]}>
          <Text style={[s.primaryText, { fontSize: 16 }]}>Enregistrer</Text>
        </Pressable>
        {!throwFirst && Number(item.quantity) > 0 && (
          <ThrowAwayBlock item={item} today={today} disabled={busy} onDone={(message) => { onChanged(message); onClose(); }} />
        )}
        {!confirmRemove ? (
          <Pressable onPress={() => setConfirmRemove(true)} accessibilityRole="button" style={s.removeLink}>
            <Text style={[s.removeText, { color: colors.muted }]}>Retirer du stock (erreur de saisie)</Text>
          </Pressable>
        ) : (
          <View style={s.confirm}>
            <Text style={[s.small, { color: colors.ink, fontSize: 14, flexShrink: 1 }]}>Retirer {item.name.toLowerCase()} du garde-manger ?</Text>
            <Pressable disabled={busy} onPress={remove} accessibilityRole="button" style={s.danger}>
              <Text style={s.primaryText}>Retirer</Text>
            </Pressable>
            <Pressable onPress={() => setConfirmRemove(false)} accessibilityRole="button" style={s.ghost}>
              <Text style={s.ghostText}>Non</Text>
            </Pressable>
          </View>
        )}
      </View>
    </View>
  );
}

export const sheetStyles = StyleSheet.create({
  field: { height: 48, borderRadius: 14, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.warm[400], paddingHorizontal: 12, flexDirection: "row", alignItems: "center", gap: 4 },
  fieldFocus: { borderWidth: 2, borderColor: colors.primary[500] },
  input: { fontFamily: fonts.semibold, fontSize: 16, color: colors.ink, textAlign: "right", paddingVertical: 0, outlineWidth: 0, ...numeric },
  chip: { height: 40, borderRadius: 999, paddingHorizontal: 16, justifyContent: "center", backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.warm[300] },
  chipOn: { backgroundColor: colors.primary[100], borderColor: colors.primary[500] },
  chipText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  primary: { height: 56, borderRadius: 999, backgroundColor: colors.primary[500], alignItems: "center", justifyContent: "center" },
  primaryText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.white },
  disabled: { opacity: 0.5 },
  ghost: { height: 44, borderRadius: 999, paddingHorizontal: 14, justifyContent: "center" },
  ghostText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  notice: { borderRadius: 16, paddingHorizontal: 14, paddingVertical: 10, fontFamily: fonts.medium, fontSize: 13, lineHeight: 19, overflow: "hidden" },
  label: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
});

const s = StyleSheet.create({
  ...sheetStyles,
  form: { gap: 20, paddingBottom: 8 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  fieldUnit: { fontFamily: fonts.medium, fontSize: 15, color: colors.muted },
  fieldError: { borderColor: colors.red[600] },
  small: { fontFamily: fonts.regular, fontSize: 12, color: colors.muted },
  typeRow: { flexDirection: "row", gap: 8 },
  lot: { gap: 8, borderRadius: 16, backgroundColor: colors.warm[50], paddingLeft: 14, paddingRight: 8, paddingVertical: 8 },
  lotRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  lotTypes: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  lotType: { height: 32, borderRadius: 999, paddingHorizontal: 12, justifyContent: "center", backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.warm[300] },
  lotTypeOn: { backgroundColor: colors.primary[100], borderColor: colors.primary[500] },
  lotTypeText: { fontFamily: fonts.semibold, fontSize: 12, color: colors.ink },
  typeCard: { flex: 1, minHeight: 64, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 10, justifyContent: "center", gap: 2, backgroundColor: colors.white, borderWidth: 1.5, borderColor: colors.warm[300] },
  typeCardOn: { backgroundColor: colors.primary[100], borderWidth: 2, borderColor: colors.primary[500] },
  typeTitle: { fontFamily: fonts.semibold, fontSize: 14, color: colors.ink },
  panel: { borderRadius: 20, backgroundColor: colors.warm[50], overflow: "hidden" },
  panelRow: { minHeight: 64, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 16, paddingVertical: 10 },
  panelBorder: { borderTopWidth: 1, borderTopColor: colors.warm[200] },
  panelTitle: { fontFamily: fonts.semibold, fontSize: 15, color: colors.ink },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  moveSummary: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 20, color: colors.muted },
  primarySmall: { flex: 1, height: 44, borderRadius: 999, backgroundColor: colors.primary[500], alignItems: "center", justifyContent: "center" },
  removeLink: { height: 44, alignItems: "center", justifyContent: "center" },
  removeText: { fontFamily: fonts.semibold, fontSize: 14, color: colors.red[700] },
  confirm: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 4 },
  danger: { height: 40, borderRadius: 999, backgroundColor: colors.red[700], paddingHorizontal: 16, justifyContent: "center" },
});
