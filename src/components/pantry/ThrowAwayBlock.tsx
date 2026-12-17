"use client";

import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { unitLabel } from "@/lib/units";
import { requestFor, type PendingRequest } from "@/lib/request-id";
import { PANTRY_REASONS, type WasteReason } from "@/lib/waste";

interface ThrowableItem {
  id: number;
  name: string;
  quantity: number;
  unit: string;
  lots?: { quantity: number; expires_at: string | null }[];
}

const parseAmount = (text: string) => Number(text.replace(/[\s\u00a0\u202f]/g, "").replace(",", "."));
const shown = (value: number) => (Math.round(value * 1000) / 1000).toLocaleString("fr-FR");

/** Quantité dont la date est dépassée (lots), proposée par défaut */
export function expiredAmount(item: ThrowableItem, today: string): number {
  const lots = item.lots ?? [];
  return Math.round(lots.filter((lot) => lot.expires_at && lot.expires_at < today).reduce((sum, lot) => sum + Number(lot.quantity), 0) * 1000) / 1000;
}

/**
 * « Jeter » un aliment du garde-manger : quantité (par défaut ce qui est périmé, sinon tout) et motif.
 * Compté dans l'analyse du gaspillage, contrairement à « Retirer du stock » (erreur de saisie).
 */
export function ThrowAwayBlock({ item, today, disabled, defaultOpen = false, onDone }: {
  item: ThrowableItem;
  today: string;
  disabled?: boolean;
  /** Ouvert d'emblée (date limite dépassée : c'est l'action attendue) */
  defaultOpen?: boolean;
  onDone: (message: string) => void;
}) {
  const expired = expiredAmount(item, today);
  const [open, setOpen] = useState(defaultOpen);
  const [text, setText] = useState(shown(expired > 0 ? expired : Number(item.quantity)));
  const [reason, setReason] = useState<WasteReason>(expired > 0 ? "perime" : "abime");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Même demande renvoyée après une coupure : même identifiant, l'aliment n'est jeté qu'une fois
  const pending = useRef<PendingRequest | null>(null);
  // Ouvert d'emblée : amené à l'écran (il est en bas de la fiche)
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!defaultOpen) return;
    const timer = setTimeout(() => box.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 350);
    return () => clearTimeout(timer);
  }, [defaultOpen]);

  const amount = parseAmount(text);
  const valid = Number.isFinite(amount) && amount > 0 && amount <= Number(item.quantity) + 0.0005;
  const unit = (value: number) => unitLabel(item.unit, value);

  const submit = async () => {
    const payload = { pantry_item_id: item.id, quantity: amount, reason, today };
    const request = requestFor(pending.current, payload);
    pending.current = request;
    setBusy(true);
    setError("");
    try {
      const res = await fetch(apiUrl("/api/waste"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, request_id: request.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status >= 500) { setError("Non enregistré : réessayez, rien ne sera jeté deux fois."); return; }
      pending.current = null;
      if (!res.ok) { setError(data.error || data.errors?.[0]?.message || "Non enregistré."); return; }
      onDone(`${shown(amount)} ${unit(amount)} de ${item.name.toLowerCase()} ${amount > 1 ? "jetés" : "jeté"} : compté dans « Gaspillage ».`);
    } catch {
      setError("Connexion interrompue : réessayez, rien ne sera jeté deux fois.");
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button type="button" disabled={disabled} onClick={() => setOpen(true)} className="flex h-11 items-center justify-center gap-2 text-sm font-semibold text-red-700 dark:text-red-400">
        <Trash2 size={16} aria-hidden="true" />Jeter{expired > 0 ? ` · ${shown(expired)} ${unit(expired)} à date dépassée` : ""}
      </button>
    );
  }

  return (
    <div ref={box} className="flex flex-col gap-3 rounded-[18px] bg-red-50/60 p-4 dark:bg-red-950/30" role="group" aria-label="Jeter">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="throw-quantity" className="text-[15px] font-semibold">Quantité jetée</label>
        <span className="flex h-12 items-center gap-1 rounded-[14px] bg-white px-3.5 text-base font-semibold ring-[1.5px] ring-inset ring-warm-400 focus-within:ring-2 focus-within:ring-primary-500 dark:bg-gray-900 dark:ring-gray-600">
          <input
            id="throw-quantity"
            inputMode="decimal"
            value={text}
            onChange={(event) => setText(event.target.value.replace(/[^0-9.,]/g, "").slice(0, 8))}
            className="w-16 bg-transparent text-right outline-none font-numeric"
          />
          <span className="text-sm text-muted dark:text-gray-400">{unit(amount)}</span>
        </span>
      </div>
      <div role="radiogroup" aria-label="Motif" className="flex flex-wrap gap-2">
        {PANTRY_REASONS.map((option) => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={reason === option.value}
            onClick={() => setReason(option.value)}
            className={`h-10 rounded-full px-4 text-sm font-semibold ${reason === option.value ? "bg-ink text-white dark:bg-white dark:text-ink" : "bg-white ring-[1.5px] ring-inset ring-warm-300 dark:bg-gray-900 dark:ring-gray-700"}`}
          >
            {option.label}
          </button>
        ))}
      </div>
      {!valid && <p className="text-[13px] text-muted dark:text-gray-400">Entre 0 et {shown(Number(item.quantity))} {unit(Number(item.quantity))}.</p>}
      {error && <p role="alert" className="text-sm text-red-800 dark:text-red-200">{error}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={!valid || busy || disabled} onClick={submit} className="h-11 flex-1 rounded-full bg-red-700 text-sm font-semibold text-white disabled:opacity-50">
          Jeter {valid ? `${shown(amount)} ${unit(amount)}` : ""}
        </button>
        <button type="button" onClick={() => { setOpen(false); setError(""); }} className="h-11 rounded-full px-4 text-sm font-semibold">Annuler</button>
      </div>
    </div>
  );
}
