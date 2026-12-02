import { useEffect, useState } from "react";
import { AppState } from "react-native";
import { format } from "date-fns";

const localToday = () => format(new Date(), "yyyy-MM-dd");

/**
 * Date du jour (AAAA-MM-JJ) dans le fuseau du téléphone, mise à jour à minuit et au retour de
 * l'application au premier plan (une appli en arrière-plan ne reçoit pas ses minuteurs).
 */
export function useToday(): string {
  const [today, setToday] = useState(localToday);
  useEffect(() => {
    const refresh = () => setToday(localToday());
    const now = new Date();
    const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
    const timer = setTimeout(refresh, nextMidnight.getTime() - now.getTime());
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, [today]);
  return today;
}
