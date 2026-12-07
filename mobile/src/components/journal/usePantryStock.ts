import { useCallback, useEffect, useState } from "react";
import { apiRequest, apiUrl } from "../../lib/api";
import { freshStockLine, type StockCheck } from "../../lib/pantry-stock";

/**
 * Stock au frais d'un aliment, relu à la demande (Réessayer).
 * Une panne n'est plus confondue avec « pas en stock » : elle donne { status: "error" }.
 */
export function usePantryStock(ingredientId: number | null, enabled = true) {
  const [check, setCheck] = useState<StockCheck>(enabled && ingredientId !== null ? { status: "loading" } : { status: "ready", line: null });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled || ingredientId === null) return;
    let active = true;
    apiRequest(apiUrl("/api/pantry"))
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((items: unknown) => { if (active) setCheck({ status: "ready", line: freshStockLine(items, ingredientId) }); })
      .catch(() => { if (active) setCheck({ status: "error" }); });
    return () => { active = false; };
  }, [ingredientId, enabled, attempt]);

  const retry = useCallback(() => {
    setCheck({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);

  return { check, retry };
}
