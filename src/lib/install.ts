export type Platform = "ios" | "android";

export function mobilePlatform(agent: string, touches: number): Platform | null {
  if (/iPhone|iPad|iPod/i.test(agent) || (/Macintosh/i.test(agent) && touches > 1)) return "ios";
  return /Android/i.test(agent) ? "android" : null;
}

// Ne jamais recopier un fragment d’invitation ni les paramètres de l’URL reçue.
export function installUrl(url: string) {
  return new URL("/installer", url).href;
}

// Chrome peut proposer l’installation sur la page de connexion avant la navigation Next.
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}
let pending: InstallPrompt | null = null;
const listeners = new Set<() => void>();
export const getPrompt = () => pending;
export function subscribePrompt(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function clearPrompt() {
  pending = null;
  listeners.forEach(fn => fn());
}
export function capturePrompt(event: Event) {
  if (mobilePlatform(navigator.userAgent, navigator.maxTouchPoints) !== "android") return;
  event.preventDefault();
  pending = event as InstallPrompt;
  listeners.forEach(fn => fn());
}
