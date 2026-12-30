/**
 * Délais d'attente des requêtes compatibles avec les anciens Safari : AbortSignal.any n'existe
 * que depuis iOS 17.4, AbortSignal.timeout depuis iOS 16. Sans eux, l'appel lèverait une
 * TypeError et ferait planter l'écran (profil, ajout au planning).
 */
function timeoutError() {
  return typeof DOMException === "function"
    ? new DOMException("Délai d’attente dépassé", "TimeoutError")
    : Object.assign(new Error("Délai d’attente dépassé"), { name: "TimeoutError" });
}

/** Signal annulé après `ms` millisecondes. */
export function timeoutSignal(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  const controller = new AbortController();
  setTimeout(() => controller.abort(timeoutError()), ms);
  return controller.signal;
}

/** Signal annulé par `signal` (démontage de l'écran) ou après `ms` millisecondes, au premier des deux. */
export function withTimeout(signal: AbortSignal, ms: number): AbortSignal {
  const timeout = timeoutSignal(ms);
  if (typeof AbortSignal.any === "function") return AbortSignal.any([signal, timeout]);
  const controller = new AbortController();
  const forward = (source: AbortSignal) => () => controller.abort(source.reason);
  if (signal.aborted) controller.abort(signal.reason);
  else if (timeout.aborted) controller.abort(timeout.reason);
  else {
    signal.addEventListener("abort", forward(signal), { once: true });
    timeout.addEventListener("abort", forward(timeout), { once: true });
  }
  return controller.signal;
}
