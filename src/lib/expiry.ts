import { addDays, addMonths, differenceInCalendarDays, format, parseISO } from "date-fns";

/** Un aliment est « à consommer bientôt » quand il expire dans ce nombre de jours ou moins. */
export const EXPIRY_SOON_DAYS = 3;

/** Conservation par défaut au congélateur, et après décongélation. */
export const FREEZER_MONTHS = 6;
export const THAWED_DAYS = 2;

export type ExpiryStatus = "expired" | "soon" | "ok" | "none";

export interface ExpiryInfo {
  status: ExpiryStatus;
  /** Jours restants (négatif si périmé), null sans date. */
  days: number | null;
  label: string;
}

/** Situation d'un aliment par rapport à sa date de péremption, `today` étant la date locale (AAAA-MM-JJ). */
export function expiryInfo(expiresAt: string | null | undefined, today: string): ExpiryInfo {
  if (!expiresAt) return { status: "none", days: null, label: "" };
  const days = differenceInCalendarDays(parseISO(expiresAt), parseISO(today));
  if (days < 0) return { status: "expired", days, label: days === -1 ? "Périmé depuis hier" : `Périmé depuis ${-days} jours` };
  if (days === 0) return { status: "soon", days, label: "Expire aujourd'hui" };
  if (days === 1) return { status: "soon", days, label: "Expire demain" };
  if (days <= EXPIRY_SOON_DAYS) return { status: "soon", days, label: `Expire dans ${days} jours` };
  return { status: "ok", days, label: `À consommer avant le ${format(parseISO(expiresAt), "dd/MM/yyyy")}` };
}

/** Tri : les dates les plus proches d'abord, les aliments sans date à la fin. */
export function compareExpiry(a: string | null | undefined, b: string | null | undefined): number {
  if (a && b) return a.localeCompare(b);
  return a ? -1 : b ? 1 : 0;
}

/** Raccourcis proposés pour saisir une date à partir d'aujourd'hui. */
export function expiryShortcuts(today: string): { label: string; date: string }[] {
  const base = parseISO(today);
  const iso = (date: Date) => format(date, "yyyy-MM-dd");
  return [
    { label: "+3 j", date: iso(addDays(base, 3)) },
    { label: "+1 sem.", date: iso(addDays(base, 7)) },
    { label: "+1 mois", date: iso(addMonths(base, 1)) },
  ];
}

export type DateType = "dlc" | "ddm" | null;

export interface Freshness {
  /** Libellé court (badge) ; vide sans date */
  label: string;
  /** danger : ne plus consommer ; warning : à vérifier ou à finir vite ; ok : rien d'urgent */
  tone: "danger" | "warning" | "ok";
  /** Explication affichée dans la fiche de l'aliment */
  message: string;
  /** Congeler est sans risque (pas après une DLC dépassée, ni une date dépassée de type inconnu) */
  canFreeze: boolean;
  expired: boolean;
}

/**
 * Situation d'un aliment selon sa date ET le type de cette date : une DLC dépassée interdit de le
 * consommer, une DDM dépassée non ; tant que le type est inconnu, on invite à vérifier.
 */
export function freshness(expiresAt: string | null | undefined, today: string, dateType: DateType = null): Freshness {
  const info = expiryInfo(expiresAt, today);
  if (info.status === "none") return { label: "", tone: "ok", message: "", canFreeze: true, expired: false };
  if (info.status !== "expired") {
    return {
      label: info.label,
      tone: info.status === "soon" ? "warning" : "ok",
      message: info.status === "soon" ? "À consommer en priorité." : "",
      canFreeze: true,
      expired: false,
    };
  }
  const since = -(info.days ?? 0);
  const ago = since === 1 ? "depuis hier" : `depuis ${since} jours`;
  if (dateType === "dlc") {
    return { label: "Date limite dépassée", tone: "danger", message: `Date limite dépassée ${ago} : ne plus consommer ce produit.`, canFreeze: false, expired: true };
  }
  if (dateType === "ddm") {
    return { label: "Date de préférence dépassée", tone: "ok", message: `Date de préférence dépassée ${ago} : encore consommable si l’aspect et l’odeur sont bons.`, canFreeze: true, expired: true };
  }
  return { label: "Date dépassée · à vérifier", tone: "warning", message: `Date dépassée ${ago}. Indiquez son type pour savoir quoi faire.`, canFreeze: false, expired: true };
}

/**
 * Le stock peut-il servir pour une recette ou être déduit des courses ?
 * - usable : pas de date, date non dépassée, ou DDM dépassée (encore consommable) ;
 * - expired : DLC dépassée, à ne plus consommer : compté comme absent ;
 * - unverified : date dépassée de type inconnu : compté comme absent tant que l'utilisateur n'a pas vérifié.
 */
export type StockUsability = "usable" | "expired" | "unverified";

export function stockUsability(expiresAt: string | null | undefined, today: string, dateType: DateType = null): StockUsability {
  if (!expiresAt || expiresAt.slice(0, 10) >= today || dateType === "ddm") return "usable";
  return dateType === "dlc" ? "expired" : "unverified";
}
