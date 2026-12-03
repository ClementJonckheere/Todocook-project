"use client";

import { useState } from "react";
import Link from "next/link";
import { ChevronRight, ChefHat, Snowflake, Sun } from "lucide-react";
import { addMonths, addYears, format, parseISO } from "date-fns";
import { apiUrl } from "@/lib/api";
import { freshness, FREEZER_MONTHS, THAWED_DAYS, type DateType } from "@/lib/expiry";
import { unitLabel } from "@/lib/units";
import { BottomSheet } from "@/components/ui/BottomSheet";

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
      {item && <PantryItemForm key={`${item.id}-${item.quantity}-${item.expires_at}-${item.date_type}-${(item.lots ?? []).map((lot) => `${lot.id}:${lot.quantity}:${lot.expires_at}`).join()}`} item={item} today={today} onClose={onClose} onChanged={onChanged} />}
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
  // Plusieurs achats à des dates différentes : chaque lot garde sa date, modifiable séparément
  const lots = item.lots ?? [];
  const multiLots = lots.length > 1;
  const [lotDates, setLotDates] = useState<Record<number, string>>(() => Object.fromEntries(lots.map((lot) => [lot.id, lot.expires_at ?? ""])));
  const changedLots = multiLots ? lots.filter((lot) => (lotDates[lot.id] || null) !== lot.expires_at) : [];
  const earliestDate = multiLots
    ? lots.map((lot) => lotDates[lot.id] || null).filter((date): date is string => date !== null).sort()[0] ?? null
    : expiresAt || null;

  const quantity = parseAmount(quantityText);
  const quantityValid = Number.isFinite(quantity) && quantity >= 0 && quantity <= 100000;
  const unit = (value: number) => unitLabel(item.unit, value);
  const lotStates = lots.map((lot) => freshness((multiLots ? lotDates[lot.id] : expiresAt) || null, today, dateType));
  const state = multiLots
    ? { ...freshness(earliestDate, today, dateType), canFreeze: lotStates.some((lotState) => lotState.canFreeze) }
    : freshness(expiresAt || null, today, dateType);
  const moveAmount = parseAmount(moveText);
  const moveValid = Number.isFinite(moveAmount) && moveAmount > 0 && moveAmount <= Number(item.quantity);
  const changed = quantityValid && (quantity !== Number(item.quantity) || dateType !== item.date_type
    || (multiLots ? changedLots.length > 0 : (expiresAt || null) !== item.expires_at));
  const freezeDate = format(moveMonths === 12 ? addYears(parseISO(today), 1) : addMonths(parseISO(today), moveMonths), "yyyy-MM-dd");

  const run = async (work: () => Promise<Response>, success: string, update?: PantryUpdate, before?: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await before?.();
      const res = await work();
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
    const res = await fetch(apiUrl("/api/pantry"), { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: item.id, ...body }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || data.errors?.[0]?.message || "L’opération n’a pas abouti.");
    return data;
  };
  // Dates des lots modifiés d'abord (une baisse de quantité peut ensuite vider un lot)
  const saveLotDates = async () => {
    for (const lot of changedLots) await patch({ lot_id: lot.id, expires_at: lotDates[lot.id] || null });
  };

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      await saveLotDates();
      // Réponse du serveur : quantité totale, date du premier lot et lots à jour
      const saved: PantryLine = await patch(multiLots ? { quantity, date_type: dateType } : { quantity, expires_at: expiresAt || null, date_type: dateType });
      onChanged(`${item.name} mis à jour.`, { id: item.id, next: saved });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "L’opération n’a pas abouti.");
    } finally {
      setBusy(false);
    }
  };

  // La date et son type choisis dans la fiche sont enregistrés avant de congeler : le serveur s'appuie sur eux
  const saveDate = async () => {
    await saveLotDates();
    if (multiLots ? dateType === item.date_type : (expiresAt || null) === item.expires_at && dateType === item.date_type) return;
    await patch(multiLots ? { date_type: dateType } : { expires_at: expiresAt || null, date_type: dateType });
  };

  const moveTo = () => run(() => fetch(apiUrl("/api/pantry/move"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: item.id, quantity: moveAmount, to: frozen ? "frais" : "congelateur", today, ...(frozen ? {} : { expires_at: freezeDate }) }),
  }), frozen
    ? `${shown(moveAmount)} ${unit(moveAmount)} de ${item.name} décongelés : à consommer sous ${THAWED_DAYS} jours.`
    : `${shown(moveAmount)} ${unit(moveAmount)} de ${item.name} au congélateur.`, undefined, saveDate);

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

      <div className="flex flex-col gap-2.5">
        {multiLots ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-[15px] font-semibold">{lots.length} achats · dates sur l’emballage</legend>
            {lots.map((lot, index) => (
              <div key={lot.id} className="flex items-center justify-between gap-3 rounded-2xl bg-warm-50 py-2 pl-3.5 pr-2 dark:bg-gray-800">
                <span className="flex flex-col">
                  <label htmlFor={`pantry-lot-${lot.id}`} className="font-numeric text-[15px] font-semibold">{shown(lot.quantity)} {unit(lot.quantity)}</label>
                  {lotStates[index].label && (
                    <span className={`text-xs ${lotStates[index].tone === "danger" ? "text-red-700 dark:text-red-300" : lotStates[index].tone === "warning" ? "text-accent-800 dark:text-accent-200" : "text-muted dark:text-gray-400"}`}>{lotStates[index].label}</span>
                  )}
                </span>
                <input
                  id={`pantry-lot-${lot.id}`}
                  type="date"
                  value={lotDates[lot.id] ?? ""}
                  onChange={(event) => setLotDates({ ...lotDates, [lot.id]: event.target.value })}
                  className={`${field} w-[164px] font-numeric`}
                />
              </div>
            ))}
          </fieldset>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="pantry-date" className="text-[15px] font-semibold">Date sur l’emballage</label>
            <input id="pantry-date" type="date" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)} className={`${field} w-[164px] font-numeric`} />
          </div>
        )}
        {!frozen && (
          <div role="radiogroup" aria-label="Type de date" className="grid grid-cols-2 gap-2">
            {typeCard("dlc", "À consommer jusqu’au", "DLC · produits frais")}
            {typeCard("ddm", "De préférence avant", "DDM · se garde au-delà")}
          </div>
        )}
        {state.message && <p role="status" className={`rounded-2xl px-3.5 py-2.5 text-[13px] font-medium leading-relaxed ${TONE_STYLES[state.tone]}`}>{state.message}</p>}
      </div>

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
                  : dateType === "dlc" ? "Impossible : la date limite est dépassée"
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

      {error && <p role="alert" className="rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}

      <div className="flex flex-col gap-1.5">
        <button type="button" disabled={!changed || busy} onClick={save} className="h-14 rounded-full bg-primary-500 text-base font-semibold text-white disabled:opacity-50">
          Enregistrer
        </button>
        {!confirmRemove ? (
          <button type="button" onClick={() => setConfirmRemove(true)} className="h-11 text-sm font-semibold text-red-700 dark:text-red-400">Retirer du stock</button>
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
