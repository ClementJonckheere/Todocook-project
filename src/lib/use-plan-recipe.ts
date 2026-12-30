import { useRef } from "react";
import { apiUrl } from "./api";
import { requestFor, type PendingRequest } from "./request-id";
import { clearUnsure, readUnsure, saveUnsure } from "./unsure-writes";
import { timeoutSignal } from "@/lib/abort";

type RecipePlan = { recipe_id: number; date: string; meal_type: string; planned_portions: number };

/** Les trois points d'entrée réutilisent le même identifiant après une réponse perdue,
 * y compris après rechargement si le stockage local est disponible. */
export function usePlanRecipe() {
  const pending = useRef<PendingRequest | null>(null);
  return async ({ recipe_id, date, meal_type, planned_portions }: RecipePlan) => {
    const payload = { recipe_id, date, meal_type, planned_portions };
    const key = JSON.stringify(payload);
    const scope = "plan:" + key;
    const saved = readUnsure(scope);
    const request = saved ? { key, id: saved.id } : requestFor(pending.current, payload);
    pending.current = request;
    saveUnsure(scope, request.id, payload);
    const response = await fetch(apiUrl("/api/meal-plans"), {
      method: "POST",
      signal: timeoutSignal(20000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, request_id: request.id }),
    });
    if (response.ok || (response.status >= 400 && response.status < 500)) {
      clearUnsure(scope, request.id);
      if (pending.current?.id === request.id) pending.current = null;
    }
    if (!response.ok) throw new Error("Ajout non confirmé");
  };
}

type FamilyPlan = RecipePlan & { home: number; members: { id: number; portions: number }[]; profiles: { id: number; portions: number }[]; guests: number };

/** Repas du foyer : même protection contre le doublon après une réponse perdue. Renvoie le repas créé. */
export function usePlanFamilyMeal() {
  const pending = useRef<PendingRequest | null>(null);
  return async ({ home, recipe_id, date, meal_type, members, profiles, guests }: Omit<FamilyPlan, "planned_portions">) => {
    const payload = { home, recipe_id, date, meal_type, members, profiles, guests };
    const key = JSON.stringify(payload);
    const scope = "family:" + key;
    const saved = readUnsure(scope);
    const request = saved ? { key, id: saved.id } : requestFor(pending.current, payload);
    pending.current = request;
    saveUnsure(scope, request.id, payload);
    const response = await fetch(apiUrl("/api/family-meals"), {
      method: "POST",
      signal: timeoutSignal(20000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, request_id: request.id }),
    });
    if (response.ok || (response.status >= 400 && response.status < 500)) {
      clearUnsure(scope, request.id);
      if (pending.current?.id === request.id) pending.current = null;
    }
    const body = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(body?.error ?? "Ajout non confirmé"), { refused: response.status < 500 });
    return body;
  };
}
