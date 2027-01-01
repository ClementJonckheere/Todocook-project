"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowLeft, Scale, Trash2, TrendingDown, TrendingUp, Minus } from "lucide-react";
import { apiUrl } from "@/lib/api";
import { useToday } from "@/lib/use-today";
import {
  addDaysTo, formatKcal, formatKg, maintenanceMessage, periodStart, progressMessage, shortDate, trendHeadline, weekLabel,
  type ProgressResponse,
} from "@/lib/progress";
import { IntakeChart, WeightChart } from "@/components/progress/ProgressCharts";

const PERIODS = [4, 8, 12] as const;
/** Écart à partir duquel on propose de mettre à jour le poids du profil (il sert au calcul des objectifs) */
const PROFILE_GAP = 0.5;
/** Pesées listées avant « Voir les N pesées » */
const WEIGH_INS_SHOWN = 6;

const parseWeight = (text: string) => {
  const value = Number(text.replace(",", ".").trim());
  return Number.isFinite(value) && value >= 20 && value <= 300 ? value : null;
};

export default function ProgressionPage() {
  const today = useToday();
  const [weeks, setWeeks] = useState<(typeof PERIODS)[number]>(8);
  const [data, setData] = useState<ProgressResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const reload = () => setRevision((n) => n + 1);
  const [weightText, setWeightText] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [allWeighIns, setAllWeighIns] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(apiUrl(`/api/progress?today=${today}&weeks=${weeks}`))
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
      .then((body: ProgressResponse) => {
        if (!active) return;
        setData(body);
        setFailed(false);
        // Champ prérempli avec la dernière pesée (on la corrige plus vite qu'on ne la retape)
        setWeightText((text) => text || (body.latest_weight ? String(body.latest_weight.weight).replace(".", ",") : ""));
      })
      .catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [today, weeks, revision]);

  const current = data?.today === today ? data : null;
  const todayWeight = current?.latest_weight?.date === today ? current.latest_weight.weight : null;

  const saveWeight = async (event: FormEvent) => {
    event.preventDefault();
    const weight = parseWeight(weightText);
    if (weight === null) { setError("Indiquez un poids entre 20 et 300 kg."); return; }
    setSaving(true);
    setError("");
    try {
      const res = await fetch(apiUrl("/api/weights"), {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ date: today, weight }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) { setError(body?.error ?? "Pesée non enregistrée. Réessayez."); return; }
      setNotice(`Pesée enregistrée : ${formatKg(body.weight)}.`);
      reload();
    } catch {
      setError("Pas de connexion : pesée non enregistrée. Réessayez.");
    } finally {
      setSaving(false);
    }
  };

  const removeWeight = async (date: string) => {
    setError("");
    try {
      const res = await fetch(apiUrl(`/api/weights?date=${date}`), { method: "DELETE" });
      if (!res.ok) { setError("Pesée non supprimée. Réessayez."); return; }
      setNotice(`Pesée du ${shortDate(date)} supprimée.`);
      reload();
    } catch {
      setError("Pas de connexion : pesée non supprimée. Réessayez.");
    }
  };

  const updateProfile = async (patch: { weight?: number; daily_calorie_goal?: number }, done: string) => {
    setError("");
    try {
      const res = await fetch(apiUrl("/api/users"), {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) { setError(body?.error ?? "Profil non mis à jour. Réessayez."); return; }
      setNotice(done);
      reload();
    } catch {
      setError("Pas de connexion : profil non mis à jour. Réessayez.");
    }
  };

  const analysis = current?.analysis;
  const trend = analysis?.trend;
  const TrendIcon = !trend ? Scale : trend.kg_per_week <= -0.1 ? TrendingDown : trend.kg_per_week >= 0.1 ? TrendingUp : Minus;
  const latest = current?.latest_weight ?? null;
  const profileGap = latest && current?.profile_weight != null && Math.abs(latest.weight - current.profile_weight) >= PROFILE_GAP;
  // Bornes des données affichées (pas de la période choisie, tant que la nouvelle n'est pas chargée)
  const start = current?.weeks[0]?.start ?? periodStart(today, weeks);
  const end = current?.weeks.at(-1)?.end ?? addDaysTo(start, weeks * 7 - 1);

  return (
    <div className="min-h-screen bg-warm-50 px-5 pb-32 pt-12 text-ink dark:bg-gray-950 dark:text-white">
      <header className="flex items-center gap-3">
        <Link href="/profile" aria-label="Retour aux paramètres" className="flex h-10 w-10 items-center justify-center rounded-full bg-white dark:bg-gray-900">
          <ArrowLeft size={20} aria-hidden="true" />
        </Link>
        <div className="min-w-0">
          <h1 className="font-display text-[26px] font-bold leading-tight tracking-tight">Progression</h1>
          <p className="text-[13px] text-muted dark:text-gray-400">Poids et apports notés, semaine par semaine</p>
        </div>
      </header>

      <div role="radiogroup" aria-label="Période" className="mt-5 grid grid-cols-3 gap-1 rounded-full bg-warm-100 p-1 dark:bg-gray-900">
        {PERIODS.map((count) => (
          <button
            key={count}
            role="radio"
            aria-checked={weeks === count}
            onClick={() => setWeeks(count)}
            className={`h-9 rounded-full text-sm font-semibold transition ${weeks === count ? "bg-white text-ink shadow-sm dark:bg-gray-800 dark:text-white" : "text-muted dark:text-gray-400"}`}
          >
            {count} semaines
          </button>
        ))}
      </div>

      {(notice || error) && (
        <p role={error ? "alert" : "status"} className={`mt-4 rounded-2xl px-4 py-3 text-sm ${error ? "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-200" : "bg-primary-100 text-primary-800 dark:bg-primary-900/40 dark:text-primary-100"}`}>
          {error || notice}
        </p>
      )}

      <form onSubmit={saveWeight} className="mt-4 rounded-[22px] bg-white p-4 dark:bg-gray-900" aria-label="Pesée du jour">
        <label htmlFor="weight" className="text-[15px] font-semibold">Pesée du jour</label>
        <p className="mt-0.5 text-[13px] text-muted dark:text-gray-400">
          {todayWeight !== null ? `Enregistrée : ${formatKg(todayWeight)}. Une nouvelle saisie la remplace.` : "Idéalement le matin, à jeun, sur la même balance."}
        </p>
        <div className="mt-3 flex gap-2">
          <div className="relative flex-1">
            <input
              id="weight"
              inputMode="decimal"
              value={weightText}
              onChange={(e) => setWeightText(e.target.value)}
              placeholder="72,5"
              className="h-12 w-full rounded-2xl border border-warm-300 bg-warm-50 px-4 pr-10 font-numeric text-base dark:border-gray-700 dark:bg-gray-950"
            />
            <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-sm text-muted dark:text-gray-400">kg</span>
          </div>
          <button type="submit" disabled={saving} className="h-12 rounded-2xl bg-primary-500 px-5 text-sm font-semibold text-white disabled:opacity-60">
            {saving ? "…" : "Enregistrer"}
          </button>
        </div>
      </form>

      {failed && !current ? (
        <div className="mt-4 rounded-[22px] bg-white p-4 dark:bg-gray-900">
          <p className="text-sm">Progression indisponible pour le moment.</p>
          <button onClick={reload} className="mt-3 h-10 rounded-full bg-primary-100 px-4 text-sm font-semibold text-primary-700 dark:bg-primary-900/40 dark:text-primary-100">Réessayer</button>
        </div>
      ) : !current || !analysis ? (
        <p className="mt-6 text-center text-sm text-muted dark:text-gray-400">Chargement…</p>
      ) : (
        <>
          <section aria-labelledby="trend-title" className="mt-4 rounded-[22px] bg-white p-4 dark:bg-gray-900">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-100 text-primary-700 dark:bg-primary-900/40 dark:text-primary-100">
                <TrendIcon size={20} aria-hidden="true" />
              </span>
              <div>
                <h2 id="trend-title" className="text-[17px] font-semibold">{trend ? trendHeadline(trend) : "Tendance du poids"}</h2>
                <p className="text-[12px] text-muted dark:text-gray-400">
                  {trend ? `Sur 4 semaines · ${trend.count} pesées` : "Sur les 4 dernières semaines"}
                </p>
              </div>
            </div>
            <p className="mt-3 text-sm">{progressMessage(current.goal, analysis)}</p>
            {maintenanceMessage(analysis) && <p className="mt-2 text-sm text-muted dark:text-gray-400">{maintenanceMessage(analysis)}</p>}
            {analysis.suggested_calories !== null && (
              <div className="mt-3 rounded-2xl bg-accent-50 p-3 dark:bg-accent-900/30">
                <p className="text-sm">
                  Objectif conseillé : <strong>{formatKcal(analysis.suggested_calories)}</strong> par jour
                  {current.goals.calories ? ` (actuellement ${formatKcal(current.goals.calories)})` : ""}.
                </p>
                <button
                  onClick={() => updateProfile({ daily_calorie_goal: analysis.suggested_calories! }, `Objectif passé à ${formatKcal(analysis.suggested_calories!)} par jour.`)}
                  className="mt-2 h-10 rounded-full bg-primary-500 px-4 text-sm font-semibold text-white"
                >
                  Appliquer cet objectif
                </button>
              </div>
            )}
            {profileGap && latest && (
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-warm-200 pt-3 dark:border-gray-800">
                <p className="text-sm text-muted dark:text-gray-400">
                  Votre profil indique {formatKg(current.profile_weight!)}, votre dernière pesée {formatKg(latest.weight)}.
                </p>
                <button
                  onClick={() => updateProfile({ weight: latest.weight }, `Poids du profil mis à jour : ${formatKg(latest.weight)}.`)}
                  className="h-9 rounded-full bg-primary-100 px-4 text-sm font-semibold text-primary-700 dark:bg-primary-900/40 dark:text-primary-100"
                >
                  Mettre à jour le profil
                </button>
              </div>
            )}
            <p className="mt-3 text-[12px] text-muted dark:text-gray-400">
              Estimation : le poids varie d’un jour à l’autre (eau, sel, repas). Elle s’affine avec des pesées régulières et un journal complet.
            </p>
          </section>

          <section aria-labelledby="weight-title" className="mt-4 rounded-[22px] bg-white p-4 dark:bg-gray-900">
            <h2 id="weight-title" className="text-[15px] font-semibold">Poids (kg)</h2>
            {current.weigh_ins.length ? (
              <div className="mt-2"><WeightChart weighIns={current.weigh_ins} start={start} end={end} /></div>
            ) : (
              <p className="mt-2 text-sm text-muted dark:text-gray-400">Aucune pesée sur la période.</p>
            )}
          </section>

          <section aria-labelledby="intake-title" className="mt-4 rounded-[22px] bg-white p-4 dark:bg-gray-900">
            <h2 id="intake-title" className="text-[15px] font-semibold">Apports moyens par jour noté (kcal)</h2>
            <div className="mt-2"><IntakeChart weeks={current.weeks} goal={current.goals.calories} /></div>
            {current.goals.calories && (
              <p className="mt-1 flex items-center gap-2 text-[12px] text-ink dark:text-gray-200">
                <span aria-hidden="true" className="w-5 border-t-[1.5px] border-dashed border-ink dark:border-gray-300" />
                Objectif : {formatKcal(current.goals.calories)} par jour
              </p>
            )}
            <p className="mt-1 text-[12px] text-muted dark:text-gray-400">
              Un jour noté à moins de la moitié de l’objectif est jugé incomplet et n’entre pas dans la moyenne.
            </p>
          </section>

          <section aria-labelledby="weeks-title" className="mt-4 rounded-[22px] bg-white p-4 dark:bg-gray-900">
            <h2 id="weeks-title" className="text-[15px] font-semibold">Semaine par semaine</h2>
            <table className="mt-2 w-full text-sm">
              <thead>
                <tr className="text-left text-[12px] text-muted dark:text-gray-400">
                  <th scope="col" className="py-1.5 font-medium">Semaine</th>
                  <th scope="col" className="py-1.5 text-right font-medium">Apports</th>
                  <th scope="col" className="py-1.5 text-right font-medium">Prot.</th>
                  <th scope="col" className="py-1.5 text-right font-medium">Poids</th>
                </tr>
              </thead>
              <tbody>
                {[...current.weeks].reverse().map((week) => (
                  <tr key={week.start} className="border-t border-warm-200 dark:border-gray-800">
                    <th scope="row" className="py-2 text-left font-normal">
                      {weekLabel(week).replace("Semaine du ", "")}
                      <span className="block text-[11px] text-muted dark:text-gray-400">{week.logged_days}/{week.days} j notés</span>
                    </th>
                    <td className="py-2 text-right font-numeric">{week.calories === null ? "—" : week.calories.toLocaleString("fr-FR")}</td>
                    <td className="py-2 text-right font-numeric">{week.protein === null ? "—" : `${week.protein} g`}</td>
                    <td className="py-2 text-right font-numeric">{week.weight === null ? "—" : week.weight.toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {current.weigh_ins.length > 0 && (
            <section aria-labelledby="weighins-title" className="mt-4 rounded-[22px] bg-white p-4 dark:bg-gray-900">
              <h2 id="weighins-title" className="text-[15px] font-semibold">Pesées</h2>
              <ul className="mt-1">
                {[...current.weigh_ins].reverse().slice(0, allWeighIns ? undefined : WEIGH_INS_SHOWN).map((w) => (
                  <li key={w.date} className="flex items-center justify-between border-t border-warm-200 py-2 first:border-t-0 dark:border-gray-800">
                    <span className="text-sm">{shortDate(w.date)}</span>
                    <span className="ml-auto mr-2 font-numeric text-sm">{formatKg(w.weight)}</span>
                    <button
                      onClick={() => removeWeight(w.date)}
                      aria-label={`Supprimer la pesée du ${shortDate(w.date)}`}
                      className="flex h-9 w-9 items-center justify-center rounded-full text-muted hover:bg-warm-100 dark:text-gray-400 dark:hover:bg-gray-800"
                    >
                      <Trash2 size={16} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
              {!allWeighIns && current.weigh_ins.length > WEIGH_INS_SHOWN && (
                <button onClick={() => setAllWeighIns(true)} className="mt-1 h-9 text-sm font-semibold text-primary-500 dark:text-primary-300">
                  Voir les {current.weigh_ins.length} pesées
                </button>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
