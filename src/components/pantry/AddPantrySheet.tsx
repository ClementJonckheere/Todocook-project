"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ScanBarcode, Search } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { expiryShortcuts } from "@/lib/expiry";
import { unitLabel } from "@/lib/units";
import { isUnsureStatus, requestFor, type PendingRequest } from "@/lib/request-id";
import { clearUnsure, pantryScope, readUnsure, saveUnsure, type PantryWrite } from "@/lib/unsure-writes";
import { BottomSheet } from "@/components/ui/BottomSheet";

interface Ingredient {
  id: number;
  name: string;
  brand: string | null;
  unit: string | null;
  category: string | null;
}

const chip = (on: boolean) =>
  `h-10 rounded-full px-4 text-sm font-semibold ${on
    ? "bg-primary-100 text-primary-700 ring-[1.5px] ring-inset ring-primary-500 dark:bg-primary-900/40 dark:text-primary-100"
    : "bg-white ring-[1.5px] ring-inset ring-warm-300 dark:bg-gray-900 dark:ring-gray-700"}`;

/** Unités proposées : celle du catalogue, plus g/kg pour ce qui se pèse. */
const unitsFor = (ingredient: Ingredient) => {
  const base = ingredient.unit || "g";
  return base === "g" ? ["g", "kg"] : [base, ...(base === "pièce" ? ["g"] : [])];
};

/** Ajout d'un aliment au garde-manger depuis le catalogue (le scanner reste à un appui). */
export function AddPantrySheet({ open, today, onClose, onAdded }: {
  open: boolean;
  today: string;
  onClose: () => void;
  onAdded: (message: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ query: string; items: Ingredient[] }>({ query: "", items: [] });
  const [selected, setSelected] = useState<Ingredient | null>(null);
  const [amount, setAmount] = useState("");
  const [unit, setUnit] = useState("g");
  const [expiresAt, setExpiresAt] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // Ajout envoyé sans réponse sûre : renvoyé avec le même identifiant, il n'est jamais compté deux fois
  const [pending, setPending] = useState<PendingRequest | null>(null);
  const [unsure, setUnsure] = useState(false);

  const term = query.trim();
  useEffect(() => {
    if (term.length < 2) return;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(apiUrl(`/api/ingredients?search=${encodeURIComponent(term)}`));
        const data = await res.json();
        setResults({ query: term, items: Array.isArray(data) ? data : [] });
      } catch {
        setResults({ query: term, items: [] });
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [term]);
  const items = term.length >= 2 && results.query === term ? results.items : [];
  const searched = term.length >= 2 && results.query === term;

  const quantity = Number(amount.replace(",", "."));
  const valid = selected !== null && Number.isFinite(quantity) && quantity > 0 && quantity <= 100000;

  const reset = () => { setSelected(null); setAmount(""); setExpiresAt(""); setError(""); setQuery(""); setPending(null); setUnsure(false); };
  const close = () => {
    // Fermée sans savoir si l'ajout a été enregistré : le garde-manger est rechargé pour le montrer
    if (unsure) onAdded("Garde-manger rechargé : vérifiez si l’aliment a été ajouté.");
    reset();
    onClose();
  };

  const pick = (ingredient: Ingredient) => {
    setSelected(ingredient);
    setError("");
    // Un ajout de cet aliment attend encore sa réponse (fiche fermée, scanner…) : on propose de le
    // vérifier, avec le même identifiant, avant tout nouvel ajout
    const previous = readUnsure<PantryWrite>(pantryScope(ingredient.id));
    const body = previous?.data.body;
    if (previous && body) {
      setUnit(String(body.unit ?? unitsFor(ingredient)[0]));
      setAmount(String(body.quantity ?? "").replace(".", ","));
      setExpiresAt(typeof body.expires_at === "string" ? body.expires_at : "");
      setPending({ id: previous.id, key: JSON.stringify(body) });
      setUnsure(true);
      setError(`Un ajout de ${previous.data.label} n’a pas reçu de réponse : il a peut-être déjà été enregistré. Vérifiez l’ajout : il ne sera pas compté deux fois.`);
      return;
    }
    setUnit(unitsFor(ingredient)[0]);
    setAmount("");
    setExpiresAt("");
  };

  const submit = async () => {
    if (!valid || !selected) return;
    const body = pending && unsure ? JSON.parse(pending.key) as Record<string, unknown>
      : { ingredient_id: selected.id, quantity, unit, ...(expiresAt ? { expires_at: expiresAt } : {}) };
    const attempt = requestFor(pending, body);
    const scope = pantryScope(selected.id);
    const label = `${Number(body.quantity).toLocaleString("fr-FR")} ${unitLabel(String(body.unit), Number(body.quantity))}`;
    setPending(attempt);
    // Gardé sur l'appareil avant l'envoi : si la réponse se perd, rouvrir la fiche proposera de le vérifier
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
        setError("Connexion coupée avant la réponse : l’aliment a peut-être déjà été ajouté. Réessayez : il ne sera pas compté deux fois.");
        return;
      }
      clearUnsure(scope, attempt.id);
      if (!res.ok) throw new Error(data?.error || data?.errors?.[0]?.message || "Ajout impossible.");
      onAdded(`${label} de ${selected.name} ajoutés.`);
      reset();
      onClose();
    } catch (err) {
      const lost = !(err instanceof Error) || err instanceof TypeError;
      setUnsure(lost);
      setError(lost ? "Connexion coupée avant la réponse : l’aliment a peut-être déjà été ajouté. Réessayez : il ne sera pas compté deux fois." : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet open={open} title={selected ? selected.name : "Ajouter un aliment"} onClose={close}>
      {!selected ? (
        <div className="flex flex-col gap-3 pb-2 text-ink dark:text-white">
          <label className="flex h-12 items-center gap-2.5 rounded-full bg-warm-50 px-4 dark:bg-gray-800">
            <Search size={18} className="text-muted" aria-hidden="true" />
            <span className="sr-only">Nom de l’aliment</span>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Lait, tomates, riz…"
              className="flex-1 bg-transparent text-base outline-none placeholder:text-muted"
            />
          </label>
          <Link href="/scanner" className="flex min-h-[52px] items-center gap-3 rounded-[18px] bg-primary-100 px-4 text-[15px] font-semibold text-primary-700 dark:bg-primary-900/40 dark:text-primary-100">
            <ScanBarcode size={20} aria-hidden="true" /> Scanner un code-barres
          </Link>
          {searched && items.length === 0 && <p role="status" className="px-1 text-sm text-muted">Aucun aliment trouvé dans le catalogue.</p>}
          <ul className="divide-y divide-warm-100 dark:divide-gray-800">
            {items.map((ingredient) => (
              <li key={ingredient.id}>
                <button type="button" onClick={() => pick(ingredient)} className="flex min-h-[52px] w-full flex-col justify-center text-left">
                  <span className="text-[15px] font-semibold">{ingredient.name}</span>
                  {(ingredient.brand || ingredient.category) && <span className="text-xs text-muted dark:text-gray-400">{ingredient.brand ?? ingredient.category}</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <div className="flex flex-col gap-4 pb-2 text-ink dark:text-white">
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="add-quantity" className="text-[15px] font-semibold">Quantité</label>
            <div className="flex items-center gap-2">
              <input
                id="add-quantity"
                inputMode="decimal"
                autoComplete="off"
                value={amount}
                onChange={(event) => setAmount(event.target.value.replace(/[^0-9.,]/g, "").slice(0, 8))}
                disabled={unsure}
                placeholder="500"
                className="h-12 w-24 rounded-[14px] bg-white px-3 text-right text-base font-semibold outline-none ring-2 ring-inset ring-primary-500 font-numeric dark:bg-gray-900"
              />
              {unitsFor(selected).map((value) => (
                <button key={value} type="button" aria-pressed={unit === value} disabled={unsure} onClick={() => setUnit(value)} className={`${chip(unit === value)} disabled:opacity-60`}>
                  {unitLabel(value, quantity || 0)}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="add-date" className="text-[15px] font-semibold">Date sur l’emballage <span className="font-normal text-muted">(facultatif)</span></label>
            <input id="add-date" type="date" value={expiresAt} disabled={unsure} onChange={(event) => setExpiresAt(event.target.value)} className="h-12 rounded-[14px] bg-white px-3.5 text-base ring-[1.5px] ring-inset ring-warm-400 dark:bg-gray-900 dark:ring-gray-600" />
            <div className="flex flex-wrap gap-2">
              {expiryShortcuts(today).map((shortcut) => (
                <button key={shortcut.label} type="button" aria-pressed={expiresAt === shortcut.date} disabled={unsure} onClick={() => setExpiresAt(shortcut.date)} className={`${chip(expiresAt === shortcut.date)} disabled:opacity-60`}>
                  {shortcut.label}
                </button>
              ))}
            </div>
          </div>
          {error && <p role="alert" className="rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}
          <div className="flex gap-2.5">
            <button type="button" disabled={!valid || busy} onClick={submit} className="h-12 flex-1 rounded-full bg-primary-500 text-[15px] font-semibold text-white disabled:opacity-50">
              {busy && unsure ? "Vérification…" : unsure ? "Vérifier l’ajout" : valid ? `Ajouter ${quantity.toLocaleString("fr-FR")} ${unitLabel(unit, quantity)}` : "Ajouter au garde-manger"}
            </button>
            {/* Ajout peut-être déjà enregistré : rien ne change avant sa vérification (même identifiant renvoyé) */}
            {!unsure && <button type="button" onClick={() => setSelected(null)} className="h-12 rounded-full px-4 text-[15px] font-semibold">Retour</button>}
          </div>
        </div>
      )}
    </BottomSheet>
  );
}
