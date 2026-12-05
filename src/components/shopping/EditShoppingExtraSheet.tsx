"use client";

import { useState } from "react";
import { apiUrl } from "@/lib/api";
import { unitLabel } from "@/lib/units";
import { extraUnitChoices, type ShoppingExtra } from "@/lib/shopping-extras";
import { BottomSheet } from "@/components/ui/BottomSheet";

const chip = (on: boolean) =>
  `h-10 rounded-full px-4 text-sm font-semibold ${on
    ? "bg-primary-100 text-primary-700 ring-[1.5px] ring-inset ring-primary-500 dark:bg-primary-900/40 dark:text-primary-100"
    : "bg-white ring-[1.5px] ring-inset ring-warm-300 dark:bg-gray-900 dark:ring-gray-700"}`;

/** Modification de la quantité (et de l'unité) d'un article ajouté à la liste de courses. */
export function EditShoppingExtraSheet({ extra, onClose, onSaved }: {
  extra: ShoppingExtra | null;
  onClose: () => void;
  onSaved: (extra: ShoppingExtra) => void;
}) {
  return (
    <BottomSheet open={extra !== null} title={extra?.name ?? ""} onClose={onClose}>
      {/* Remonté pour chaque article : le formulaire repart de ses valeurs */}
      {extra && <EditForm key={extra.id} extra={extra} onClose={onClose} onSaved={onSaved} />}
    </BottomSheet>
  );
}

function EditForm({ extra, onClose, onSaved }: { extra: ShoppingExtra; onClose: () => void; onSaved: (extra: ShoppingExtra) => void }) {
  const [amount, setAmount] = useState(extra.quantity === null ? "" : String(extra.quantity).replace(".", ","));
  const [unit, setUnit] = useState<string | null>(extra.unit);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const quantity = Number(amount.replace(",", "."));
  const hasQuantity = amount.trim() !== "";
  const valid = !hasQuantity || (Number.isFinite(quantity) && quantity > 0 && quantity <= 100000);

  const save = async (body: { quantity: number | null; unit: string | null }) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(apiUrl(`/api/shopping-list/extras/${extra.id}`), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data?.id !== "number") throw new Error(data?.error || data?.errors?.[0]?.message || "Modification impossible.");
      onSaved(data as ShoppingExtra);
      onClose();
    } catch (err) {
      setError(err instanceof TypeError ? "Connexion interrompue : la quantité n’a pas été modifiée." : err instanceof Error ? err.message : "Modification impossible.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4 pb-2 text-ink dark:text-white">
      <div className="flex flex-col gap-2">
        <label htmlFor="edit-extra-quantity" className="text-[15px] font-semibold">Quantité</label>
        <input
          id="edit-extra-quantity"
          inputMode="decimal"
          autoComplete="off"
          autoFocus
          value={amount}
          onChange={(event) => setAmount(event.target.value.replace(/[^0-9.,]/g, "").slice(0, 8))}
          onKeyDown={(event) => { if (event.key === "Enter" && valid && !busy) save({ quantity: hasQuantity ? quantity : null, unit }); }}
          placeholder="Sans quantité"
          className="h-12 w-36 rounded-[14px] bg-white px-3 text-right text-base font-semibold outline-none ring-2 ring-inset ring-primary-500 font-numeric dark:bg-gray-900"
        />
      </div>
      <div className="flex flex-col gap-2">
        <span className="text-[15px] font-semibold">Unité</span>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Unité">
          <button type="button" aria-pressed={unit === null} onClick={() => setUnit(null)} className={chip(unit === null)}>Aucune</button>
          {extraUnitChoices(extra.unit).map((value) => (
            <button key={value} type="button" aria-pressed={unit === value} onClick={() => setUnit(value)} className={chip(unit === value)}>
              {unitLabel(value, quantity || 0)}
            </button>
          ))}
        </div>
      </div>
      {!valid && <p role="alert" className="text-sm text-red-700 dark:text-red-300">Quantité invalide.</p>}
      {error && <p role="alert" className="rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
      <div className="flex gap-2.5">
        <button type="button" disabled={!valid || busy} onClick={() => save({ quantity: hasQuantity ? quantity : null, unit })}
          className="h-12 flex-1 rounded-full bg-primary-500 text-[15px] font-semibold text-white disabled:opacity-50">
          Enregistrer
        </button>
        <button type="button" onClick={onClose} className="h-12 rounded-full px-4 text-[15px] font-semibold">Annuler</button>
      </div>
    </div>
  );
}
