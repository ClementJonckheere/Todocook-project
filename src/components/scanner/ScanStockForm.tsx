"use client";

import { useState } from "react";
import { CircleAlert, Minus, Plus } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { expiryShortcuts } from "@/lib/expiry";
import { describePackage, formatAmount, pantryAddition, parseAmount, type PackagedProduct } from "@/lib/package-size";
import { unitLabel } from "@/lib/units";
import { isUnsureStatus, requestFor, type PendingRequest } from "@/lib/request-id";
import { clearUnsure, pantryScope, readUnsure, saveUnsure, type PantryWrite } from "@/lib/unsure-writes";

export const chipClass = (on: boolean) =>
  `h-10 rounded-full px-4 text-sm font-semibold transition ${on
    ? "bg-primary-100 text-primary-700 ring-[1.5px] ring-inset ring-primary-500 dark:bg-primary-900/40 dark:text-primary-100"
    : "bg-white ring-[1.5px] ring-inset ring-warm-300 dark:bg-gray-900 dark:ring-gray-700"}`;

/**
 * Scanner → garde-manger : nombre d'emballages (taille connue) ou poids/volume saisi, date facultative.
 * Le bouton annonce le résultat : « Ajouter 800 g au garde-manger ».
 */
export function ScanStockForm({ product, today, onDone }: {
  product: PackagedProduct & { id: number; name: string };
  today: string;
  onDone: (message: string) => void;
}) {
  const packaged = describePackage(product);
  const [amount, setAmount] = useState(packaged ? "1" : "");
  const [fallbackUnit, setFallbackUnit] = useState<"g" | "ml">("g");
  const [expiresAt, setExpiresAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Ajout envoyé sans réponse sûre : renvoyé avec le même identifiant, il n'est jamais compté deux fois
  // Un ajout de ce produit attend encore sa réponse (fiche fermée, nouveau scan…) : on le propose à la
  // vérification, avec le même identifiant, avant tout nouvel ajout volontaire
  const [restored] = useState(() => readUnsure<PantryWrite>(pantryScope(product.id)));
  const [pending, setPending] = useState<(PendingRequest & PantryWrite) | null>(() =>
    restored ? { id: restored.id, key: JSON.stringify(restored.data.body), ...restored.data } : null);
  const [unsure, setUnsure] = useState(restored !== null);
  const count = parseAmount(amount);
  const addition = pantryAddition(product, count, fallbackUnit);
  const step = (delta: number) => setAmount(String(Math.min(20, Math.max(1, (Number.isFinite(count) ? Math.round(count) : 0) + delta))));

  const send = async (body: Record<string, unknown>, label: string) => {
    const attempt = { ...requestFor(pending, body), body, label };
    const scope = pantryScope(product.id);
    setPending(attempt);
    // Gardé sur l'appareil avant l'envoi : si la réponse se perd, rescanner proposera de le vérifier
    saveUnsure<PantryWrite>(scope, attempt.id, { body, label });
    setBusy(true);
    setError("");
    try {
      const res = await fetch(apiUrl("/api/pantry"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, request_id: attempt.id }),
      });
      const data = await res.json().catch(() => null);
      if (isUnsureStatus(res.status) || (res.ok && !data?.item)) {
        setUnsure(true);
      } else if (!res.ok) {
        clearUnsure(scope, attempt.id);
        setUnsure(false);
        setError(data?.error || data?.errors?.[0]?.message || "Ajout impossible.");
      } else {
        clearUnsure(scope, attempt.id);
        setPending(null);
        setUnsure(false);
        onDone(`${label} ajoutés · ${formatAmount(Number(data.item.quantity))} ${unitLabel(data.item.unit, Number(data.item.quantity))} en stock`);
      }
    } catch {
      // Réponse perdue : le serveur a peut-être enregistré l'ajout
      setUnsure(true);
    } finally {
      setBusy(false);
    }
  };

  const submit = () => {
    if (!addition) return;
    send({ ingredient_id: product.id, ...addition, ...(expiresAt ? { expires_at: expiresAt } : {}) },
      `${formatAmount(addition.quantity)} ${unitLabel(addition.unit, addition.quantity)}`);
  };

  if (unsure && pending) {
    return (
      <div className="flex flex-col gap-4">
        <div role="alert" className="flex gap-3 rounded-2xl bg-accent-100 px-4 py-3.5 text-sm text-accent-800 dark:bg-accent-900/40 dark:text-accent-100">
          <CircleAlert size={20} aria-hidden="true" className="mt-0.5 shrink-0" />
          <p>
            <span className="font-semibold">Ajout à vérifier.</span> La connexion a été coupée avant la réponse : {pending.label} de {product.name} ont
            peut-être déjà été ajoutés. Vérifiez l’ajout : s’il est déjà enregistré, il ne sera pas compté deux fois.
          </p>
        </div>
        <button type="button" disabled={busy} onClick={() => send(pending.body, pending.label)} className="h-14 rounded-full bg-primary-500 text-base font-semibold text-white transition active:scale-[0.98] disabled:opacity-50">
          {busy ? "Vérification…" : "Vérifier l’ajout"}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {packaged ? (
        <div className="flex items-center justify-between gap-3">
          <span className="flex flex-col gap-0.5">
            <span className="text-[15px] font-semibold">Emballages</span>
            <span className="text-[13px] text-muted dark:text-gray-400">{packaged} chacun{addition ? ` · ${formatAmount(addition.quantity)} ${addition.unit} au total` : ""}</span>
          </span>
          <span className="flex items-center gap-1 rounded-full bg-warm-50 p-1.5 dark:bg-gray-800">
            <button type="button" aria-label="Un emballage de moins" onClick={() => step(-1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-white dark:bg-gray-900"><Minus size={16} aria-hidden="true" /></button>
            <label className="sr-only" htmlFor="scan-packs">Nombre d’emballages</label>
            <input id="scan-packs" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^0-9.,]/g, "").slice(0, 5))}
              className="w-11 bg-transparent text-center text-base font-semibold outline-none font-numeric" />
            <button type="button" aria-label="Un emballage de plus" onClick={() => step(1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-white dark:bg-gray-900"><Plus size={16} aria-hidden="true" /></button>
          </span>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="scan-amount" className="text-[15px] font-semibold">Quantité</label>
            <span className="flex items-center gap-2">
              <input id="scan-amount" inputMode="decimal" placeholder="500" value={amount} onChange={(event) => setAmount(event.target.value.replace(/[^0-9.,]/g, "").slice(0, 7))}
                className="h-12 w-24 rounded-[14px] bg-white px-3 text-right text-base font-semibold outline-none ring-2 ring-inset ring-primary-500 font-numeric dark:bg-gray-900" />
              {(["g", "ml"] as const).map((unit) => (
                <button key={unit} type="button" aria-pressed={fallbackUnit === unit} onClick={() => setFallbackUnit(unit)} className={chipClass(fallbackUnit === unit)}>{unit}</button>
              ))}
            </span>
          </div>
          <span className="text-[13px] text-muted dark:text-gray-400">Contenu de l’emballage inconnu : indiquez le poids ou le volume (voir l’étiquette).</span>
        </div>
      )}
      <div className="flex flex-col gap-2">
        <span className="text-[15px] font-semibold">À consommer avant <span className="font-normal text-muted">(facultatif)</span></span>
        <div className="flex flex-wrap gap-2">
          {expiryShortcuts(today).map((shortcut) => (
            <button key={shortcut.label} type="button" aria-pressed={expiresAt === shortcut.date} onClick={() => setExpiresAt(expiresAt === shortcut.date ? "" : shortcut.date)} className={chipClass(expiresAt === shortcut.date)}>
              {shortcut.label}
            </button>
          ))}
          <label className="sr-only" htmlFor="scan-date">Date sur l’emballage</label>
          <input id="scan-date" type="date" value={expiresAt} onChange={(event) => setExpiresAt(event.target.value)}
            className="h-10 rounded-full bg-white px-3 text-sm ring-[1.5px] ring-inset ring-warm-300 dark:bg-gray-900 dark:ring-gray-700" />
        </div>
      </div>
      {error && <p role="alert" className="rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
      <button type="button" disabled={!addition || busy} onClick={submit} className="h-14 rounded-full bg-primary-500 text-base font-semibold text-white transition active:scale-[0.98] disabled:opacity-50">
        {addition ? `Ajouter ${formatAmount(addition.quantity)} ${unitLabel(addition.unit, addition.quantity)} au garde-manger` : "Ajouter au garde-manger"}
      </button>
    </div>
  );
}
