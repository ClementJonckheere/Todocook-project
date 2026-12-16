import { useCallback, useEffect, useState } from "react";
import { apiRequest, apiUrl } from "../../lib/api";
import { freshStockLine, type StockCheck } from "../../lib/pantry-stock";

/**
 * Stock au frais d'un aliment, relu à la demande (Réessayer).
 * Une panne n'est plus confondue avec « pas en stock » : elle donne { status: "error" }.
 */
export function usePantryStock(ingredientId: number | null, enabled = true) {
  const [attempt, setAttempt] = useState(0);
  // Résultat rattaché à l'aliment et à l'essai lus : quand l'aliment change, l'ancien stock n'est plus
  // jamais montré (ni utilisé) pour le nouveau, la lecture repasse à « chargement »
  const key = `${ingredientId}:${attempt}`;
  const [result, setResult] = useState<{ key: string; check: StockCheck } | null>(null);
  const check: StockCheck = !enabled || ingredientId === null
    ? { status: "ready", line: null }
    : result?.key === key ? result.check : { status: "loading" };

  useEffect(() => {
    if (!enabled || ingredientId === null) return;
    let active = true;
    const read = `${ingredientId}:${attempt}`;
    apiRequest(apiUrl("/api/pantry"))
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((items: unknown) => { if (active) setResult({ key: read, check: { status: "ready", line: freshStockLine(items, ingredientId) } }); })
      .catch(() => { if (active) setResult({ key: read, check: { status: "error" } }); });
    return () => { active = false; };
  }, [ingredientId, enabled, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);

  return { check, retry };
}
