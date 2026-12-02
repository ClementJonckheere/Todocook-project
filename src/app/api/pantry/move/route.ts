import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { addDays, addMonths, format, parseISO } from "date-fns";
import { getPool } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody } from "@/lib/api-validation";
import { pantryMoveSchema } from "@/lib/schemas";
import { convertQuantity } from "@/lib/pantry-sync";
import { todayInAppTimezone } from "@/lib/timezone";
import { FREEZER_MONTHS, THAWED_DAYS } from "@/lib/expiry";

export const dynamic = "force-dynamic";

const round = (value: number) => Math.round(value * 1000) / 1000;

interface Line {
  id: number;
  ingredient_id: number;
  quantity: number;
  unit: string | null;
  expires_at: string | null;
  date_type: "dlc" | "ddm" | null;
  storage: "frais" | "congelateur";
  name: string;
  ingredient_unit: string | null;
  barcode: string | null;
}

/**
 * Congèle une partie d'un aliment du frais (nouvelle ligne « congelateur » avec sa propre date, +6 mois
 * par défaut) ou décongèle une partie du congelé (retour au frais, à consommer sous 2 jours).
 * Par sécurité, on ne congèle pas un produit dont la date limite (DLC) est dépassée, ni un produit
 * périmé dont le type de date est inconnu.
 */
export async function POST(request: Request) {
  const authUser = await getAuthUser(request);
  if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, pantryMoveSchema);
  if (parsed.response) return parsed.response;
  const { id, quantity, to, expires_at, today: clientToday } = parsed.data;
  const today = clientToday ?? todayInAppTimezone();

  let client: PoolClient | undefined;
  try {
    client = await (await getPool()).connect();
    await client.query("BEGIN");
    const fail = async (status: number, error: string) => {
      await client!.query("ROLLBACK");
      return NextResponse.json({ error }, { status });
    };

    const { rows } = await client.query<Line>(
      `SELECT pi.id, pi.ingredient_id, pi.quantity, pi.unit, to_char(pi.expires_at, 'YYYY-MM-DD') AS expires_at,
              pi.date_type, pi.storage, i.name, i.unit AS ingredient_unit, i.barcode
       FROM pantry_items pi JOIN ingredients i ON i.id = pi.ingredient_id
       WHERE pi.id = $1 AND pi.user_id = $2
       FOR UPDATE OF pi`,
      [id, authUser.id]
    );
    const source = rows[0];
    if (!source) return fail(404, "Article non trouvé");
    if (source.storage === to) {
      return fail(400, to === "congelateur" ? "Cet aliment est déjà au congélateur." : "Cet aliment est déjà au frais.");
    }
    if (quantity > Number(source.quantity) + 1e-9) {
      return fail(400, `Il n’y a que ${Number(source.quantity).toLocaleString("fr-FR")} ${source.unit ?? "g"} en stock.`);
    }
    const expired = source.expires_at !== null && source.expires_at < today;
    if (to === "congelateur" && expired && source.date_type === "dlc") {
      return fail(422, "La date limite de consommation est dépassée : ce produit ne doit plus être consommé, ni congelé.");
    }
    if (to === "congelateur" && expired && source.date_type === null) {
      return fail(422, "La date est dépassée : précisez d’abord s’il s’agit d’une date limite (DLC) ou de préférence (DDM).");
    }

    const unit = source.unit ?? "g";
    const targetDate = expires_at ?? format(
      to === "congelateur" ? addMonths(parseISO(today), FREEZER_MONTHS) : addDays(parseISO(today), THAWED_DAYS),
      "yyyy-MM-dd"
    );
    // Congelé : « de préférence avant » ; décongelé : à consommer rapidement (date limite)
    const targetType = to === "congelateur" ? "ddm" : "dlc";

    await client.query("UPDATE pantry_items SET quantity = round((quantity - $1)::numeric, 3)::float8 WHERE id = $2", [quantity, source.id]);

    const { rows: targets } = await client.query<{ id: number; quantity: number; unit: string | null }>(
      "SELECT id, quantity, unit FROM pantry_items WHERE user_id = $1 AND ingredient_id = $2 AND storage = $3 FOR UPDATE",
      [authUser.id, source.ingredient_id, to]
    );
    const target = targets[0];
    let moved;
    if (target && Number(target.quantity) > 0) {
      // Ligne déjà présente à destination : même unité qu'elle, date la plus proche
      const measure = { name: source.name, unit: source.ingredient_unit ?? "g", barcode: source.barcode };
      const converted = convertQuantity(measure, quantity, unit, target.unit ?? "g");
      if (converted === null) {
        return fail(409, `${source.name} est déjà ${to === "congelateur" ? "au congélateur" : "au frais"} dans une autre unité (« ${target.unit} »).`);
      }
      // La date la plus proche est conservée, avec le type qui l'accompagne
      const { rows: updated } = await client.query(
        `UPDATE pantry_items SET quantity = round((quantity + $1)::numeric, 3)::float8,
           date_type = CASE WHEN expires_at IS NULL OR $2::date < expires_at THEN $3 ELSE date_type END,
           expires_at = LEAST(expires_at, $2::date)
         WHERE id = $4 RETURNING id, quantity, unit, expires_at, date_type, storage`,
        [round(converted), targetDate, targetType, target.id]
      );
      moved = updated[0];
    } else {
      const { rows: inserted } = await client.query(
        `INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit, expires_at, date_type, storage)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (user_id, ingredient_id, storage) DO UPDATE SET quantity = EXCLUDED.quantity, unit = EXCLUDED.unit,
           expires_at = EXCLUDED.expires_at, date_type = EXCLUDED.date_type
         RETURNING id, quantity, unit, expires_at, date_type, storage`,
        [authUser.id, source.ingredient_id, round(quantity), unit, targetDate, targetType, to]
      );
      moved = inserted[0];
    }
    const { rows: remaining } = await client.query(
      "SELECT id, quantity, unit, expires_at, date_type, storage FROM pantry_items WHERE id = $1",
      [source.id]
    );
    await client.query("COMMIT");
    return NextResponse.json({ from: remaining[0], to: moved });
  } catch (error) {
    await client?.query("ROLLBACK").catch(() => undefined);
    console.error("POST /api/pantry/move error:", error);
    return NextResponse.json({ error: "Erreur lors du déplacement" }, { status: 500 });
  } finally {
    client?.release();
  }
}
