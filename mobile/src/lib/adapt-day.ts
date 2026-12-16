/**
 * Choix « Adapter à ma journée », gardé pour le jour en cours (carte « Ce soir » et écran Suggestions),
 * en mémoire tant que l'app est ouverte.
 */
let adaptedDay: string | null = null;

export function readAdaptDay(today: string): boolean {
  return adaptedDay === today;
}

export function writeAdaptDay(today: string, on: boolean): void {
  adaptedDay = on ? today : null;
}
