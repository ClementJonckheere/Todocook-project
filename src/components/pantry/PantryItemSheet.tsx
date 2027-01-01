"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronRight, ChefHat, Snowflake, Sun } from "lucide-react";
import { addMonths, addYears, format, parseISO } from "date-fns";
import { apiUrl } from "@/lib/api";
import { freshness, FREEZER_MONTHS, THAWED_DAYS, type DateType } from "@/lib/expiry";
import { unitLabel } from "@/lib/units";
import { moveKeyFor, pantryMoveEdit, pantrySaveBody, type MoveKey } from "@/lib/pantry-edit";
import { clearPendingMove, pendingMoveFor, savePendingMove, type MoveEdit, type PendingMove } from "@/lib/pending-moves";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { ThrowAwayBlock } from "./ThrowAwayBlock";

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
  created_at?: string;
  /** Lots (un par achat), du plus proche de l'expiration au plus lointain */
  lots?: PantryLot[];
}

export interface PantryLot {
  id: number;
  quantity: number;
  expires_at: string | null;
  date_type: DateType;
}

// Espaces retirées : « 1 500 » (séparateur de milliers affiché par toLocaleString) vaut 1500
const parseAmount = (text: string) => Number(text.replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
const shown = (value: number) => (Math.round(value * 1000) / 1000).toLocaleString("fr-FR");
const TONE_STYLES = {
  danger: "bg-red-50 text-red-800 dark:bg-red-950/50 dark:text-red-200",
  warning: "bg-accent-100 text-accent-800 dark:bg-accent-900/40 dark:text-accent-100",
  ok: "bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-100",
};
const field = "h-12 rounded-[14px] bg-white px-3.5 text-base font-semibold text-ink ring-[1.5px] ring-inset ring-warm-400 focus-within:ring-2 focus-within:ring-primary-500 dark:bg-gray-900 dark:text-white dark:ring-gray-600";

/**
 * Fiche d'un aliment du garde-manger : quantité, date et type de date (DLC/DDM), congeler une partie
 * (ou la décongeler), une recette qui l'utilise, retirer du stock.
 */
/** Changement à refléter tout de suite dans la liste : valeurs modifiées, ou null si retiré. */
export type PantryUpdate = { id: number; next: Partial<PantryLine> | null };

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
  const frozen = item.storage === "congelateur";
  const [quantityText, setQuantityText] = useState(shown(Number(item.quantity)));
  const [expiresAt, setExpiresAt] = useState(item.expires_at ?? "");
  const [dateType, setDateType] = useState<DateType>(item.date_type);
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveText, setMoveText] = useState(shown(frozen ? Number(item.quantity) : Math.min(Number(item.quantity), Math.round(Number(item.quantity) / 2))));
  const [moveMonths, setMoveMonths] = useState(FREEZER_MONTHS);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Plusieurs achats : chaque lot garde sa date ET son type (DLC/DDM), modifiables séparément
  const lots = item.lots ?? [];
  const multiLots = lots.length > 1;
  const [lotEdits, setLotEdits] = useState<Record<number, { expires_at: string; date_type: DateType }>>(
    () => Object.fromEntries(lots.map((lot) => [lot.id, { expires_at: lot.expires_at ?? "", date_type: lot.date_type }]))
  );
  const lotEdit = (lot: PantryLot) => lotEdits[lot.id] ?? { expires_at: lot.expires_at ?? "", date_type: lot.date_type };
  const setLot = (lot: PantryLot, next: Partial<{ expires_at: string; date_type: DateType }>) =>
    setLotEdits({ ...lotEdits, [lot.id]: { ...lotEdit(lot), ...next } });

  const quantity = parseAmount(quantityText);
  const quantityValid = quantityText.trim() !== "" && Number.isFinite(quantity) && quantity >= 0 && quantity <= 100000;
  const unit = (value: number) => unitLabel(item.unit, value);
  // Chaque lot jugé avec son propre type de date
  const lotStates = lots.map((lot) => (multiLots
    ? freshness(lotEdit(lot).expires_at || null, today, lotEdit(lot).date_type)
    : freshness(expiresAt || null, today, dateType)));
  const firstIndex = multiLots
    ? lots.map((lot, index) => ({ date: lotEdit(lot).expires_at, index })).filter(({ date }) => date).sort((x, y) => x.date.localeCompare(y.date))[0]?.index ?? 0
    : 0;
  const state = multiLots
    ? { ...lotStates[firstIndex], canFreeze: lotStates.some((lotState) => lotState.canFreeze) }
    : freshness(expiresAt || null, today, dateType);
  const moveAmount = parseAmount(moveText);
  const moveValid = Number.isFinite(moveAmount) && moveAmount > 0 && moveAmount <= Number(item.quantity);
  // Une seule requête, avec seulement ce qui a changé : enregistrée entièrement ou pas du tout
  const fieldEdits = multiLots
    ? { lots: Object.fromEntries(lots.map((lot) => [lot.id, { expires_at: lotEdit(lot).expires_at || null, date_type: lotEdit(lot).date_type }])) }
    : { expires_at: expiresAt || null, date_type: dateType };
  const bodyFor = (nextQuantity: number) => pantrySaveBody(item, { ...fieldEdits, quantity: nextQuantity });
  const changed = quantityValid && bodyFor(quantity) !== null;
  const correcting = changed && quantity !== Number(item.quantity);
  const freezeDate = format(moveMonths === 12 ? addYears(parseISO(today), 1) : addMonths(parseISO(today), moveMonths), "yyyy-MM-dd");

  const run = async (work: () => Promise<Response>, success: string, update?: PantryUpdate) => {
    setBusy(true);
    setError("");
    try {
      const res = await work().catch(() => {
        throw new Error("Connexion interrompue : vérifiez le réseau puis réessayez.");
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.errors?.[0]?.message || "L’opération n’a pas abouti.");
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
    const res = await fetch(apiUrl("/api/pantry"), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => {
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
      const saved = body ? await patch({ ...body, expected_quantity: Number(item.quantity) }) : null;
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
        const res = await fetch(apiUrl(`/api/pantry/move?move_key=${move.key}`));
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
              expires_at: change.expires_at !== undefined ? change.expires_at ?? "" : lot.expires_at,
              date_type: change.date_type !== undefined ? change.date_type : lot.date_type,
            };
          }
          return next;
        });
      }
      if (edit && edit.expires_at !== undefined) setExpiresAt(edit.expires_at ?? "");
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
    const key = held ? { key: held.key, request: JSON.stringify(request) } : moveKeyFor(moveKey.current, request, () => crypto.randomUUID());
    moveKey.current = key;
    const label = `${shown(moveAmount)} ${unit(moveAmount)} de ${item.name}`;
    await savePendingMove({
      itemId: item.id, key: key.key, request: key.request, quantity: moveAmount, to, label,
      ...(frozen ? {} : { months: moveMonths }), edit: request.edit as MoveEdit | undefined,
    });
    return run(() => fetch(apiUrl("/api/pantry/move"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...request, today, move_key: key.key }),
    }).then(async (res) => {
      // Le serveur a répondu : déplacement fait, ou refusé et entièrement annulé
      await clearPendingMove(key.key);
      setHeld(null);
      setHeldNotice("");
      return res;
    }), frozen
      ? `${label} décongelés : à consommer sous ${THAWED_DAYS} jours.`
      : `${label} au congélateur.`);
  };

  const remove = () => run(() => fetch(apiUrl(`/api/pantry?id=${item.id}`), { method: "DELETE" }), `${item.name} retiré du garde-manger.`, { id: item.id, next: null });

  const typeCard = (value: Exclude<DateType, null>, title: string, hint: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={dateType === value}
      onClick={() => setDateType(dateType === value ? null : value)}
      className={`flex min-h-[64px] flex-col items-start justify-center gap-0.5 rounded-2xl px-3 text-left transition ${
        dateType === value
          ? "bg-primary-100 ring-2 ring-inset ring-primary-500 dark:bg-primary-900/40"
          : "bg-white ring-[1.5px] ring-inset ring-warm-300 dark:bg-gray-900 dark:ring-gray-700"
      }`}
    >
      <span className="text-sm font-semibold">{title}</span>
      <span className="text-xs text-muted dark:text-gray-400">{hint}</span>
    </button>
  );

  return (
    <div className="flex flex-col gap-5 pb-2 text-ink dark:text-white">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="pantry-quantity" className="text-[15px] font-semibold">{frozen ? "Au congélateur" : "En stock"}</label>
        <span className={`flex items-center gap-1 ${field}`}>
          <input
            id="pantry-quantity"
            inputMode="decimal"
            value={quantityText}
            onChange={(event) => setQuantityText(event.target.value.replace(/[^0-9.,]/g, "").slice(0, 8))}
            className="w-20 bg-transparent text-right outline-none font-numeric"
          />
          <span className="text-[15px] text-muted dark:text-gray-400">{unit(quantity)}</span>
        </span>
      </div>

      <div className="flex flex-col gap-1">
        {Number(item.quantity) > 0 && quantityValid && !changed && !moveOpen && !held && (
          <button type="button" disabled={busy} onClick={() => setQuantityText("0")}
            className="min-h-11 rounded-full bg-primary-100 text-sm font-semibold text-primary-800 dark:bg-primary-900 dark:text-primary-100">
            Terminé · mettre à zéro
          </button>
        )}
        {!quantityValid && <p role="alert">Indiquez une quantité entre 0 et 100 000.</p>}
        {correcting && (
          <>
            <p className="text-sm">Correction du stock sans gaspillage ni ajout au journal.</p>
            <button type="button" disabled={busy} onClick={save}
              className="min-h-12 rounded-full bg-primary-600 font-semibold text-white">
              Confirmer · {shown(quantity)} {unit(quantity)}
            </button>
            <button type="button" disabled={busy} className="min-h-11 text-sm underline"
              onClick={() => setQuantityText(shown(Number(item.quantity)))}>Rétablir la quantité</button>
            {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
          </>
        )}
        {Number(item.quantity) > 0 && (
          <ThrowAwayBlock item={item} today={today} disabled={busy || !quantityValid || changed || !!held || moveOpen}
            defaultOpen={state.expired && state.tone === "danger"} onDone={(message) => { onChanged(message); onClose(); }} />
        )}
      </div>

      <div className="flex flex-col gap-2.5">
        {multiLots ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-[15px] font-semibold">{lots.length} achats · dates sur l’emballage</legend>
            {lots.map((lot, index) => (
              <div key={lot.id} className="flex flex-col gap-2 rounded-2xl bg-warm-50 py-2 pl-3.5 pr-2 dark:bg-gray-800">
                <div className="flex items-center justify-between gap-3">
                  <span className="flex flex-col">
                    <label htmlFor={`pantry-lot-${lot.id}`} className="font-numeric text-[15px] font-semibold">{shown(lot.quantity)} {unit(lot.quantity)}</label>
                    {lotStates[index].label && (
                      <span className={`text-xs ${lotStates[index].tone === "danger" ? "text-red-700 dark:text-red-300" : lotStates[index].tone === "warning" ? "text-accent-800 dark:text-accent-200" : "text-muted dark:text-gray-400"}`}>{lotStates[index].label}</span>
                    )}
                  </span>
                  <input
                    id={`pantry-lot-${lot.id}`}
                    type="date"
                    value={lotEdit(lot).expires_at}
                    onChange={(event) => setLot(lot, { expires_at: event.target.value })}
                    className={`${field} w-[164px] font-numeric`}
                  />
                </div>
                {!frozen && (
                  <div role="radiogroup" aria-label={`Type de date du lot de ${shown(lot.quantity)} ${unit(lot.quantity)}`} className="flex items-center gap-1.5">
                    <span className="text-xs text-warm-600 dark:text-gray-400">Type</span>
                    {([["dlc", "DLC", "DLC · à consommer jusqu’au"], ["ddm", "DDM", "DDM · de préférence avant"]] as const).map(([value, short, label]) => {
                      const on = lotEdit(lot).date_type === value;
                      return (
                        <button
                          key={value}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          aria-label={label}
                          title={label}
                          onClick={() => setLot(lot, { date_type: on ? null : value })}
                          className={`h-8 rounded-full px-3 text-xs font-semibold ${on ? "bg-primary-100 text-primary-700 ring-[1.5px] ring-inset ring-primary-500 dark:bg-primary-900/40 dark:text-primary-100" : "bg-white ring-[1.5px] ring-inset ring-warm-300 dark:bg-gray-900 dark:ring-gray-700"}`}
                        >
                          {short}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </fieldset>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="pantry-date" className="text-[15px] font-semibold">Date sur l’emballage</label>
            <input id="pantry-date" type="date" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} className={`${field} w-[164px] font-numeric`} />
          </div>
        )}
        {!frozen && !multiLots && (
          <div role="radiogroup" aria-label="Type de date" className="grid grid-cols-2 gap-2">
            {typeCard("dlc", "À consommer jusqu’au", "DLC · produits frais")}
            {typeCard("ddm", "De préférence avant", "DDM · se garde au-delà")}
          </div>
        )}
        {state.message && <p role="status" className={`rounded-2xl px-3.5 py-2.5 text-[13px] font-medium leading-relaxed ${TONE_STYLES[state.tone]}`}>{state.message}</p>}
      </div>

      {heldNotice && <p role="status" className={`rounded-2xl px-3.5 py-2.5 text-[13px] font-medium leading-relaxed ${TONE_STYLES.warning}`}>{heldNotice}</p>}
      <div className="overflow-hidden rounded-[20px] bg-warm-50 dark:bg-gray-800">
        {!moveOpen ? (
          <button
            type="button"
            disabled={(!frozen && !state.canFreeze) || Number(item.quantity) <= 0}
            onClick={() => setMoveOpen(true)}
            className="flex min-h-[64px] w-full items-center gap-3.5 px-4 text-left disabled:cursor-not-allowed disabled:opacity-55"
          >
            {frozen ? <Sun size={20} aria-hidden="true" /> : <Snowflake size={20} aria-hidden="true" />}
            <span className="flex flex-1 flex-col gap-0.5">
              <span className="text-[15px] font-semibold">{frozen ? "Sortir du congélateur" : "Congeler une partie"}</span>
              <span className="text-xs text-muted dark:text-gray-400">
                {frozen
                  ? `Revient au frais, à consommer sous ${THAWED_DAYS} jours`
                  : Number(item.quantity) <= 0 ? "Plus rien en stock"
                  : state.canFreeze ? "Une ligne au congélateur, avec sa propre date"
                  : (multiLots ? lotEdit(lots[firstIndex]).date_type : dateType) === "dlc" ? "Impossible : la date limite est dépassée"
                  : "Précisez d’abord le type de date"}
              </span>
            </span>
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        ) : (
          <div className="flex flex-col gap-3 p-4">
            <div className="flex items-center justify-between gap-3">
              <label htmlFor="pantry-move" className="text-[15px] font-semibold">{frozen ? "Quantité à décongeler" : "Quantité à congeler"}</label>
              <span className={`flex items-center gap-1 ${field} ring-2 ring-primary-500`}>
                <input
                  id="pantry-move"
                  inputMode="decimal"
                  value={moveText}
                  onChange={(event) => setMoveText(event.target.value.replace(/[^0-9.,]/g, "").slice(0, 8))}
                  className="w-16 bg-transparent text-right outline-none font-numeric"
                />
                <span className="text-sm text-muted dark:text-gray-400">{unit(moveAmount)}</span>
              </span>
            </div>
            {!frozen && (
              <div className="flex flex-wrap gap-2" aria-label="Conservation au congélateur">
                {[{ months: 3, label: "3 mois" }, { months: 6, label: "6 mois" }, { months: 12, label: "1 an" }].map((option) => (
                  <button
                    key={option.months}
                    type="button"
                    aria-pressed={moveMonths === option.months}
                    onClick={() => setMoveMonths(option.months)}
                    className={`h-10 rounded-full px-4 text-sm font-semibold ${moveMonths === option.months ? "bg-primary-100 text-primary-700 ring-[1.5px] ring-inset ring-primary-500 dark:bg-primary-900/40 dark:text-primary-100" : "bg-white ring-[1.5px] ring-inset ring-warm-300 dark:bg-gray-900 dark:ring-gray-700"}`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}
            <p className="text-[13px] leading-relaxed text-muted dark:text-gray-300">
              {moveValid ? (
                frozen
                  ? <>Au frais : {shown(moveAmount)} {unit(moveAmount)}, à consommer sous {THAWED_DAYS} jours.<br />Reste au congélateur : {shown(Number(item.quantity) - moveAmount)} {unit(Number(item.quantity) - moveAmount)}.</>
                  : <>Au congélateur : {shown(moveAmount)} {unit(moveAmount)}, jusqu’au {format(parseISO(freezeDate), "dd/MM/yyyy")}.<br />Reste au frais : {shown(Number(item.quantity) - moveAmount)} {unit(Number(item.quantity) - moveAmount)}, date inchangée.</>
              ) : `Entre 0 et ${shown(Number(item.quantity))} ${unit(Number(item.quantity))}.`}
            </p>
            <div className="flex gap-2">
              <button type="button" disabled={!moveValid || busy} onClick={moveTo} className="h-11 flex-1 rounded-full bg-primary-500 text-sm font-semibold text-white disabled:opacity-50">
                {frozen ? "Décongeler" : "Congeler"} {moveValid ? `${shown(moveAmount)} ${unit(moveAmount)}` : ""}
              </button>
              <button type="button" onClick={() => setMoveOpen(false)} className="h-11 rounded-full px-4 text-sm font-semibold">Annuler</button>
            </div>
          </div>
        )}
        <Link href={`/suggestions-recettes?aliment=${item.ingredient_id}`} className="flex min-h-[60px] items-center gap-3.5 border-t border-warm-100 px-4 dark:border-gray-700">
          <ChefHat size={20} aria-hidden="true" />
          <span className="flex-1 text-[15px] font-semibold">Une recette avec {item.name.toLowerCase()}</span>
          <ChevronRight size={18} aria-hidden="true" />
        </Link>
      </div>

      {!correcting && error && <p role="alert" className="rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}

      <div className="flex flex-col gap-1.5">
        {!correcting && <button type="button" disabled={!changed || busy} onClick={save} className="h-14 rounded-full bg-primary-500 text-base font-semibold text-white disabled:opacity-50">
          Enregistrer
        </button>}

        {!confirmRemove ? (
          <button type="button" onClick={() => setConfirmRemove(true)} className="h-11 text-sm font-semibold text-muted dark:text-gray-400">Retirer du stock (erreur de saisie)</button>
        ) : (
          <div className="flex items-center justify-center gap-2 py-1">
            <span className="text-sm">Retirer {item.name.toLowerCase()} du garde-manger ?</span>
            <button type="button" disabled={busy} onClick={remove} className="h-10 rounded-full bg-red-700 px-4 text-sm font-semibold text-white">Retirer</button>
            <button type="button" onClick={() => setConfirmRemove(false)} className="h-10 rounded-full px-3 text-sm font-semibold">Non</button>
          </div>
        )}
      </div>
    </div>
  );
}
