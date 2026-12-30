import { lockKitchen } from "@/lib/kitchen";
import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { addDays, addMonths, format, parseISO } from "date-fns";
import { getPool, query } from "@/lib/db";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { moveKeyQuerySchema, pantryMoveSchema } from "@/lib/schemas";
import { convertQuantity } from "@/lib/pantry-sync";
import { todayInAppTimezone } from "@/lib/timezone";
import { FREEZER_MONTHS, THAWED_DAYS, stockUsability } from "@/lib/expiry";
import { addToLots, lockLots, takeFromLotById } from "@/lib/pantry-lots";
import { applyPantryUpdate } from "@/lib/pantry-update";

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
 * Congèle une partie d'un aliment du frais (lot au congélateur avec sa propre date, +6 mois
 * par défaut ; pris dans le lot choisi, sinon dans ceux qui expirent le plus tôt) ou décongèle une partie du congelé (retour au frais, à consommer sous 2 jours).
 * Par sécurité, on ne congèle pas un produit dont la date limite (DLC) est dépassée, ni un produit
 * périmé dont le type de date est inconnu. Avec `edit`, les dates et types modifiés dans la fiche sont
 * enregistrés dans la même transaction que le déplacement : tout ou rien. Avec `move_key`, un nouvel
 * essai du même déplacement (réponse perdue) renvoie le premier résultat sans déplacer le stock à nouveau.
 */
export async function POST(request: Request) {
  const authUser = await getAuthUser(request);
  if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, pantryMoveSchema);
  if (parsed.response) return parsed.response;
  const { id, lot_id, quantity, to, expires_at, today: clientToday, edit, move_key: moveKey } = parsed.data;
  // Ce qui définit le déplacement (sans la date du jour) : une clé déjà utilisée doit désigner le même
  const moveRequest = JSON.stringify({ id, lot_id: lot_id ?? null, quantity, to, expires_at: expires_at ?? null, edit: edit ?? null });
  const today = clientToday ?? todayInAppTimezone();

  let client: PoolClient | undefined;
  try {
    client = await (await getPool()).connect();
    await client.query("BEGIN");
    await lockKitchen(client, authUser.id);
    const fail = async (status: number, error: string) => {
      await client!.query("ROLLBACK");
      return NextResponse.json({ error }, { status });
    };

    if (moveKey) {
      // Clé réservée dans cette transaction : un nouvel essai simultané attend son issue. Si le
      // déplacement est refusé ou échoue, la clé est annulée avec lui et le prochain essai repart de zéro.
      const reserved = await client.query(
        `INSERT INTO pantry_moves (user_id, move_key, request) VALUES ($1, $2, $3::jsonb)
         ON CONFLICT (user_id, move_key) DO NOTHING RETURNING move_key`,
        [authUser.id, moveKey, moveRequest]
      );
      if (!reserved.rowCount) {
        await client.query("ROLLBACK");
        // Déplacement déjà enregistré (réponse perdue) : on renvoie son résultat, sans rien déplacer de plus
        const { rows: previous } = await client.query<{ response: unknown; same: boolean }>(
          "SELECT response, request = $3::jsonb AS same FROM pantry_moves WHERE user_id = $1 AND move_key = $2",
          [authUser.id, moveKey, moveRequest]
        );
        if (!previous[0]?.same) {
          return NextResponse.json({ error: "Ce déplacement a déjà été enregistré avec d’autres valeurs." }, { status: 409 });
        }
        return NextResponse.json(previous[0].response);
      }
      // Les clés ne servent qu'aux nouveaux essais rapprochés : on oublie les anciennes
      await client.query("DELETE FROM pantry_moves WHERE user_id = $1 AND created_at < NOW() - INTERVAL '30 days'", [authUser.id]);
    }

    const { rows } = await client.query<Line>(
      `SELECT pi.id, pi.ingredient_id, pi.quantity, pi.unit, to_char(pi.expires_at, 'YYYY-MM-DD') AS expires_at,
              pi.date_type, pi.storage, i.name, i.unit AS ingredient_unit, i.barcode
       FROM pantry_items pi JOIN ingredients i ON i.id = pi.ingredient_id
       WHERE pi.id = $1 AND pi.household_id = home_of($2)
       FOR UPDATE OF pi`,
      [id, authUser.id]
    );
    const source = rows[0];
    if (!source) return fail(404, "Article non trouvé");
    if (source.storage === to) {
      return fail(400, to === "congelateur" ? "Cet aliment est déjà au congélateur." : "Cet aliment est déjà au frais.");
    }
    // Dates et types modifiés dans la fiche : enregistrés dans cette transaction, avant les vérifications
    // qui s'appuient sur eux ; si le déplacement échoue ensuite, ils sont annulés avec lui
    if (edit) {
      const failure = await applyPantryUpdate(client, authUser.id, { id: source.id, ...edit });
      if (failure) return fail(failure.status, failure.error);
    }
    const allLots = await lockLots(client, source.id);
    // Lot choisi dans la fiche, sinon d'abord les lots encore utilisables, le plus proche de l'expiration en premier
    const candidates = lot_id !== undefined
      ? allLots.filter((lot) => lot.id === lot_id)
      : [...allLots.filter((lot) => stockUsability(lot.expires_at, today, lot.date_type) === "usable"),
        ...allLots.filter((lot) => stockUsability(lot.expires_at, today, lot.date_type) !== "usable")];
    if (lot_id !== undefined && candidates.length === 0) return fail(404, "Lot non trouvé");
    const available = candidates.reduce((sum, lot) => sum + lot.quantity, 0);
    if (quantity > available + 1e-9) {
      return fail(400, `Il n’y a que ${round(available).toLocaleString("fr-FR")} ${source.unit ?? "g"} ${lot_id !== undefined ? "dans ce lot" : "en stock"}.`);
    }
    const plan: { lot: (typeof candidates)[number]; amount: number }[] = [];
    let left = quantity;
    for (const lot of candidates) {
      if (left <= 1e-9) break;
      const amount = round(Math.min(lot.quantity, left));
      plan.push({ lot, amount });
      left = round(left - amount);
    }
    if (to === "congelateur") {
      for (const { lot } of plan) {
        const usability = stockUsability(lot.expires_at, today, lot.date_type);
        if (usability === "expired") {
          return fail(422, "La date limite de consommation est dépassée : ce produit ne doit plus être consommé, ni congelé.");
        }
        if (usability === "unverified") {
          return fail(422, "La date est dépassée : précisez d’abord s’il s’agit d’une date limite (DLC) ou de préférence (DDM).");
        }
      }
    }

    const unit = source.unit ?? "g";
    const targetDate = expires_at ?? format(
      to === "congelateur" ? addMonths(parseISO(today), FREEZER_MONTHS) : addDays(parseISO(today), THAWED_DAYS),
      "yyyy-MM-dd"
    );
    // Congelé : « de préférence avant » ; décongelé : à consommer rapidement (date limite)
    const targetType = to === "congelateur" ? "ddm" : "dlc";

    const { rows: targets } = await client.query<{ id: number; quantity: number; unit: string | null }>(
      "SELECT id, quantity, unit FROM pantry_items WHERE household_id = home_of($1) AND ingredient_id = $2 AND storage = $3 FOR UPDATE",
      [authUser.id, source.ingredient_id, to]
    );
    const target = targets[0];
    let targetId: number;
    let movedAmount = quantity;
    if (target && Number(target.quantity) > 0) {
      // Ligne déjà présente à destination : même unité qu'elle, la partie déplacée y forme un lot à sa date
      const measure = { name: source.name, unit: source.ingredient_unit ?? "g", barcode: source.barcode };
      const converted = convertQuantity(measure, quantity, unit, target.unit ?? "g");
      if (converted === null) {
        return fail(409, `${source.name} est déjà ${to === "congelateur" ? "au congélateur" : "au frais"} dans une autre unité (« ${target.unit} »).`);
      }
      targetId = target.id;
      movedAmount = converted;
    } else if (target) {
      targetId = target.id;
      await client.query("DELETE FROM pantry_lots WHERE pantry_item_id = $1", [targetId]);
      await client.query("UPDATE pantry_items SET unit = $1 WHERE id = $2", [unit, targetId]);
    } else {
      const { rows: inserted } = await client.query<{ id: number }>(
        `INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit, expires_at, date_type, storage)
         VALUES ($1, $2, 0, $3, $4, $5, $6) RETURNING id`,
        [authUser.id, source.ingredient_id, unit, targetDate, targetType, to]
      );
      targetId = inserted[0].id;
    }
    for (const { lot, amount } of plan) await takeFromLotById(client, source.id, lot.id, amount);
    await addToLots(client, targetId, movedAmount, targetDate, targetType);

    const select = "SELECT id, quantity, unit, to_char(expires_at, 'YYYY-MM-DD') AS expires_at, date_type, storage FROM pantry_items WHERE id = $1";
    const remaining = (await client.query(select, [source.id])).rows[0];
    const moved = (await client.query(select, [targetId])).rows[0];
    const response = { from: remaining, to: moved };
    if (moveKey) {
      await client.query("UPDATE pantry_moves SET response = $3::jsonb WHERE user_id = $1 AND move_key = $2", [authUser.id, moveKey, JSON.stringify(response)]);
    }
    await client.query("COMMIT");
    return NextResponse.json(response);
  } catch (error) {
    await client?.query("ROLLBACK").catch(() => undefined);
    console.error("POST /api/pantry/move error:", error);
    return NextResponse.json({ error: "Erreur lors du déplacement" }, { status: 500 });
  } finally {
    client?.release();
  }
}

/**
 * État d'un déplacement lancé avec `move_key` dont la fiche n'a pas reçu la réponse (coupure réseau) :
 * « done » avec la réponse s'il a été enregistré, « unknown » s'il n'a jamais abouti (rien n'a été
 * déplacé ; le relancer avec la même clé reste sans risque).
 */
export async function GET(request: Request) {
  const authUser = await getAuthUser(request);
  if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, moveKeyQuerySchema);
  if (parsed.response) return parsed.response;
  try {
    const { rows } = await query<{ response: unknown }>(
      "SELECT response FROM pantry_moves WHERE user_id = $1 AND move_key = $2 AND response IS NOT NULL",
      [authUser.id, parsed.data.move_key]
    );
    return NextResponse.json(rows[0] ? { status: "done", response: rows[0].response } : { status: "unknown" });
  } catch (error) {
    console.error("GET /api/pantry/move error:", error);
    return NextResponse.json({ error: "Erreur lors de la vérification" }, { status: 500 });
  }
}
