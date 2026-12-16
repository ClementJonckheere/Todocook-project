/**
 * Choix « Adapter à ma journée », gardé pour le jour en cours (carte « Ce soir » et page Suggestions).
 * Simple confort : en navigation privée ou sans stockage, il revient à « non ».
 */
const KEY = "todocook.adaptDinnerDay";

export function readAdaptDay(today: string): boolean {
  try {
    return window.localStorage.getItem(KEY) === today;
  } catch {
    return false;
  }
}

export function writeAdaptDay(today: string, on: boolean): void {
  try {
    if (on) window.localStorage.setItem(KEY, today);
    else window.localStorage.removeItem(KEY);
  } catch {
    // stockage indisponible : le choix ne sera pas retenu
  }
}
