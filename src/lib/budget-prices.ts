import { query } from "./db";

// Prix par unité du catalogue, uniquement à partir de quantités validées par le foyer.
export async function householdPrices(user: number) {
  const { rows } = await query<{ cap: number | null; prices: Record<string,number> }>(
    `SELECT h.weekly_budget_cents AS cap, COALESCE((
       SELECT jsonb_object_agg(p.key,p.price) FROM (
         SELECT DISTINCT ON (l->>'ingredient',l->>'unit')
           (l->>'ingredient') || ':' || (l->>'unit') AS key,
           (l->>'cents')::float8 / (l->>'amount')::float8 AS price
         FROM grocery_receipts r CROSS JOIN LATERAL jsonb_array_elements(r.lines) l
         WHERE r.household_id=h.id AND l ? 'ingredient'
         ORDER BY l->>'ingredient',l->>'unit',r.day DESC,r.purchased_at DESC,r.id DESC
       ) p),'{}'::jsonb) AS prices
     FROM households h WHERE h.id=home_of($1)`,[user]);
  return rows[0] ?? {cap:null,prices:{}};
}
