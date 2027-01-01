/**
 * Analyse du gaspillage alimentaire (calculs purs, partagés par la PWA, l'API et l'app mobile) :
 * ce qui a été jeté, semaine par semaine, les aliments qui reviennent le plus, les motifs, la part
 * jetée par rapport à ce qui a été mangé, et des conseils concrets tirés de ces chiffres.
 */

export type WasteReason = "perime" | "abime" | "trop" | "reste" | "autre";
export type WasteSource = "garde-manger" | "plat";

export const WASTE_REASONS: { value: WasteReason; label: string }[] = [
  { value: "perime", label: "Date dépassée" },
  { value: "abime", label: "Abîmé" },
  { value: "trop", label: "Trop acheté" },
  { value: "reste", label: "Reste non mangé" },
  { value: "autre", label: "Autre" },
];
export const reasonLabel = (reason: WasteReason) => WASTE_REASONS.find((r) => r.value === reason)?.label ?? "Autre";

/** Motifs proposés pour un aliment du garde-manger (« Reste non mangé » concerne les plats) */
export const PANTRY_REASONS = WASTE_REASONS.filter((r) => r.value !== "reste");

/** Ce qui a été jeté en un geste */
export interface WasteEntry {
  id: number;
  date: string;
  source: WasteSource;
  reason: WasteReason;
  /** Aliment (garde-manger) ou recette (plat) : sert à regrouper un même produit */
  ingredient_id: number | null;
  recipe_id: number | null;
  name: string;
  quantity: number;
  unit: string;
  /** Poids estimé en grammes, null si inconnu (pièce sans poids connu) */
  grams: number | null;
  /** Calories perdues, null si inconnues */
  calories: number | null;
}

export interface WasteWeek {
  start: string;
  end: string;
  count: number;
  grams: number;
  calories: number;
}

export interface WasteFood {
  key: string;
  name: string;
  source: WasteSource;
  count: number;
  grams: number;
  calories: number;
  /** Quantité jetée sans poids connu (ex. 3 pièces), dans l'unité du produit */
  unweighed: { quantity: number; unit: string }[];
  /** Motif le plus fréquent pour ce produit */
  reason: WasteReason;
}

export interface WasteReasonTotal {
  reason: WasteReason;
  count: number;
  grams: number;
  calories: number;
}

export interface WasteTotals {
  count: number;
  grams: number;
  calories: number;
  /** Gestes dont le poids n'est pas connu */
  unweighed: number;
}

export interface WasteAnalysis {
  weeks: WasteWeek[];
  totals: WasteTotals;
  reasons: WasteReasonTotal[];
  foods: WasteFood[];
  /** Calories mangées sur la période (journal et repas) */
  eaten_calories: number;
  /** Part des calories jetées : jetées / (mangées + jetées), null sans données */
  share: number | null;
  /**
   * Évolution : grammes jetés sur les 14 derniers jours (aujourd'hui compris) et sur les 14 jours
   * d'avant — des durées égales, la semaine en cours n'étant pas finie (null si période < 4 semaines)
   */
  trend: { recent: number; previous: number } | null;
}

/** Aliment du garde-manger à sauver bientôt (date proche ou dépassée) */
export interface WasteRisk {
  id: number;
  ingredient_id: number;
  name: string;
  quantity: number;
  unit: string;
  expires_at: string;
  storage: string;
  expired: boolean;
}

export interface WasteResponse extends WasteAnalysis {
  repeated_losses?: {id:number; name:string; days:number; cents:number|null; missing:number}[];
  household_cost?: { cents:number; priced:number; missing:number };
  today: string;
  weeks_count: number;
  tips: string[];
  at_risk: WasteRisk[];
  recent: WasteEntry[];
}

const DAY_MS = 86_400_000;
const toTime = (date: string) => Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)));
const fromTime = (time: number) => new Date(time).toISOString().slice(0, 10);
export const addDaysTo = (date: string, days: number) => fromTime(toTime(date) + days * DAY_MS);
export const mondayOf = (date: string) => addDaysTo(date, -((new Date(toTime(date)).getUTCDay() + 6) % 7));
/** Premier jour de la période : le lundi de la semaine la plus ancienne */
export const wastePeriodStart = (today: string, weeks: number) => addDaysTo(mondayOf(today), -7 * (weeks - 1));
/** Jours comparés par l'évolution : les 14 derniers, puis les 14 d'avant */
const TREND_DAYS = 14;
/** Premier jour à lire pour l'analyse : début de la période, ou plus tôt pour l'évolution */
export const wasteFetchStart = (today: string, weeks: number) => {
  const trendStart = addDaysTo(today, -(2 * TREND_DAYS - 1));
  const first = wastePeriodStart(today, weeks);
  return trendStart < first ? trendStart : first;
};

const round = (value: number, decimals = 0) => {
  const factor = 10 ** decimals;
  return Math.round(Number((value * factor).toFixed(6))) / factor;
};

const foodKey = (entry: WasteEntry) =>
  entry.source === "plat"
    ? `r${entry.recipe_id ?? entry.name.toLowerCase()}`
    : entry.ingredient_id !== null ? `i${entry.ingredient_id}` : `n${entry.name.toLowerCase()}`;

/** Motif le plus fréquent (à égalité : le plus récent) */
function mainReason(entries: WasteEntry[]): WasteReason {
  const counts = new Map<WasteReason, number>();
  for (const entry of entries) counts.set(entry.reason, (counts.get(entry.reason) ?? 0) + 1);
  let best: WasteReason = entries[entries.length - 1]?.reason ?? "autre";
  for (const [reason, count] of counts) if (count > (counts.get(best) ?? 0)) best = reason;
  return best;
}

/**
 * Regroupe ce qui a été jeté de `periodStart` à `today` : par semaine (du lundi au dimanche), par
 * produit (du plus gros poids au plus petit, puis le plus fréquent) et par motif.
 */
export function analyzeWaste(entries: WasteEntry[], today: string, weeks: number, eatenCalories: number): WasteAnalysis {
  const first = wastePeriodStart(today, weeks);
  const inPeriod = entries.filter((e) => e.date >= first && e.date <= today).sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);

  const weekList: WasteWeek[] = Array.from({ length: weeks }, (_, index) => {
    const start = addDaysTo(first, index * 7);
    const end = addDaysTo(start, 6);
    const inWeek = inPeriod.filter((e) => e.date >= start && e.date <= end);
    return {
      start,
      end,
      count: inWeek.length,
      grams: round(inWeek.reduce((sum, e) => sum + (e.grams ?? 0), 0)),
      calories: round(inWeek.reduce((sum, e) => sum + (e.calories ?? 0), 0)),
    };
  });

  const totals: WasteTotals = {
    count: inPeriod.length,
    grams: round(inPeriod.reduce((sum, e) => sum + (e.grams ?? 0), 0)),
    calories: round(inPeriod.reduce((sum, e) => sum + (e.calories ?? 0), 0)),
    unweighed: inPeriod.filter((e) => e.grams === null).length,
  };

  const groups = new Map<string, WasteEntry[]>();
  for (const entry of inPeriod) groups.set(foodKey(entry), [...(groups.get(foodKey(entry)) ?? []), entry]);
  const foods: WasteFood[] = [...groups.entries()].map(([key, list]) => {
    const unweighed = new Map<string, number>();
    for (const e of list) if (e.grams === null) unweighed.set(e.unit, (unweighed.get(e.unit) ?? 0) + e.quantity);
    return {
      key,
      name: list[list.length - 1].name,
      source: list[0].source,
      count: list.length,
      grams: round(list.reduce((sum, e) => sum + (e.grams ?? 0), 0)),
      calories: round(list.reduce((sum, e) => sum + (e.calories ?? 0), 0)),
      unweighed: [...unweighed].map(([unit, quantity]) => ({ quantity: round(quantity, 2), unit })),
      reason: mainReason(list),
    };
  }).sort((a, b) => b.grams - a.grams || b.count - a.count || a.name.localeCompare(b.name, "fr"));

  const reasons: WasteReasonTotal[] = WASTE_REASONS.map(({ value }) => {
    const list = inPeriod.filter((e) => e.reason === value);
    return {
      reason: value,
      count: list.length,
      grams: round(list.reduce((sum, e) => sum + (e.grams ?? 0), 0)),
      calories: round(list.reduce((sum, e) => sum + (e.calories ?? 0), 0)),
    };
  }).filter((r) => r.count > 0).sort((a, b) => b.count - a.count || b.grams - a.grams);

  const eaten = round(Math.max(0, eatenCalories));
  const share = totals.calories > 0 || eaten > 0 ? round(totals.calories / (eaten + totals.calories), 4) : null;
  // Durées égales : la semaine en cours n'est pas finie, la comparer à des semaines complètes
  // ferait croire à une baisse en début de semaine
  const gramsBetween = (from: string, to: string) =>
    round(entries.filter((e) => e.date >= from && e.date <= to).reduce((sum, e) => sum + (e.grams ?? 0), 0));
  const trend = weeks >= 4
    ? {
        recent: gramsBetween(addDaysTo(today, -(TREND_DAYS - 1)), today),
        previous: gramsBetween(addDaysTo(today, -(2 * TREND_DAYS - 1)), addDaysTo(today, -TREND_DAYS)),
      }
    : null;

  return { weeks: weekList, totals, reasons, foods, eaten_calories: eaten, share, trend };
}

/**
 * Conseils concrets tirés de l'analyse (au plus 3, du plus utile au moins utile) et des aliments à
 * sauver. Aucun conseil générique quand rien n'a été jeté.
 */
export function wasteTips(analysis: WasteAnalysis, atRisk: WasteRisk[]): string[] {
  const tips: string[] = [];
  const { totals, foods, reasons } = analysis;

  const soon = atRisk.filter((r) => !r.expired);
  if (soon.length > 0) {
    const names = soon.slice(0, 2).map((r) => r.name.toLowerCase());
    tips.push(`À sauver d’abord : ${names.join(" et ")}${soon.length > 2 ? ` (+${soon.length - 2})` : ""}. À cuisiner dans les prochains jours.`);
  }
  if (totals.count === 0) return tips;

  const repeated = foods.find((f) => f.source === "garde-manger" && f.count >= 2);
  if (repeated) {
    tips.push(repeated.reason === "perime" || repeated.reason === "trop"
      ? `${repeated.name} : jeté ${repeated.count} fois. Achetez un format plus petit, ou congelez-en une partie dès l’achat.`
      : `${repeated.name} : jeté ${repeated.count} fois. Rangez-le à part et vérifiez-le en début de semaine.`);
  }
  const plates = foods.filter((f) => f.source === "plat");
  if (plates.length > 0) {
    tips.push(plates.reduce((sum, f) => sum + f.count, 0) >= 2
      ? "Des restes de plats finissent à la poubelle : cuisinez moins de portions, ou congelez le reste le jour même."
      : "Un reste de plat est parti à la poubelle : pensez au congélateur dès que vous cuisinez plus que prévu.");
  }
  const top = reasons[0];
  if (top && top.count / totals.count > 0.5) {
    if (top.reason === "perime") tips.push("La plupart des pertes sont des dates dépassées : placez devant ce qui expire bientôt et prévoyez-le dans le planning.");
    if (top.reason === "trop") tips.push("Vous jetez surtout ce qui a été acheté en trop : faites vos courses à partir de la liste du planning.");
    if (top.reason === "abime") tips.push("Beaucoup d’aliments s’abîment : rangez fruits, légumes et herbes au bon endroit (bac à légumes, torchon humide).");
  }
  return tips.slice(0, 3);
}

const nf = (value: number, digits = 0) =>
  value.toLocaleString("fr-FR", { minimumFractionDigits: 0, maximumFractionDigits: digits }).replace(/\u202f/g, "\u00a0");

/** 850 g, 1,2 kg */
export const formatWeight = (grams: number) => (grams >= 1000 ? `${nf(grams / 1000, 1)} kg` : `${nf(round(grams))} g`);
export const formatWasteKcal = (calories: number) => `${nf(round(calories))} kcal`;
/** 0,034 → « 3,4 % » */
export const formatShare = (share: number) => `${nf(share * 100, share < 0.1 ? 1 : 0)} %`;

/** Phrase principale de la période */
export function wasteHeadline(analysis: WasteAnalysis, weeks: number): string {
  const { totals } = analysis;
  if (totals.count === 0) return `Rien jeté depuis ${weeks} semaines. Bravo !`;
  const weight = totals.grams > 0 ? formatWeight(totals.grams) : null;
  const times = `${totals.count} fois`;
  return weight ? `${weight} jetés en ${weeks} semaines (${times})` : `Jeté ${times} en ${weeks} semaines`;
}

/** Évolution récente en clair, null si rien à comparer */
export function wasteTrendText(analysis: WasteAnalysis): string | null {
  const trend = analysis.trend;
  if (!trend || (trend.recent === 0 && trend.previous === 0)) return null;
  if (trend.previous === 0) return "Plus jeté que les deux semaines d’avant.";
  const change = (trend.recent - trend.previous) / trend.previous;
  if (change <= -0.2) return `En baisse : ${formatWeight(trend.recent)} ces deux dernières semaines, contre ${formatWeight(trend.previous)} avant.`;
  if (change >= 0.2) return `En hausse : ${formatWeight(trend.recent)} ces deux dernières semaines, contre ${formatWeight(trend.previous)} avant.`;
  return "Stable par rapport aux deux semaines d’avant.";
}

/** Quantité jetée d'un produit en clair : « 1,2 kg », « 3 pièces », « 400 g + 2 pièces » */
export function foodAmountText(food: Pick<WasteFood, "grams" | "unweighed">, unitText: (quantity: number, unit: string) => string): string {
  const parts: string[] = [];
  if (food.grams > 0) parts.push(formatWeight(food.grams));
  for (const u of food.unweighed) parts.push(unitText(u.quantity, u.unit));
  return parts.join(" + ");
}
