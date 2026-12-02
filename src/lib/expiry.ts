import { addDays, addMonths, differenceInCalendarDays, format, parseISO } from "date-fns";

/** Un aliment est « à consommer bientôt » quand il expire dans ce nombre de jours ou moins. */
export const EXPIRY_SOON_DAYS = 3;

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
