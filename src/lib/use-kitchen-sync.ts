"use client";

import { useEffect, useState } from "react";
import { apiUrl } from "./api";
import { isKitchenTopic, topics, type KitchenTopic } from "./kitchen-events";
import { clearOfflineShopping } from "./offline-shopping";

const eventName = "todocook:kitchen";
const broadcast = (changes: readonly KitchenTopic[]) =>
  window.dispatchEvent(new CustomEvent(eventName, { detail: changes }));

/** Un flux par onglet actif. L'ouverture rattrape aussi les modifications faites hors connexion. */
export function useKitchenSync(user?: number, home?: number) {
  useEffect(() => {
    if (!user || !home) return;
    let stream: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    let resetTimer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    let delay = 2000;
    const available = () => !stopped && !document.hidden && navigator.onLine;
    function disconnect() {
      clearTimeout(retry);
      clearTimeout(watchdog);
      stream?.close();
      stream = undefined;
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
        const res = await fetch(apiUrl("/api/auth/me"), { cache: "no-store", signal: AbortSignal.timeout(8000) });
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
      delay = Math.min(30000, delay * 2);
    }
    function arm(timeout: number) {
      clearTimeout(watchdog);
      watchdog = setTimeout(fallback, timeout);
    }
    function connect() {
      disconnect();
      if (!available()) return;
      if (typeof EventSource === "undefined") { void fallback(); return; }
      const source = new EventSource(apiUrl("/api/household/events"), { withCredentials: true });
      stream = source;
      arm(12000);
      source.onmessage = ({ data }) => {
        if (stream !== source) return;
        arm(45000);
        delay = 2000;
        if (data === "ping") return;
        if (data === "reset" || data.startsWith("ready ") && data !== `ready ${user} ${home}`) {
          reset();
          return;
        }
        broadcast(data.startsWith("ready ") ? topics : data.split(" ").filter(isKitchenTopic));
      };
      source.onerror = () => { if (stream === source) void fallback(); };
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
