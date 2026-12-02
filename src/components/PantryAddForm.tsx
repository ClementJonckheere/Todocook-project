"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { expiryShortcuts } from "@/lib/expiry";
import { describePackage, formatAmount, pantryAddition, parseAmount, type PackagedProduct } from "@/lib/package-size";

/** Ajout d'un produit scanné au garde-manger : quantité réelle (emballages ou poids) et date de péremption. */
export function PantryAddForm({ product, today, onAdded }: {
  product: PackagedProduct & { id: number; name: string };
  today: string;
  onAdded: (summary: string) => void;
}) {
  const packaged = describePackage(product);
  const [amount, setAmount] = useState(packaged ? "1" : "");
  const [fallbackUnit, setFallbackUnit] = useState<"g" | "ml">("g");
  const [expiresAt, setExpiresAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const addition = pantryAddition(product, parseAmount(amount), fallbackUnit);

  const submit = async () => {
    if (!addition) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(apiUrl("/api/pantry"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ingredient_id: product.id, ...addition, expires_at: expiresAt || undefined }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || data.errors?.[0]?.message || "Ajout impossible.");
      onAdded(`${formatAmount(addition.quantity)} ${addition.unit} ajoutés · ${formatAmount(Number(data.item.quantity))} ${data.item.unit} en stock`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ajout impossible.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 space-y-3 rounded-xl border border-gray-200 p-3 text-sm">
      <p className="font-medium text-gray-900">Ajouter au garde-manger</p>
      {packaged ? (
        <label className="flex flex-wrap items-center gap-2">
          Nombre d’emballages ({packaged})
          <input aria-label="Nombre d’emballages" type="number" min="0.25" step="any" inputMode="decimal" value={amount}
            onChange={(e) => setAmount(e.target.value)} className="w-20 rounded border px-2 py-1" />
          {addition && <span className="text-gray-500">= {formatAmount(addition.quantity)} {addition.unit}</span>}
        </label>
      ) : (
        <div className="space-y-1">
          <label className="flex flex-wrap items-center gap-2">
            Quantité
            <input aria-label="Quantité" type="number" min="1" step="any" inputMode="decimal" value={amount} placeholder="500"
              onChange={(e) => setAmount(e.target.value)} className="w-24 rounded border px-2 py-1" />
            <select aria-label="Unité" value={fallbackUnit} onChange={(e) => setFallbackUnit(e.target.value as "g" | "ml")} className="rounded border px-1 py-1">
              <option value="g">g</option>
              <option value="ml">ml</option>
            </select>
          </label>
          <p className="text-xs text-gray-500">Contenu de l’emballage inconnu : indiquez le poids ou le volume (voir l’étiquette).</p>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          Péremption <span className="text-gray-400">(facultatif)</span>
          <input aria-label="Date de péremption" type="date" value={expiresAt} min={today}
            onChange={(e) => setExpiresAt(e.target.value)} className="rounded border px-2 py-1" />
        </label>
        {expiryShortcuts(today).map((shortcut) => (
          <button key={shortcut.label} type="button" onClick={() => setExpiresAt(shortcut.date)} className="rounded bg-gray-100 px-2 py-1 text-xs">
            {shortcut.label}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="text-red-600">{error}</p>}
      <button type="button" onClick={submit} disabled={!addition || busy}
        className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary-500 py-3 font-medium text-white disabled:opacity-50">
        <Plus size={18} /> Ajouter au garde-manger
      </button>
    </div>
  );
}
