"use client";

import { useState } from "react";
import { purchase } from "@/lib/purchase";
import { quantityText } from "@/lib/units";

export function PackChoice({ name, needed, unit, size, buy }: {
  name: string; needed: number; unit: string; size?: number; buy: (quantity: number) => void;
}) {
  const [value, setValue] = useState(size ? String(size) : "");
  const amount = /^\d{1,7}([.,]\d{1,3})?$/.test(value) ? Number(value.replace(",", ".")) : 0;
  const pack = unit === "pièce" && !Number.isInteger(amount) ? null : purchase(needed, amount);
  return <details className="pb-2 pl-12 pr-3 text-sm">
    <summary className="cursor-pointer py-2 font-semibold text-primary-700 dark:text-primary-300">
      {pack ? pack.count + " × " + quantityText(amount, unit) + (pack.surplus ? " · reste " + quantityText(pack.surplus, unit) : "") : "Choisir un format"}
    </summary>
    <label className="flex items-center justify-between gap-2">Par paquet ({unit})
      <input inputMode="decimal" aria-label={"Format de " + name + " en " + unit} className="h-11 w-24 rounded-xl border bg-transparent px-2 text-base"
        value={value} onChange={event => setValue(event.target.value)} />
    </label>
    {pack ? <button type="button" className="my-2 min-h-11 w-full rounded-xl bg-primary-500 px-2 font-semibold text-white" onClick={() => buy(pack.quantity)}>
      Cocher {pack.count} paquet{pack.count > 1 ? "s" : ""} · {quantityText(pack.quantity, unit)}
    </button> : <p className="py-2">Indiquez la quantité d’un paquet.</p>}
    <p className="text-xs">Pour le vrac, cochez directement l’article.</p>
  </details>;
}
