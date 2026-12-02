"use client";

import { useEffect, useState } from "react";
import { format } from "date-fns";

const localToday = () => format(new Date(), "yyyy-MM-dd");

/**
 * Date du jour (AAAA-MM-JJ) dans le fuseau de l'appareil, mise à jour à minuit et quand l'onglet
 * redevient visible (un ordinateur en veille ne déclenche pas les minuteurs à l'heure).
 */
export function useToday(): string {
  const [today, setToday] = useState(localToday);
  useEffect(() => {
    const refresh = () => setToday(localToday());
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    const timer = setTimeout(refresh, nextMidnight.getTime() - now.getTime());
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [today]);
  return today;
}
