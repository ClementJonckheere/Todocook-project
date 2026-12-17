/**
 * Progression sur plusieurs semaines : pesées et apports notés, regroupés par semaine (lundi → dimanche),
 * tendance du poids et maintien estimé d'après ce qui a été réellement mangé.
 * Pur et sans dépendance : copié tel quel dans l'application mobile (mobile/src/lib/progress.ts).
 */

export type ProgressGoal = "maintien" | "prise_masse" | "perte_poids";

export interface DayIntake {
  date: string;
  calories: number;
  protein: number;
}

export interface WeighIn {
  date: string;
  weight: number;
}

export interface ProgressWeek {
  /** Lundi de la semaine */
  start: string;
  /** Dimanche de la semaine */
  end: string;
  /** Jours de la semaine déjà commencés (7, ou moins pour la semaine en cours) */
  days: number;
  /** Jours notés assez complètement pour compter dans la moyenne */
  logged_days: number;
  /** Moyennes par jour noté (null : aucun jour noté) */
  calories: number | null;
  protein: number | null;
  /** Moyenne des pesées de la semaine (null : aucune pesée) */
  weight: number | null;
  weigh_ins: number;
}

export interface WeightTrend {
  /** Variation en kg par semaine (droite des moindres carrés sur les pesées) */
  kg_per_week: number;
  from: string;
  to: string;
  count: number;
}

export type ProgressStatus = "en_bonne_voie" | "trop_lent" | "trop_rapide" | "stable" | "derive";

export interface ProgressAnalysis {
  /** Période analysée : les ANALYSIS_DAYS derniers jours */
  from: string;
  to: string;
  trend: WeightTrend | null;
  /** Apports moyens sur les jours notés de la période */
  intake: { calories: number; protein: number; logged_days: number } | null;
  status: ProgressStatus | null;
  /** Calories qui stabiliseraient le poids, d'après les apports notés et la tendance (null : données insuffisantes) */
  maintenance: number | null;
  /** Objectif calorique proposé (null : rien à changer ou données insuffisantes) */
  suggested_calories: number | null;
}

/** Réponse de GET /api/progress */
export interface ProgressResponse {
  today: string;
  goal: ProgressGoal;
  goals: { calories: number | null; protein: number | null };
  profile_weight: number | null;
  latest_weight: WeighIn | null;
  weeks: ProgressWeek[];
  weigh_ins: WeighIn[];
  analysis: ProgressAnalysis;
}

/** Période de l'analyse : les 4 dernières semaines (assez pour lisser les variations d'eau d'un jour à l'autre). */
export const ANALYSIS_DAYS = 28;
/** Tendance fiable : au moins 3 pesées, étalées sur au moins 10 jours. */
export const MIN_WEIGH_INS = 3;
export const MIN_TREND_SPAN = 10;
/** Maintien estimé seulement si au moins la moitié des jours de la période sont notés. */
export const MIN_LOGGED_DAYS = 14;
/** Un jour noté à moins de la moitié de l'objectif est jugé incomplet (repas oubliés) et n'entre pas dans les moyennes. */
export const COMPLETE_DAY_SHARE = 0.5;
/** Énergie d'un kilo de poids corporel (ordre de grandeur courant) */
export const KCAL_PER_KG = 7700;
/** Écart minimal entre l'objectif actuel et l'objectif proposé pour suggérer un changement */
export const MIN_GOAL_CHANGE = 100;
/** Plancher d'un objectif proposé en perte de poids */
export const MIN_SUGGESTED_CALORIES = 1200;

const DAY_MS = 86_400_000;
const toTime = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
const fromTime = (time: number) => new Date(time).toISOString().slice(0, 10);
export const addDaysTo = (date: string, days: number) => fromTime(toTime(date) + days * DAY_MS);
export const daysBetween = (from: string, to: string) => Math.round((toTime(to) - toTime(from)) / DAY_MS);
/** Lundi de la semaine de `date` */
export const mondayOf = (date: string) => addDaysTo(date, -((new Date(toTime(date)).getUTCDay() + 6) % 7));

const round = (value: number, step: number) => Number((Math.round(value / step) * step).toFixed(6));
const average = (values: number[]) => (values.length ? values.reduce((sum, v) => sum + v, 0) / values.length : null);

/** Jour noté assez complètement pour compter dans les moyennes */
export const completeDay = (day: DayIntake, goalCalories: number | null) =>
  day.calories > 0 && (!goalCalories || day.calories >= goalCalories * COMPLETE_DAY_SHARE);

/** Première date affichée pour `weeks` semaines se terminant par la semaine de `today` */
export const periodStart = (today: string, weeks: number) => addDaysTo(mondayOf(today), -7 * (weeks - 1));

/** Semaines de la période (la plus ancienne d'abord), la dernière étant la semaine en cours. */
export function progressWeeks(today: string, weeks: number, days: DayIntake[], weighIns: WeighIn[], goalCalories: number | null): ProgressWeek[] {
  const first = periodStart(today, weeks);
  return Array.from({ length: weeks }, (_, index) => {
    const start = addDaysTo(first, index * 7);
    const end = addDaysTo(start, 6);
    const inWeek = (date: string) => date >= start && date <= end && date <= today;
    const logged = days.filter((day) => inWeek(day.date) && completeDay(day, goalCalories));
    const weights = weighIns.filter((w) => inWeek(w.date)).map((w) => w.weight);
    const calories = average(logged.map((d) => d.calories));
    const protein = average(logged.map((d) => d.protein));
    const weight = average(weights);
    return {
      start,
      end,
      days: Math.min(7, daysBetween(start, today) + 1),
      logged_days: logged.length,
      calories: calories === null ? null : round(calories, 10),
      protein: protein === null ? null : Math.round(protein),
      weight: weight === null ? null : round(weight, 0.1),
      weigh_ins: weights.length,
    };
  });
}

/** Tendance du poids : pente de la droite des moindres carrés, en kg par semaine (null : pas assez de pesées). */
export function weightTrend(weighIns: WeighIn[]): WeightTrend | null {
  const sorted = [...weighIns].sort((a, b) => a.date.localeCompare(b.date));
  if (sorted.length < MIN_WEIGH_INS) return null;
  const from = sorted[0].date;
  const to = sorted[sorted.length - 1].date;
  if (daysBetween(from, to) < MIN_TREND_SPAN) return null;
  const xs = sorted.map((w) => daysBetween(from, w.date));
  const ys = sorted.map((w) => w.weight);
  const mx = average(xs)!;
  const my = average(ys)!;
  const sxx = xs.reduce((sum, x) => sum + (x - mx) ** 2, 0);
  const sxy = xs.reduce((sum, x, i) => sum + (x - mx) * (ys[i] - my), 0);
  return { kg_per_week: round((sxy / sxx) * 7, 0.01), from, to, count: sorted.length };
}

/** Situation de la tendance au regard de l'objectif. */
export function progressStatus(goal: ProgressGoal, kgPerWeek: number): ProgressStatus {
  if (goal === "perte_poids") return kgPerWeek < -1 ? "trop_rapide" : kgPerWeek <= -0.2 ? "en_bonne_voie" : "trop_lent";
  if (goal === "prise_masse") return kgPerWeek > 0.5 ? "trop_rapide" : kgPerWeek >= 0.1 ? "en_bonne_voie" : "trop_lent";
  return Math.abs(kgPerWeek) <= 0.25 ? "stable" : "derive";
}

/** Objectif calorique à partir du maintien observé : même écart modeste que le calcul du profil. */
export function caloriesForGoal(goal: ProgressGoal, maintenance: number) {
  if (goal === "prise_masse") return round(maintenance + Math.min(300, maintenance * 0.1), 10);
  if (goal === "perte_poids") return Math.max(MIN_SUGGESTED_CALORIES, round(maintenance - Math.min(250, maintenance * 0.1), 10));
  return round(maintenance, 10);
}

/**
 * Analyse des 4 dernières semaines : tendance du poids, apports moyens, maintien estimé et objectif proposé.
 * `canLose` : faux quand le profil ne permet pas de proposer un déficit (IMC bas) — on ne propose alors
 * jamais de baisser l'objectif.
 */
export function analyzeProgress(input: {
  today: string;
  goal: ProgressGoal;
  goalCalories: number | null;
  days: DayIntake[];
  weighIns: WeighIn[];
  canLose: boolean;
}): ProgressAnalysis {
  const from = addDaysTo(input.today, -(ANALYSIS_DAYS - 1));
  const to = input.today;
  const inPeriod = (date: string) => date >= from && date <= to;
  const trend = weightTrend(input.weighIns.filter((w) => inPeriod(w.date)));
  const logged = input.days.filter((d) => inPeriod(d.date) && completeDay(d, input.goalCalories));
  const intake = logged.length
    ? { calories: round(average(logged.map((d) => d.calories))!, 10), protein: Math.round(average(logged.map((d) => d.protein))!), logged_days: logged.length }
    : null;
  const status = trend ? progressStatus(input.goal, trend.kg_per_week) : null;
  // Apports notés − énergie stockée (ou puisée) chaque jour : 0,5 kg perdu par semaine ≈ 550 kcal par jour de déficit
  const maintenance = trend && intake && intake.logged_days >= MIN_LOGGED_DAYS
    ? round(intake.calories - (trend.kg_per_week * KCAL_PER_KG) / 7, 10)
    : null;
  let suggested: number | null = null;
  if (maintenance !== null && status !== "en_bonne_voie" && status !== "stable") {
    const target = caloriesForGoal(input.goal, maintenance);
    const lower = input.goalCalories !== null && target < input.goalCalories;
    if ((input.goalCalories === null || Math.abs(target - input.goalCalories) >= MIN_GOAL_CHANGE) && !(lower && !input.canLose)) {
      suggested = target;
    }
  }
  return { from, to, trend, intake, status, maintenance, suggested_calories: suggested };
}

/* ---------- Textes (partagés web et mobile) ---------- */

const nf = (value: number, digits = 0) =>
  value.toLocaleString("fr-FR", { minimumFractionDigits: digits, maximumFractionDigits: digits });
export const formatKg = (value: number) => `${nf(value, 1)} kg`;
export const formatKcal = (value: number) => `${nf(value)} kcal`;
/** « −0,4 kg », « +0,2 kg », « 0,0 kg » */
export const signedKg = (value: number) => `${value > 0 ? "+" : value < 0 ? "−" : ""}${nf(Math.abs(value), 1)} kg`;

const MONTHS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
/** « 7 déc. » */
export const shortDate = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
/** « Semaine du 7 déc. » */
export const weekLabel = (week: Pick<ProgressWeek, "start">) => `Semaine du ${shortDate(week.start)}`;

/** Titre de la tendance : « −0,4 kg par semaine » */
export const trendHeadline = (trend: WeightTrend) => `${signedKg(trend.kg_per_week)} par semaine`;

/** Phrase principale de l'analyse, selon l'objectif et la tendance. */
export function progressMessage(goal: ProgressGoal, analysis: ProgressAnalysis): string {
  const { trend, status } = analysis;
  if (!trend || !status) {
    return `Pesez-vous au moins ${MIN_WEIGH_INS} fois sur ${MIN_TREND_SPAN} jours ou plus pour voir la tendance de votre poids.`;
  }
  switch (status) {
    case "en_bonne_voie":
      return goal === "perte_poids"
        ? "Vous perdez du poids à un rythme régulier : continuez ainsi."
        : "Vous prenez du poids à un rythme régulier : continuez ainsi.";
    case "trop_lent":
      if (goal === "perte_poids") {
        return trend.kg_per_week > 0.2
          ? "Votre poids augmente sur 4 semaines : vos apports dépassent votre maintien."
          : "Votre poids baisse peu sur 4 semaines : vos apports sont proches de votre maintien.";
      }
      return trend.kg_per_week < -0.2
        ? "Votre poids baisse sur 4 semaines : vos apports sont sous votre maintien."
        : "Votre poids augmente peu sur 4 semaines : vos apports sont proches de votre maintien.";
    case "trop_rapide":
      return goal === "perte_poids"
        ? "Vous perdez du poids plus vite que 1 kg par semaine : mangez un peu plus pour préserver vos muscles."
        : "Vous prenez du poids plus vite que 0,5 kg par semaine : une part sera surtout de la graisse.";
    case "stable":
      return "Votre poids est stable sur 4 semaines.";
    case "derive":
      return trend.kg_per_week > 0
        ? "Votre poids augmente alors que votre objectif est l’équilibre."
        : "Votre poids baisse alors que votre objectif est l’équilibre.";
  }
}

/** Détail sur la fiabilité et le maintien estimé (null : rien à ajouter). */
export function maintenanceMessage(analysis: ProgressAnalysis): string | null {
  if (!analysis.trend) return null;
  if (analysis.maintenance !== null) {
    return `D’après vos apports notés (${formatKcal(analysis.intake!.calories)} par jour en moyenne), votre maintien se situe vers ${formatKcal(analysis.maintenance)}.`;
  }
  const logged = analysis.intake?.logged_days ?? 0;
  return `Notez vos repas au moins ${MIN_LOGGED_DAYS} jours sur 4 semaines pour estimer votre maintien (${logged} jour${logged > 1 ? "s" : ""} pour l’instant).`;
}

/* ---------- Géométrie des graphiques ---------- */

/** Bornes et graduations « rondes » d'un axe contenant `values` (au moins `minSpan` d'écart). */
export function axisTicks(values: number[], minSpan: number, count = 4): { min: number; max: number; ticks: number[] } {
  const finite = values.filter((v) => Number.isFinite(v));
  if (!finite.length) return { min: 0, max: minSpan, ticks: [0, minSpan] };
  let lo = Math.min(...finite);
  let hi = Math.max(...finite);
  if (hi - lo < minSpan) {
    const mid = (hi + lo) / 2;
    lo = mid - minSpan / 2;
    hi = mid + minSpan / 2;
  }
  const raw = (hi - lo) / count;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * magnitude).find((s) => s >= raw)!;
  const min = Math.floor(lo / step) * step;
  const max = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let t = min; t <= max + step / 2; t += step) ticks.push(Number(t.toFixed(6)));
  return { min, max, ticks };
}
