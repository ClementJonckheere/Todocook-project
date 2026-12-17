"use client";

import { useState } from "react";
import { Check, Snowflake, Refrigerator } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { expiryShortcuts } from "@/lib/expiry";
import { purchaseUnits, type PutAwayCandidate } from "@/lib/put-away";
import { newRequestId } from "@/lib/shopping-extras";
import { unitLabel } from "@/lib/units";
import { BottomSheet } from "@/components/ui/BottomSheet";

type Storage = "frais" | "congelateur";
interface Row {
  include: boolean;
  amount: string;
  unit: string;
  storage: Storage;
  expiresAt: string;
}

const chip = (on: boolean) =>
  `h-9 rounded-full px-3.5 text-sm font-semibold ${on
    ? "bg-primary-100 text-primary-700 ring-[1.5px] ring-inset ring-primary-500 dark:bg-primary-900/40 dark:text-primary-100"
    : "bg-white ring-[1.5px] ring-inset ring-warm-300 dark:bg-gray-900 dark:ring-gray-700"}`;

const parse = (amount: string) => Number(amount.replace(",", "."));
const validAmount = (amount: string) => {
  const value = parse(amount);
  return amount.trim() !== "" && Number.isFinite(value) && value > 0 && value <= 100000;
};

/**
 * « Ranger mes courses » : les articles cochés entrent au garde-manger avec la quantité réellement
 * achetée (celle de la liste est proposée), la date et le rangement. Rien n'est rangé deux fois :
 * le serveur ignore un article déjà rangé, on peut donc réessayer après une coupure.
 */
export function PutAwaySheet({ open, week, today, candidates, onClose, onDone }: {
  open: boolean;
  week: string;
  today: string;
  candidates: PutAwayCandidate[];
  onClose: () => void;
  /** Rangement terminé (message à afficher) : la liste doit être rechargée */
  /** refs : articles rangés, dont les coches en attente sur l'appareil sont devenues obsolètes */
  onDone: (message: string, refs: PutAwayCandidate["ref"][]) => void;
}) {
  // Seules les modifications sont gardées ; le reste vient de la liste
  const [edits, setEdits] = useState<Record<string, Partial<Row>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Demande envoyée sans réponse sûre : renvoyée avec le même identifiant, elle ne range rien deux fois
  const [pending, setPending] = useState<{ id: string; key: string } | null>(null);

  const rowOf = (candidate: PutAwayCandidate): Row => ({
    include: true,
    amount: candidate.quantity !== null ? candidate.quantity.toLocaleString("fr-FR", { maximumFractionDigits: 3, useGrouping: false }) : "",
    unit: candidate.unit,
    storage: "frais",
    expiresAt: "",
    ...edits[candidate.key],
  });
  const edit = (key: string, change: Partial<Row>) => setEdits((current) => ({ ...current, [key]: { ...current[key], ...change } }));

  const rows = candidates.map((candidate) => ({ candidate, row: rowOf(candidate) }));
  const chosen = rows.filter(({ row }) => row.include);
  const invalid = chosen.filter(({ row }) => !validAmount(row.amount));

  const close = () => { setEdits({}); setError(""); setPending(null); onClose(); };

  const submit = async () => {
    if (chosen.length === 0 || invalid.length > 0) return;
    const items = chosen.map(({ candidate, row }) => ({
      ...candidate.ref,
      quantity: parse(row.amount),
      unit: row.unit,
      storage: row.storage,
      ...(row.expiresAt ? { expires_at: row.expiresAt } : {}),
    }));
    const key = JSON.stringify({ week, items });
    const attempt = pending?.key === key ? pending : { id: newRequestId(), key };
    setPending(attempt);
    setBusy(true);
    setError("");
    try {
      const res = await fetch(apiUrl("/api/shopping-list/put-away"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ week, items, request_id: attempt.id }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !Array.isArray(data?.stored)) {
        setError(data?.error || data?.errors?.[0]?.message || "Rangement impossible. Réessayez.");
        return;
      }
      const count = data.stored.length + (data.skipped ?? 0);
      setEdits({});
      setPending(null);
      onDone(`${count} article${count > 1 ? "s" : ""} rangé${count > 1 ? "s" : ""} au garde-manger.`, chosen.map(({ candidate }) => candidate.ref));
    } catch {
      setError("Connexion interrompue. Réessayez : un article déjà rangé ne sera pas ajouté deux fois.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet open={open} title="Ranger mes courses" onClose={close}>
      <div className="flex flex-col gap-3 pb-2 text-ink dark:text-white">
        <p className="text-sm text-muted dark:text-gray-400">
          Indiquez ce que vous avez réellement acheté : la quantité, la date sur l’emballage et où vous le rangez.
        </p>
        <ul className="flex flex-col gap-2.5">
          {rows.map(({ candidate, row }) => {
            const id = candidate.key;
            const bad = row.include && !validAmount(row.amount);
            return (
              <li key={id} className={`flex flex-col gap-3 rounded-[20px] p-3.5 ring-[1.5px] ring-inset ${row.include ? "bg-white ring-warm-300 dark:bg-gray-900 dark:ring-gray-700" : "bg-warm-50 ring-transparent dark:bg-gray-800"}`}>
                <button type="button" role="checkbox" aria-checked={row.include} onClick={() => edit(id, { include: !row.include })} className="flex items-center gap-3 text-left">
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 ${row.include ? "border-primary-500 bg-primary-500" : "border-warm-400"}`}>
                    {row.include && <Check size={14} className="text-white" aria-hidden="true" />}
                  </span>
                  <span className={`min-w-0 flex-1 text-[15px] font-semibold ${row.include ? "" : "text-muted line-through"}`}>{candidate.name}</span>
                </button>
                {row.include && (
                  <>
                    <div className="flex flex-wrap items-center gap-2">
                      <label htmlFor={`${id}-qty`} className="sr-only">Quantité achetée de {candidate.name}</label>
                      <input
                        id={`${id}-qty`}
                        inputMode="decimal"
                        autoComplete="off"
                        value={row.amount}
                        aria-invalid={bad}
                        onChange={(event) => edit(id, { amount: event.target.value.replace(/[^0-9.,]/g, "").slice(0, 8) })}
                        placeholder="Quantité"
                        className={`h-10 w-24 rounded-[12px] bg-white px-3 text-right text-base font-semibold outline-none ring-2 ring-inset font-numeric dark:bg-gray-950 ${bad ? "ring-red-500" : "ring-primary-500"}`}
                      />
                      {purchaseUnits(candidate.unit).map((value) => (
                        <button key={value} type="button" aria-pressed={row.unit === value} onClick={() => edit(id, { unit: value })} className={chip(row.unit === value)}>
                          {unitLabel(value, parse(row.amount) || 0)}
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-2" role="group" aria-label={`Rangement de ${candidate.name}`}>
                      <button type="button" aria-pressed={row.storage === "frais"} onClick={() => edit(id, { storage: "frais" })} className={`${chip(row.storage === "frais")} inline-flex items-center gap-1.5`}>
                        <Refrigerator size={15} aria-hidden="true" /> Frais
                      </button>
                      <button type="button" aria-pressed={row.storage === "congelateur"} onClick={() => edit(id, { storage: "congelateur" })} className={`${chip(row.storage === "congelateur")} inline-flex items-center gap-1.5`}>
                        <Snowflake size={15} aria-hidden="true" /> Congélateur
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label htmlFor={`${id}-date`} className="sr-only">Date sur l’emballage de {candidate.name} (facultatif)</label>
                      <input id={`${id}-date`} type="date" value={row.expiresAt} onChange={(event) => edit(id, { expiresAt: event.target.value })}
                        className="h-10 rounded-[12px] bg-white px-3 text-sm ring-[1.5px] ring-inset ring-warm-400 dark:bg-gray-950 dark:ring-gray-600" />
                      {expiryShortcuts(today).map((shortcut) => (
                        <button key={shortcut.label} type="button" aria-pressed={row.expiresAt === shortcut.date} onClick={() => edit(id, { expiresAt: shortcut.date })} className={chip(row.expiresAt === shortcut.date)}>
                          {shortcut.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
        {invalid.length > 0 && (
          <p role="alert" className="text-sm text-red-700 dark:text-red-300">
            Indiquez la quantité achetée de {invalid.map(({ candidate }) => candidate.name).join(", ")}.
          </p>
        )}
        {error && <p role="alert" className="rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
        <button type="button" disabled={busy || chosen.length === 0 || invalid.length > 0} onClick={submit}
          className="h-12 rounded-full bg-primary-500 text-[15px] font-semibold text-white disabled:opacity-50">
          {busy ? "Rangement…" : chosen.length === 0 ? "Aucun article choisi" : `Ranger ${chosen.length} article${chosen.length > 1 ? "s" : ""}`}
        </button>
      </div>
    </BottomSheet>
  );
}
