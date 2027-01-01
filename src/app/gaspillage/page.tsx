"use client";

import { useKitchenRevision } from "@/lib/use-kitchen-sync";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ChefHat, Lightbulb, Leaf, Minus, TrendingDown, TrendingUp, Undo2 } from "lucide-react";
import { euros } from "@/lib/receipt-budget";
import { apiUrl } from "@/lib/api";
import { useToday } from "@/lib/use-today";
import { quantityText, unitLabel } from "@/lib/units";
import { shortDate } from "@/lib/progress";
import {
  addDaysTo, foodAmountText, formatShare, formatWasteKcal, formatWeight, reasonLabel, wasteHeadline, wastePeriodStart,
  wasteTrendText, type WasteEntry, type WasteResponse,
} from "@/lib/waste";

const PERIODS = [4, 12] as const;
/** Produits listés avant « Voir tout » */
const FOODS_SHOWN = 5;

const unitText = (quantity: number, unit: string) => `${quantity.toLocaleString("fr-FR")} ${unitLabel(unit, quantity)}`;
const entryAmount = (entry: WasteEntry) =>
  entry.unit === "portion" ? `${entry.quantity.toLocaleString("fr-FR")} portion${entry.quantity > 1 ? "s" : ""}` : quantityText(entry.quantity, entry.unit);

export default function WastePage() {
  const today = useToday();
  const [weeks, setWeeks] = useState<(typeof PERIODS)[number]>(4);
  const [data, setData] = useState<WasteResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [allFoods, setAllFoods] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  // Gestes en cours d'annulation ou déjà annulés : un second appui n'envoie rien (sinon « introuvable »)
  const undoing = useRef(new Set<number>());
  const [undone, setUndone] = useState<number[]>([]);

  const live = useKitchenRevision("stock meals");
  useEffect(() => {
    let active = true;
    fetch(apiUrl(`/api/waste?today=${today}&weeks=${weeks}`))
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: WasteResponse) => { if (active) { setData(body); setFailed(false); } })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [today, weeks, revision, live]);

  const current = data?.today === today && data.weeks_count === weeks ? data : null;
  const shownData = current ?? (data?.today === today ? data : null);

  const undo = async (entry: WasteEntry) => {
    if (undoing.current.has(entry.id)) return;
    undoing.current.add(entry.id);
    setUndone((ids) => [...ids, entry.id]);
    const release = () => { undoing.current.delete(entry.id); setUndone((ids) => ids.filter((id) => id !== entry.id)); };
    setError("");
    try {
      const res = await fetch(apiUrl(`/api/waste?id=${entry.id}`), { method: "DELETE" });
      const body = await res.json().catch(() => null);
      if (!res.ok) { release(); setError(body?.error ?? "Non annulé. Réessayez."); return; }
      setNotice(body?.restored
        ? `${entry.name} : ${entryAmount(entry)} ${entry.source === "plat" ? "de nouveau disponibles" : "remis au garde-manger"}.`
        : `${entry.name} retiré de l’analyse (il n’a pas pu être remis au garde-manger).`);
      setRevision((n) => n + 1);
    } catch {
      release();
      setError("Pas de connexion : non annulé. Réessayez.");
    }
  };

  const start = shownData?.weeks[0]?.start ?? wastePeriodStart(today, weeks);
  const end = shownData?.weeks.at(-1)?.end ?? addDaysTo(start, weeks * 7 - 1);
  const maxWeek = Math.max(1, ...(shownData?.weeks.map((w) => w.grams) ?? [0]));
  const trend = shownData ? wasteTrendText(shownData) : null;
  const TrendIcon = trend?.startsWith("En hausse") || trend?.startsWith("Plus jeté") ? TrendingUp : trend?.startsWith("En baisse") ? TrendingDown : Minus;
  const foods = shownData?.foods ?? [];
  const maxReason = Math.max(1, ...(shownData?.reasons.map((r) => r.count) ?? [0]));

  return (
    <div className="min-h-screen bg-warm-50 px-5 pb-32 pt-12 text-ink dark:bg-gray-950 dark:text-white">
      <header className="flex items-center gap-3">
        <Link href="/garde-manger" aria-label="Retour au garde-manger" className="flex h-10 w-10 items-center justify-center rounded-full bg-white dark:bg-gray-900">
          <ArrowLeft size={20} aria-hidden="true" />
        </Link>
        <div className="min-w-0">
          <h1 className="font-display text-[26px] font-bold leading-tight tracking-tight">Gaspillage</h1>
          <p className="text-sm text-muted dark:text-gray-400">Du {shortDate(start)} au {shortDate(end < today ? end : today)}</p>
        </div>
      </header>

      <div role="radiogroup" aria-label="Période" className="mt-5 grid grid-cols-2 gap-1 rounded-full bg-white p-1 dark:bg-gray-900">
        {PERIODS.map((value) => (
          <button key={value} type="button" role="radio" aria-checked={weeks === value} onClick={() => setWeeks(value)}
            className={`h-10 rounded-full text-sm font-semibold ${weeks === value ? "bg-ink text-white dark:bg-white dark:text-ink" : "text-muted dark:text-gray-400"}`}>
            {value} semaines
          </button>
        ))}
      </div>

      {notice && <p role="status" className="mt-4 rounded-2xl bg-primary-100 px-3.5 py-2.5 text-sm font-medium text-primary-700 dark:bg-primary-900/40 dark:text-primary-100">{notice}</p>}
      {error && <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-3.5 py-2.5 text-sm text-red-800 dark:bg-red-950/50 dark:text-red-200">{error}</p>}

      {!shownData ? (
        failed ? (
          <div className="mt-6 flex flex-col items-start gap-3 rounded-card bg-white p-5 dark:bg-gray-900">
            <p className="text-sm">Analyse indisponible pour le moment.</p>
            <button type="button" onClick={() => setRevision((n) => n + 1)} className="h-10 rounded-full bg-primary-500 px-4 text-sm font-semibold text-white">Réessayer</button>
          </div>
        ) : (
          <div className="mt-6 flex flex-col gap-3" aria-busy="true">
            {[0, 1].map((i) => <div key={i} className="h-32 animate-pulse rounded-card bg-white dark:bg-gray-900" />)}
          </div>
        )
      ) : (
        <div className={`mt-6 flex flex-col gap-6 ${current ? "" : "opacity-60"}`}>
          <section aria-label="Bilan" className="flex flex-col gap-3 rounded-card bg-ink p-5 text-white dark:bg-[#0B100D] dark:ring-1 dark:ring-white/10">
            <p className="font-display text-[22px] font-semibold leading-tight">{wasteHeadline(shownData, shownData.weeks_count)}</p>
            {shownData.totals.count > 0 && (
              <p className="text-sm text-white/80">
                {formatWasteKcal(shownData.totals.calories)} perdues
                {shownData.share !== null && shownData.eaten_calories > 0 ? ` · ${formatShare(shownData.share)} des calories de la période` : ""}
                {shownData.totals.unweighed > 0 ? ` · ${shownData.totals.unweighed} sans poids connu` : ""}
              </p>
            )}
            {shownData.household_cost && <div className="rounded-xl bg-white/10 p-3 text-sm">
              <p className="font-semibold">Gaspillage du foyer · {shownData.household_cost.priced
                ? euros(shownData.household_cost.cents)+" estimés" : "Estimation indisponible"}</p>
              <p className="text-xs text-white/80">Depuis l’activation du suivi, sur la période choisie.
                {" "}{shownData.household_cost.priced} geste(s) chiffré(s) au dernier prix connu des tickets
                {shownData.household_cost.missing > 0 && " · "+shownData.household_cost.missing+" sans prix complet"}.</p>
            </div>}
            {!!shownData.repeated_losses?.length && <details className="rounded-xl bg-white/10 px-3 text-sm">
              <summary className="cursor-pointer py-3 font-semibold">Produits jetés plusieurs jours · foyer ({shownData.repeated_losses.length})</summary>
              <ul className="pb-2">
                {shownData.repeated_losses.map(loss=><li key={loss.id} className="border-t border-white/20 py-2">
                  <strong>{loss.name}</strong> · {loss.days} jours · {loss.cents===null ? "Prix inconnu" :
                    euros(loss.cents)+(loss.missing ? " (estimation partielle)" : " estimés")}
                </li>)}
              </ul>
            </details>}
            {trend && (
              <p className="flex items-center gap-2 text-sm text-white/90"><TrendIcon size={16} aria-hidden="true" />{trend}</p>
            )}
            <div aria-label="Poids jeté par semaine" className="mt-2 flex h-24 items-end gap-1.5">
              {shownData.weeks.map((week) => (
                <div key={week.start} className="flex h-full flex-1 flex-col justify-end" title={`Semaine du ${shortDate(week.start)} : ${formatWeight(week.grams)}`}>
                  <div className={`w-full rounded-t-md ${week.grams > 0 ? "bg-accent-300" : "bg-white/15"}`} style={{ height: `${Math.max(4, (week.grams / maxWeek) * 100)}%` }} />
                </div>
              ))}
            </div>
            <div className="flex justify-between text-[11px] text-white/60">
              <span>{shortDate(shownData.weeks[0].start)}</span>
              <span>Cette semaine</span>
            </div>
          </section>

          {shownData.at_risk.length > 0 && (
            <section aria-labelledby="a-sauver" className="flex flex-col gap-3">
              <h2 id="a-sauver" className="font-display text-xl font-semibold">À sauver cette semaine</h2>
              <ul className="flex flex-col overflow-hidden rounded-card bg-white dark:bg-gray-900">
                {shownData.at_risk.map((risk, index) => (
                  <li key={risk.id} className={`flex items-center gap-3 px-4 py-3 ${index > 0 ? "border-t border-warm-100 dark:border-gray-800" : ""}`}>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-[15px] font-semibold">{risk.name}</span>
                      <span className="text-xs text-muted dark:text-gray-400">
                        {quantityText(risk.quantity, risk.unit)} · {risk.expired ? `date passée le ${shortDate(risk.expires_at)}` : risk.expires_at === today ? "à consommer aujourd’hui" : `jusqu’au ${shortDate(risk.expires_at)}`}
                      </span>
                    </span>
                    <Link href={`/suggestions-recettes?aliment=${risk.ingredient_id}`} className="flex h-9 items-center gap-1.5 rounded-full bg-primary-100 px-3 text-xs font-semibold text-primary-700 dark:bg-primary-900/40 dark:text-primary-100">
                      <ChefHat size={14} aria-hidden="true" />Une recette
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {shownData.tips.length > 0 && (
            <section aria-labelledby="conseils" className="flex flex-col gap-3">
              <h2 id="conseils" className="font-display text-xl font-semibold">Conseils</h2>
              <ul className="flex flex-col gap-2">
                {shownData.tips.map((tip) => (
                  <li key={tip} className="flex gap-3 rounded-[18px] bg-white p-4 text-sm leading-relaxed dark:bg-gray-900">
                    <Lightbulb size={18} className="mt-0.5 shrink-0 text-accent-500" aria-hidden="true" />{tip}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {shownData.totals.count === 0 ? (
            <section className="flex gap-3 rounded-card bg-white p-5 text-sm leading-relaxed dark:bg-gray-900">
              <Leaf size={20} className="mt-0.5 shrink-0 text-primary-500" aria-hidden="true" />
              <p>Quand un aliment part à la poubelle, ouvrez-le dans le <Link href="/garde-manger" className="font-semibold text-primary-500 underline">garde-manger</Link> et touchez « Jeter » : il sera compté ici, avec des conseils pour en jeter moins.</p>
            </section>
          ) : (
            <>
              <section aria-labelledby="plus-jetes" className="flex flex-col gap-3">
                <h2 id="plus-jetes" className="font-display text-xl font-semibold">Les plus jetés</h2>
                <ul className="flex flex-col overflow-hidden rounded-card bg-white dark:bg-gray-900">
                  {(allFoods ? foods : foods.slice(0, FOODS_SHOWN)).map((food, index) => (
                    <li key={food.key} className={`flex items-center gap-3 px-4 py-3 ${index > 0 ? "border-t border-warm-100 dark:border-gray-800" : ""}`}>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-[15px] font-semibold">{food.name}</span>
                        <span className="text-xs text-muted dark:text-gray-400">{food.count} fois · {reasonLabel(food.reason).toLowerCase()}{food.calories > 0 ? ` · ${formatWasteKcal(food.calories)}` : ""}</span>
                      </span>
                      <span className="font-numeric text-sm font-semibold">{foodAmountText(food, unitText)}</span>
                    </li>
                  ))}
                </ul>
                {foods.length > FOODS_SHOWN && !allFoods && (
                  <button type="button" onClick={() => setAllFoods(true)} className="self-start text-sm font-semibold text-primary-500">Voir les {foods.length} produits</button>
                )}
              </section>

              <section aria-labelledby="motifs" className="flex flex-col gap-3">
                <h2 id="motifs" className="font-display text-xl font-semibold">Pourquoi</h2>
                <ul className="flex flex-col gap-2.5 rounded-card bg-white p-4 dark:bg-gray-900">
                  {shownData.reasons.map((r) => (
                    <li key={r.reason} className="flex flex-col gap-1">
                      <span className="flex justify-between text-sm"><span className="font-semibold">{reasonLabel(r.reason)}</span><span className="font-numeric text-muted dark:text-gray-400">{r.count} fois{r.grams > 0 ? ` · ${formatWeight(r.grams)}` : ""}</span></span>
                      <span className="h-2 overflow-hidden rounded-full bg-warm-100 dark:bg-gray-800"><span className="block h-full rounded-full bg-accent-400" style={{ width: `${(r.count / maxReason) * 100}%` }} /></span>
                    </li>
                  ))}
                </ul>
              </section>

              <section aria-labelledby="derniers" className="flex flex-col gap-3">
                <h2 id="derniers" className="font-display text-xl font-semibold">Derniers gestes</h2>
                <ul className="flex flex-col overflow-hidden rounded-card bg-white dark:bg-gray-900">
                  {shownData.recent.map((entry, index) => (
                    <li key={entry.id} className={`flex items-center gap-3 px-4 py-3 ${index > 0 ? "border-t border-warm-100 dark:border-gray-800" : ""}`}>
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-[15px] font-semibold">{entry.name}</span>
                        <span className="text-xs text-muted dark:text-gray-400">{shortDate(entry.date)} · {entryAmount(entry)} · {reasonLabel(entry.reason).toLowerCase()}</span>
                      </span>
                      <button type="button" disabled={undone.includes(entry.id)} onClick={() => undo(entry)} aria-label={`Annuler : ${entry.name} du ${shortDate(entry.date)}`} className="flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-muted ring-[1.5px] ring-inset ring-warm-300 disabled:opacity-50 dark:text-gray-300 dark:ring-gray-700">
                        <Undo2 size={14} aria-hidden="true" />Annuler
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            </>
          )}
        </div>
      )}
    </div>
  );
}
