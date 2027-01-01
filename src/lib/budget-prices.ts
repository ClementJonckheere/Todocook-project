import type { PoolClient } from "pg";
import { getPool } from "./db";

// Prix par unité du catalogue, uniquement à partir de quantités validées par le foyer.
export async function householdPrices(user: number, client?:PoolClient, through?:string) {
  const { rows } = await (client ?? await getPool()).query<{ cap: number | null; prices: Record<string,number> }>(
    `SELECT h.weekly_budget_cents AS cap, COALESCE((
       SELECT jsonb_object_agg(p.key,p.price) FROM (
         SELECT DISTINCT ON (l->>'ingredient',l->>'unit')
           (l->>'ingredient') || ':' || (l->>'unit') AS key,
           SUM((l->>'cents')::float8) / SUM((l->>'amount')::float8) AS price
         FROM grocery_receipts r CROSS JOIN LATERAL jsonb_array_elements(r.lines) l
         WHERE r.household_id=h.id AND l ? 'ingredient' AND ($2::date IS NULL OR r.day <= $2)
         GROUP BY r.id,l->>'ingredient',l->>'unit'
         ORDER BY l->>'ingredient',l->>'unit',r.day DESC,r.purchased_at DESC,r.id DESC
       ) p),'{}'::jsonb) AS prices
     FROM households h WHERE h.id=home_of($1)`,[user,through ?? null]);
  return rows[0] ?? {cap:null,prices:{}};
}
