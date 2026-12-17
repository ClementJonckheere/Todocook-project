"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { apiUrl } from "@/lib/api";
import { mealAtHour, portionsText, prepState, prepSummary, type MealPrep } from "@/lib/meal-prep";
import { UseByBadge } from "@/components/planning/PrepSheet";

/**
 * Accueil : plats cuisinés en avance dont il reste des portions, avec « J'en mange une » (repas noté
 * tout de suite comme mangé, sans rien retirer du garde-manger). Se charge seul : une panne ici ne
 * bloque pas le reste de l'accueil.
 */
export function PrepQuickList({ today, revision, onEaten }: { today: string; revision: number; onEaten: (message: string) => void }) {
  const [preps, setPreps] = useState<MealPrep[] | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [error, setError] = useState<{ id: number; text: string } | null>(null);
  // Identifiant de chaque « J'en mange une » en cours : renvoyé tel quel après une coupure (pas de doublon)
  const [requests, setRequests] = useState<Record<number, string>>({});

  useEffect(() => {
    let active = true;
    fetch(apiUrl(`/api/meal-preps?today=${today}`))
      .then((res) => (res.ok ? res.json() : null))
      .then((list) => { if (active) setPreps(Array.isArray(list) ? list : null); })
      .catch(() => { if (active) setPreps(null); });
    return () => { active = false; };
  }, [revision, today]);

  if (!preps?.length) return null;

  const eat = async (prep: MealPrep) => {
    const portions = Math.min(1, prep.available);
    const requestId = requests[prep.id] ?? crypto.randomUUID();
    setRequests((current) => ({ ...current, [prep.id]: requestId }));
    setBusy(prep.id);
    setError(null);
    try {
      const res = await fetch(apiUrl("/api/meal-plans"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prep_id: prep.id, date: today, meal_type: mealAtHour(new Date().getHours()), planned_portions: portions, eaten: true, request_id: requestId, today }),
      });
      const body = await res.json().catch(() => null);
      if (res.status >= 500) { setError({ id: prep.id, text: "Non enregistré, réessayez." }); return; }
      setRequests(({ [prep.id]: _done, ...rest }) => rest);
      if (!res.ok) { setError({ id: prep.id, text: body?.error ?? "Non enregistré." }); return; }
      onEaten(`${portionsText(portions)} de « ${prep.recipe_name} » ${portions > 1 ? "notées" : "notée"} : ${Math.round(prep.calories * portions)} kcal.`);
    } catch {
      setError({ id: prep.id, text: "Pas de connexion, réessayez." });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section aria-labelledby="deja-cuisine" className="flex flex-col gap-3">
      <div className="flex items-baseline justify-between">
        <h2 id="deja-cuisine" className="font-display text-xl font-semibold">Déjà cuisiné</h2>
        <Link href="/calendrier" className="text-[13px] font-semibold text-primary-500 dark:text-primary-300">Planning</Link>
      </div>
      <ul className="divide-y divide-warm-100 overflow-hidden rounded-[20px] bg-white dark:divide-gray-800 dark:bg-gray-900">
        {preps.map((prep) => {
          const canEat = prep.available > 0 && prepState(prep, today) !== "expired" && prep.storage === "frais" && prep.cooked_on <= today;
          return (
            <li key={prep.id} className="flex items-center gap-3 px-4 py-3">
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="line-clamp-2 text-[15px] font-semibold leading-snug">{prep.recipe_name}</span>
                <span className="text-xs text-muted dark:text-gray-400">{prepSummary(prep)} · {prep.calories} kcal la portion</span>
                <UseByBadge prep={prep} today={today} />
                {error?.id === prep.id && <span role="alert" className="text-xs font-medium text-accent-700">{error.text}</span>}
              </span>
              {canEat ? (
                <button type="button" disabled={busy === prep.id} onClick={() => eat(prep)}
                  className="h-10 shrink-0 rounded-full bg-primary-500 px-3.5 text-[13px] font-semibold text-white disabled:opacity-60 active:scale-[0.97]">
                  {busy === prep.id ? "…" : prep.available >= 1 ? "J’en mange une" : `J’en mange ${prep.available.toLocaleString("fr-FR")}`}
                </button>
              ) : (
                <Link href="/calendrier" className="h-10 shrink-0 rounded-full bg-primary-100 px-3.5 text-[13px] font-semibold leading-10 text-primary-700 dark:bg-primary-900/40 dark:text-primary-100">
                  Gérer
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
