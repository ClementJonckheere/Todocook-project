/**
 * Fuseau horaire de référence de l'application, pour les rares calculs de « aujourd'hui » faits
 * côté serveur sans date fournie par le client (ancien client mobile, données de démo).
 * Les clients envoient normalement leur propre date locale.
 */
export const DEFAULT_TIMEZONE = "Europe/Paris";

export function appTimezone(): string {
  const zone = process.env.APP_TIMEZONE?.trim();
  if (!zone) return DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat("fr-FR", { timeZone: zone });
    return zone;
  } catch {
    console.warn(`APP_TIMEZONE invalide (« ${zone} ») : ${DEFAULT_TIMEZONE} utilisé.`);
    return DEFAULT_TIMEZONE;
  }
}

/** Date du jour (AAAA-MM-JJ) dans le fuseau de l'application. */
export function todayInAppTimezone(now = new Date()): string {
  // en-CA formate en AAAA-MM-JJ
  return new Intl.DateTimeFormat("en-CA", { timeZone: appTimezone(), year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}
