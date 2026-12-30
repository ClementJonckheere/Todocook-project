"use client";

import { useEffect, useState } from "react";
import { apiUrl } from "./api";
import { isKitchenTopic, topics, type KitchenTopic } from "./kitchen-events";
import { clearOfflineShopping } from "./offline-shopping";
import { timeoutSignal } from "@/lib/abort";

const eventName = "todocook:kitchen";
const broadcast = (changes: readonly KitchenTopic[]) =>
  window.dispatchEvent(new CustomEvent(eventName, { detail: changes }));

/** Un flux par onglet actif. L'ouverture rattrape aussi les modifications faites hors connexion. */
export function useKitchenSync(user?: number, home?: number) {
  useEffect(() => {
    if (!user || !home) return;
    let stream: EventSource | undefined;
    // Flux suivant ouvert sur « rotate » : il remplace l'actuel dès son « ready », sans rechargement.
    let relay: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let resetTimer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let delay = 2000;
    // Serveur sans LISTEN fonctionnel (« poll ») : relecture régulière plutôt que des reconnexions rapprochées.
    let maxDelay = 30000;
    const available = () => !stopped && !document.hidden && navigator.onLine;
    function disconnect() {
      clearTimeout(retry);
      clearTimeout(watchdog);
      stream?.close();
      stream = undefined;
      relay?.close();
      relay = undefined;
    }
    function reset() {
      disconnect();
      // Un départ demandé depuis cet onglet actualise déjà AuthContext. S'il s'agit
      // d'un retrait distant, ne conserver aucun écran ou cache de l'ancien foyer.
      clearOfflineShopping();
      resetTimer = setTimeout(() => window.location.reload(), 400);
    }
    async function fallback() {
      disconnect();
      if (!available()) return;
      try {
        const res = await fetch(apiUrl("/api/auth/me"), { cache: "no-store", signal: timeoutSignal(8000) });
        const account = res.ok ? await res.json() : undefined;
        if (!available() || stream) return;
        if (res.status === 401 || (res.ok && (account?.id !== user || account?.household_id !== home))) {
          reset();
          return;
        }
        if (account) broadcast(topics);
      } catch { /* nouvel essai après temporisation */ }
      if (!available() || stream) return;
      retry = setTimeout(connect, delay);
      delay = Math.min(maxDelay, delay * 2);
    }
    function arm(timeout: number) {
      clearTimeout(watchdog);
      watchdog = setTimeout(fallback, timeout);
    }
    const mismatch = (data: string) => data === "reset" || data.startsWith("ready ") && data !== `ready ${user} ${home}`;
    /** Relais demandé par le serveur avant sa limite de durée : l'ancien flux reste actif jusqu'au « ready » du nouveau. */
    function rotate() {
      if (relay || !available()) return;
      const source = new EventSource(apiUrl("/api/household/events"), { withCredentials: true });
      relay = source;
      source.onmessage = ({ data }) => {
        if (relay !== source) return;
        if (mismatch(data)) { reset(); return; }
        if (!data.startsWith("ready ")) return;
        const previous = stream;
        stream = source;
        relay = undefined;
        previous?.close();
        arm(45000);
        listen(source);
      };
      source.onerror = () => {
        if (relay !== source) return;
        source.close();
        relay = undefined;
      };
    }
    function listen(source: EventSource) {
      source.onmessage = ({ data }) => {
        if (stream !== source) return;
        arm(45000);
        delay = 2000;
        maxDelay = 30000;
        if (data === "ping") return;
        if (data === "rotate") { rotate(); return; }
        if (data === "poll") {
          delay = maxDelay = 60000;
          void fallback();
          return;
        }
        if (mismatch(data)) {
          reset();
          return;
        }
        broadcast(data.startsWith("ready ") ? topics : data.split(" ").filter(isKitchenTopic));
      };
      source.onerror = () => { if (stream === source) void fallback(); };
    }
    function connect() {
      disconnect();
      if (!available()) return;
      if (typeof EventSource === "undefined") { void fallback(); return; }
      const source = new EventSource(apiUrl("/api/household/events"), { withCredentials: true });
      stream = source;
      arm(12000);
      listen(source);
    }
    connect();
    document.addEventListener("visibilitychange", connect);
    window.addEventListener("online", connect);
    window.addEventListener("offline", disconnect);
    window.addEventListener("pagehide", disconnect);
    window.addEventListener("pageshow", connect);
    return () => {
      stopped = true;
      disconnect();
      clearTimeout(resetTimer);
      document.removeEventListener("visibilitychange", connect);
      window.removeEventListener("online", connect);
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("pagehide", disconnect);
      window.removeEventListener("pageshow", connect);
    };
  }, [user, home]);
}

/** Diffère le rechargement pendant une écriture et regroupe les signaux rapprochés. */
export function useKitchenRevision(areas: string, paused = false) {
  const [received, setReceived] = useState(0);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const watched = new Set(areas.split(" "));
    function changed(event: Event) {
      const changes = (event as CustomEvent<KitchenTopic[]>).detail;
      if (changes.some(topic => watched.has(topic))) setReceived(n => n + 1);
    }
    window.addEventListener(eventName, changed);
    return () => window.removeEventListener(eventName, changed);
  }, [areas]);
  useEffect(() => {
    if (paused || received === revision) return;
    const timer = setTimeout(() => setRevision(received), 120);
    return () => clearTimeout(timer);
  }, [received, revision, paused]);
  return revision;
}
