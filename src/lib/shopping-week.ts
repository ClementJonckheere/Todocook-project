import { timeoutSignal } from "./abort";
import { apiUrl } from "./api";
import type { ShoppingCheck } from "./shopping-checks";
import type { ShoppingExtra } from "./shopping-extras";
import { shoppingView } from "./shopping-view";
import { applyPending, readPending } from "./offline-checks";
import { shoppingScopeMatches } from "./offline-shopping";

export interface ShoppingItem {
  id: number;
  name: string;
  category: string;
  unit: string;
  total_needed: number;
  in_pantry: number;
  to_buy: number;
  pack_size?: number;
  unit_price?: number;
  /** Une date dépassée de type inconnu au garde-manger : le stock n'est pas compté */
  to_check?: boolean;
}

interface ShoppingWeek {
  user:number;
  home:number;
  week:string;
  items:ShoppingItem[];
  checks:ShoppingCheck[];
  extras:ShoppingExtra[];
}

export async function fetchShoppingWeek(week:string, today:string) {
  const response = await fetch(apiUrl(`/api/shopping-list/week?week=${week}&today=${today}`),
    { cache:"no-store", signal:timeoutSignal(12000) });
  if (!response.ok) throw new Error("Courses indisponibles");
  const data:ShoppingWeek = await response.json();
  if (data?.week!==week || !data.user || !data.home || !Array.isArray(data.items) ||
      !Array.isArray(data.extras) || !Array.isArray(data.checks)) throw new Error("Réponse inattendue");
  return data;
}

export async function remainingShopping(week:string, today:string) {
  const data = await fetchShoppingWeek(week,today);
  const pending = shoppingScopeMatches(data.user,data.home) ? readPending() : {};
  const shown = applyPending(week,data.checks,data.extras,pending);
  return shoppingView(data.items,shown.extras,shown.checks,true);
}
