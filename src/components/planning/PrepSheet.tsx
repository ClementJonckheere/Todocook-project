"use client";

import { useRef, useState } from "react";
import { requestFor, type PendingRequest } from "@/lib/request-id";
import { format, parseISO } from "date-fns";
import { fr } from "date-fns/locale";
import { Minus, Plus, Snowflake, Thermometer, Trash2, Undo2 } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { capitalize } from "@/lib/units";
import { BottomSheet } from "@/components/ui/BottomSheet";
import { addDays, portionsText, prepState, prepSummary, limitLabel, type MealPrep } from "@/lib/meal-prep";

const MEALS = [
  { id: "petit-dejeuner", label: "Petit-déj." },
  { id: "dejeuner", label: "Déjeuner" },
  { id: "collation", label: "Collation" },
  { id: "diner", label: "Dîner" },
];
const MEAL_LABELS: Record<string, string> = { "petit-dejeuner": "Petit-déjeuner", dejeuner: "Déjeuner", collation: "Collation", diner: "Dîner" };

const dayText = (day: string, today: string) =>
  day === today ? "Aujourd’hui" : day === addDays(today, 1) ? "Demain" : capitalize(format(parseISO(day), "EEE d", { locale: fr }).replace(".", ""));

/** Badge de conservation : abricot quand il faut finir le plat bientôt */
export function UseByBadge({ prep, today }: { prep: MealPrep; today: string }) {
  const state = prepState(prep, today);
  const urgent = state !== "ok" && prep.storage === "frais";
  return (
    <span className={`inline-flex items-center gap-1 self-start rounded-full px-2.5 py-0.5 text-xs font-semibold ${
      urgent ? "bg-accent-100 text-accent-700" : "bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-100"
    }`}>
      {prep.storage === "congelateur" && <Snowflake size={12} aria-hidden="true" />}
      {limitLabel(prep, today)}
    </span>
  );
}

/**
 * Fiche d'un plat cuisiné en avance : prévoir des portions dans le planning (entre aujourd'hui et la
 * date limite), congeler ou décongeler, jeter les portions libres, annuler le plat.
 */
export function PrepSheet({ prep, today, initialDay, onClose, onDone }: {
  prep: MealPrep | null;
  today: string;
  /** Jour proposé d'abord (jour affiché dans le planning) */
  initialDay?: string;
  onClose: () => void;
  /** Action réussie : message à afficher, la liste est rechargée */
  onDone: (message: string) => void;
}) {
  const [draft, setDraft] = useState<{ id: number; day: string | null; meal: string; portions: number; confirmDiscard: boolean; confirmCancel: boolean }>({ id: 0, day: null, meal: "dejeuner", portions: 1, confirmDiscard: false, confirmCancel: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const current = prep && draft.id === prep.id ? draft : { id: prep?.id ?? 0, day: null, meal: "dejeuner", portions: 1, confirmDiscard: false, confirmCancel: false };
  const set = (patch: Partial<typeof current>) => setDraft({ ...current, ...patch });
  // Jours possibles : d'aujourd'hui (ou de la cuisson) à la date limite, une semaine au plus
  const first = prep && prep.cooked_on > today ? prep.cooked_on : today;
  const days = prep ? Array.from({ length: 7 }, (_, i) => addDays(first, i)).filter((day) => day <= prep.use_by) : [];
  const day = current.day ?? (initialDay && days.includes(initialDay) ? initialDay : days[0] ?? null);
  const portions = Math.min(current.portions, prep?.available ?? 0);

  // « Jeter » renvoyé après une coupure : même identifiant, les portions ne sont comptées qu'une fois
  const discardRequest = useRef<PendingRequest | null>(null);
  // « Prévoir » renvoyé après une coupure : même identifiant, le repas n'est pas ajouté deux fois
  const planRequest = useRef<PendingRequest | null>(null);
  const send = async (init: RequestInit & { path: string }, message: string) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch(apiUrl(init.path), { ...init, headers: { "Content-Type": "application/json" } });
      const body = await res.json().catch(() => null);
      if (res.status < 500) { discardRequest.current = null; planRequest.current = null; }
      if (!res.ok) { setError(body?.error ?? "Action impossible. Réessayez."); return; }
      onDone(message);
    } catch {
      setError("Pas de connexion. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  const plan = () => {
    if (!prep || !day) return;
    const payload = { prep_id: prep.id, date: day, meal_type: current.meal, planned_portions: portions, today };
    planRequest.current = requestFor(planRequest.current, payload);
    send(
      { path: "/api/meal-plans", method: "POST", body: JSON.stringify({ ...payload, request_id: planRequest.current.id }) },
      `${portionsText(portions)} de « ${prep.recipe_name} » ${portions > 1 ? "prévues" : "prévue"} : ${dayText(day, today).toLowerCase()}, ${MEAL_LABELS[current.meal].toLowerCase()}.`
    );
  };
  const keep = (action: "freeze" | "thaw") => prep && send(
    { path: "/api/meal-preps", method: "PATCH", body: JSON.stringify({ id: prep.id, action, today }) },
    action === "freeze" ? `« ${prep.recipe_name} » mis au congélateur.` : `« ${prep.recipe_name} » décongelé : à finir d’ici demain.`
  );
  const discard = () => {
    if (!prep) return;
    if (!current.confirmDiscard) { set({ confirmDiscard: true }); return; }
    const request = requestFor(discardRequest.current, { id: prep.id, available: prep.available });
    discardRequest.current = request;
    send({ path: "/api/meal-preps", method: "PATCH", body: JSON.stringify({ id: prep.id, action: "discard", today, request_id: request.id }) },
      `${portionsText(prep.available)} de « ${prep.recipe_name} » ${prep.available > 1 ? "jetées" : "jetée"} : compté dans « Gaspillage ».`);
  };

  const expired = prep ? prepState(prep, today) === "expired" : false;

  return (
    <BottomSheet open={prep !== null} title={prep?.recipe_name ?? "Plat préparé"} onClose={() => { setError(""); onClose(); }}>
      {prep && (
        <div className="flex flex-col gap-3 pb-2 text-ink dark:text-white">
          <div className="flex flex-col gap-1.5">
            <span className="text-sm">{prepSummary(prep)} · {prep.calories} kcal la portion</span>
            <UseByBadge prep={prep} today={today} />
          </div>

          {prep.plans.length > 0 && (
            <ul className="flex flex-col gap-1 rounded-[18px] bg-warm-50 p-3 text-sm dark:bg-gray-800" aria-label="Portions prévues">
              {prep.plans.map((p) => (
                <li key={p.id}>{dayText(p.date, today)} · {MEAL_LABELS[p.meal_type] ?? p.meal_type} · {portionsText(p.planned_portions)}</li>
              ))}
            </ul>
          )}

          {error && <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200">{error}</p>}

          {!expired && prep.available > 0 && day && (
            <div className="flex flex-col gap-3 rounded-[18px] bg-warm-50 p-4 dark:bg-gray-800">
              <span className="text-[15px] font-semibold">Prévoir dans le planning</span>
              <div role="radiogroup" aria-label="Jour" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 scrollbar-hide">
                {days.map((d) => (
                  <button key={d} type="button" role="radio" aria-checked={d === day} onClick={() => set({ day: d })}
                    className={`h-9 shrink-0 rounded-full px-3 text-sm font-semibold ${d === day ? "bg-primary-500 text-white" : "bg-white dark:bg-gray-900"}`}>
                    {dayText(d, today)}
                  </button>
                ))}
              </div>
              <div role="radiogroup" aria-label="Repas" className="grid grid-cols-4 gap-1.5">
                {MEALS.map((m) => (
                  <button key={m.id} type="button" role="radio" aria-checked={m.id === current.meal} onClick={() => set({ meal: m.id })}
                    className={`h-9 rounded-full text-[13px] font-semibold ${m.id === current.meal ? "bg-primary-500 text-white" : "bg-white dark:bg-gray-900"}`}>
                    {m.label}
                  </button>
                ))}
              </div>
              <div className="flex items-center justify-between">
                <span className="text-sm">Portions</span>
                <div className="flex items-center gap-1">
                  <button type="button" aria-label="Une demi-portion de moins" disabled={portions <= 0.5} onClick={() => set({ portions: Math.max(0.5, portions - 0.5) })} className="flex h-10 w-10 items-center justify-center rounded-full bg-white disabled:opacity-40 dark:bg-gray-900"><Minus size={16} aria-hidden="true" /></button>
                  <span className="font-numeric min-w-10 text-center text-lg font-semibold">{portions.toLocaleString("fr-FR")}</span>
                  <button type="button" aria-label="Une demi-portion de plus" disabled={portions + 0.5 > prep.available} onClick={() => set({ portions: Math.min(prep.available, portions + 0.5) })} className="flex h-10 w-10 items-center justify-center rounded-full bg-white disabled:opacity-40 dark:bg-gray-900"><Plus size={16} aria-hidden="true" /></button>
                </div>
              </div>
              <button type="button" disabled={busy || portions <= 0} onClick={plan} className="h-12 rounded-full bg-primary-500 text-[15px] font-semibold text-white disabled:opacity-60 active:scale-[0.98]">
                Prévoir {portionsText(portions)}
              </button>
            </div>
          )}

          {prep.storage === "frais" && !expired && (
            <button type="button" disabled={busy} onClick={() => keep("freeze")} className="flex min-h-[52px] items-center gap-3 rounded-[18px] bg-warm-50 px-4 text-left text-[15px] font-semibold dark:bg-gray-800">
              <Snowflake size={20} className="text-primary-500 dark:text-primary-300" aria-hidden="true" />
              <span className="flex flex-col">Mettre au congélateur<span className="text-xs font-normal text-muted dark:text-gray-400">Se garde alors 3 mois</span></span>
            </button>
          )}
          {/* Date dépassée au congélateur : plus rien à décongeler, il est à jeter */}
          {prep.storage === "congelateur" && !expired && (
            <button type="button" disabled={busy} onClick={() => keep("thaw")} className="flex min-h-[52px] items-center gap-3 rounded-[18px] bg-warm-50 px-4 text-left text-[15px] font-semibold dark:bg-gray-800">
              <Thermometer size={20} className="text-primary-500 dark:text-primary-300" aria-hidden="true" />
              <span className="flex flex-col">Décongeler<span className="text-xs font-normal text-muted dark:text-gray-400">Au réfrigérateur, à finir d’ici demain</span></span>
            </button>
          )}

          {prep.available > 0 && (
            <button type="button" disabled={busy} onClick={discard} className="flex min-h-[52px] items-center justify-center gap-2 rounded-full text-[15px] font-semibold text-red-700 dark:text-red-400">
              <Trash2 size={18} aria-hidden="true" />
              {current.confirmDiscard ? `Confirmer : jeter ${portionsText(prep.available)}` : `Jeter ${prep.reserved > 0 ? "les portions non prévues" : "le reste"} (${portionsText(prep.available)})`}
            </button>
          )}
          {prep.available <= 0 && prep.reserved > 0 && (
            <p className="text-center text-[13px] text-muted dark:text-gray-400">Toutes les portions sont prévues : retirez un repas du planning pour les jeter.</p>
          )}
          <button type="button" disabled={busy}
            onClick={() => current.confirmCancel
              ? send({ path: `/api/meal-preps?id=${prep.id}`, method: "DELETE" }, `Plat annulé : le garde-manger ne compte plus que les portions mangées.`)
              : set({ confirmCancel: true })}
            className="flex min-h-[44px] items-center justify-center gap-2 text-[13px] font-semibold text-muted dark:text-gray-400">
            <Undo2 size={14} aria-hidden="true" /> {current.confirmCancel ? "Confirmer : annuler ce plat" : "Annuler ce plat (erreur de saisie)"}
          </button>
        </div>
      )}
    </BottomSheet>
  );
}
