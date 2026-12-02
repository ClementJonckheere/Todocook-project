"use client";

import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { expiryInfo, expiryShortcuts, type ExpiryStatus } from "@/lib/expiry";

export const EXPIRY_STYLES: Record<ExpiryStatus, string> = {
  expired: "bg-red-50 text-red-700",
  soon: "bg-orange-50 text-orange-700",
  ok: "text-gray-500",
  none: "text-gray-400",
};

/** Date de péremption d'un aliment du garde-manger : affichage et modification. */
export function PantryExpiry({ id, name, expiresAt, today, onSaved }: {
  id: number;
  name: string;
  expiresAt: string | null;
  today: string;
  onSaved: () => Promise<void> | void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(expiresAt ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const info = expiryInfo(expiresAt, today);

  const save = async (date: string | null) => {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(apiUrl("/api/pantry"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, expires_at: date }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "La date n’a pas pu être enregistrée.");
      }
      setEditing(false);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "La date n’a pas pu être enregistrée.");
    } finally {
      setBusy(false);
    }
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => { setValue(expiresAt ?? ""); setEditing(true); }}
        className={`mt-1 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs ${EXPIRY_STYLES[info.status]}`}
        aria-label={`Date de péremption de ${name}${info.label ? ` : ${info.label}` : ""}. Modifier`}
      >
        <CalendarClock size={12} />
        {info.label || "Ajouter une date de péremption"}
      </button>
    );
  }

  return (
    <div className="mt-2 space-y-2 text-xs">
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1">
          Péremption
          <input
            type="date"
            aria-label={`Date de péremption de ${name}`}
            className="rounded border px-1 py-0.5"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </label>
        {expiryShortcuts(today).map((shortcut) => (
          <button key={shortcut.label} type="button" onClick={() => setValue(shortcut.date)} className="rounded bg-gray-100 px-2 py-1">
            {shortcut.label}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy || !value} onClick={() => save(value)} className="rounded bg-primary-500 px-3 py-1 font-medium text-white disabled:opacity-50">
          Enregistrer
        </button>
        {expiresAt && (
          <button type="button" disabled={busy} onClick={() => save(null)} className="underline">Retirer la date</button>
        )}
        <button type="button" disabled={busy} onClick={() => setEditing(false)} className="text-gray-500">Annuler</button>
      </div>
      {error && <p role="alert" className="text-red-600">{error}</p>}
    </div>
  );
}
