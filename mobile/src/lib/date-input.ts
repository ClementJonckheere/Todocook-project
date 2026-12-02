import { format, isValid, parse, parseISO } from "date-fns";

/** AAAA-MM-JJ → JJ/MM/AAAA (saisie au clavier sur mobile). */
export const toDisplayDate = (iso: string | null) => (iso ? format(parseISO(iso), "dd/MM/yyyy") : "");

/** JJ/MM/AAAA → AAAA-MM-JJ, ou null si la date est invalide (31/02 refusé). */
export function toIsoDate(text: string): string | null {
  const value = text.trim();
  const date = parse(value, "dd/MM/yyyy", new Date());
  return /^\d{2}\/\d{2}\/\d{4}$/.test(value) && isValid(date) ? format(date, "yyyy-MM-dd") : null;
}
