"use client";

import { useState } from "react";
import { apiUrl } from "@/lib/api";
import { unitLabel } from "@/lib/units";

export function MealConsumption({ id, portions, planned, onChange }: {
  id: number;
  portions: number;
  planned: number;
  onChange: () => Promise<void>;
}) {
  const [amount, setAmount] = useState(String(portions || planned));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // Les portions consommées ont changé (après enregistrement) : on resynchronise le champ
  const [syncedPortions, setSyncedPortions] = useState(portions);
  if (syncedPortions !== portions) {
    setSyncedPortions(portions);
    setAmount(String(portions || planned));
  }
  const save = async (value: number) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(apiUrl("/api/meal-plans"), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, portions: value }),
      });
      if (!response.ok) throw new Error();
      setNotice(pantryNotice(value, (await response.json().catch(() => ({}))).pantry));
      await onChange();
    } catch {
      setError("Le journal n’a pas pu être mis à jour. Réessaie.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 space-y-1 text-sm">
      <p>{portions > 0 ? `Consommé · ${portions.toLocaleString("fr-FR")} portion(s)` : "Prévu"}</p>
      <div className="flex flex-wrap items-center gap-2">
        <label>Portions <input aria-label="Portions consommées" className="w-16 rounded border p-1" type="number" min="0.01" max="100" step="any" value={amount} onChange={e => setAmount(e.target.value)} /></label>
        <button disabled={busy || !(Number(amount) > 0 && Number(amount) <= 100)} onClick={() => save(Number(amount))} className="rounded bg-primary-600 px-3 py-2 text-white disabled:opacity-50">
          {portions ? "Ajuster" : "J’ai mangé"}
        </button>
        {portions > 0 && <button disabled={busy} onClick={() => save(0)} className="underline">Annuler la consommation</button>}
      </div>
      {notice && <p className="text-gray-500">{notice}</p>}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

type PantryChange = { deducted?: { name: string; amount: number; unit: string }[]; not_converted?: string[]; not_restored?: string[] };

/** Résumé des mouvements du garde-manger renvoyés par PATCH /api/meal-plans. */
export function pantryNotice(portions: number, pantry?: PantryChange): string {
  if (!pantry) return "";
  const notRestored = pantry.not_restored?.length
    ? ` Non remis (stock passé dans une autre unité) : ${pantry.not_restored.join(", ")}.` : "";
  if (portions === 0) return `Les ingrédients retirés du garde-manger y ont été remis.${notRestored}`;
  const parts = (pantry.deducted ?? []).filter(d => d.amount > 0)
    .map(d => `${d.amount.toLocaleString("fr-FR")} ${unitLabel(d.unit, d.amount)} de ${d.name}`);
  const lines: string[] = [];
  if (parts.length) lines.push(`Retiré du garde-manger : ${parts.join(", ")}.`);
  if (pantry.not_converted?.length) lines.push(`Non déduit (unité incompatible) : ${pantry.not_converted.join(", ")}.`);
  return lines.join(" ") + notRestored;
}
