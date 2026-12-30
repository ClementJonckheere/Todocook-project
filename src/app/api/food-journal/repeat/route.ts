import { NextResponse } from "next/server";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { getPool, query } from "@/lib/db";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { syncPantryWithJournalEntry, type PantryChange } from "@/lib/pantry-sync";
import { repeatMealCreateSchema, repeatMealQuerySchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/**
 * Dernier repas de ce type (ex. petit-déjeuner) avant le jour affiché : ses aliments avec la quantité
 * saisie et les valeurs actuelles du catalogue. Ceux qui n'ont plus de valeurs complètes sont écartés.
 * `null` s'il n'y en a aucun.
 */
export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, repeatMealQuerySchema);
  if (parsed.response) return parsed.response;
  const { meal_type, before } = parsed.data;
  const { rows } = await query(
    `WITH last_day AS (
       SELECT MAX(date) AS date FROM food_journal
       WHERE user_id = $1 AND meal_type = $2 AND date < $3 AND ingredient_id IS NOT NULL
     )
     SELECT to_char(fj.date, 'YYYY-MM-DD') AS date, i.id AS ingredient_id, i.name, i.brand, i.package_unit,
            i.calories, i.protein, i.carbs, i.fat,
            fj.grams, CASE WHEN fj.unit = 'ml' AND i.package_unit = 'ml' THEN 'ml' ELSE 'g' END AS unit
     FROM food_journal fj
     JOIN last_day ON fj.date = last_day.date
     JOIN ingredients i ON i.id = fj.ingredient_id
     WHERE fj.user_id = $1 AND fj.meal_type = $2
       AND i.calories IS NOT NULL AND i.protein IS NOT NULL AND i.carbs IS NOT NULL AND i.fat IS NOT NULL
     ORDER BY fj.id`,
    [user.id, meal_type, before]
  );
  if (!rows.length) return NextResponse.json(null);
  return NextResponse.json({
    date: rows[0].date,
    meal_type,
    items: rows.map(({ date: _date, grams, ...item }) => ({ ...item, grams: Number(grams) })),
  });
}

/**
 * Ajoute plusieurs aliments au même repas, tout ou rien. Avec from_pantry, seuls les aliments au frais
 * dans le garde-manger en sont retirés. Un renvoi après une coupure (mêmes entry_key) n'ajoute rien de plus.
 */
export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, repeatMealCreateSchema);
  if (parsed.response) return parsed.response;
  const body = parsed.data;
  if (new Set(body.items.map((item) => item.entry_key)).size !== body.items.length) {
    return NextResponse.json({ error: "Clés de saisie en double." }, { status: 400 });
  }

  const client = await (await getPool()).connect();
  try {
    await client.query("BEGIN");
    const ids = body.items.map((item) => item.ingredient_id);
    const inStock = body.from_pantry
      ? new Set((await client.query<{ ingredient_id: number }>(
          "SELECT DISTINCT ingredient_id FROM pantry_items WHERE household_id = home_of($1) AND storage = 'frais' AND quantity > 0 AND ingredient_id = ANY($2)",
          [user.id, ids]
        )).rows.map((row) => row.ingredient_id))
      : new Set<number>();

    const created: number[] = [];
    let replayed = 0;
    for (const item of body.items) {
      const unit = item.unit ?? "g";
      const params = [user.id, item.entry_key, body.date, body.meal_type, item.grams, item.ingredient_id, unit];
      const inserted = await client.query<{ id: number }>(
        `INSERT INTO food_journal(user_id, entry_key, date, meal_type, grams, ingredient_id, unit, name, brand,
            calories_100g, protein_100g, carbs_100g, fat_100g, from_pantry)
         SELECT $1, $2, $3, $4, $5, id, $7, name, brand, calories, protein, carbs, fat, $8
         FROM ingredients WHERE id = $6 AND calories IS NOT NULL AND protein IS NOT NULL
           AND carbs IS NOT NULL AND fat IS NOT NULL AND ($7 = 'g' OR package_unit = 'ml')
         ON CONFLICT (user_id, entry_key) DO NOTHING RETURNING id`,
        [...params, inStock.has(item.ingredient_id)]
      );
      if (inserted.rowCount) { created.push(inserted.rows[0].id); continue; }
      // Même saisie déjà enregistrée (renvoi après une coupure) : rien à refaire. Un aliment retiré du
      // garde-manger ne vaut pas pour un renvoi « sans retrait » (le stock a baissé) ; avec retrait, l'aliment
      // a pu ne pas être en stock au premier envoi
      const previous = await client.query(
        `SELECT 1 FROM food_journal WHERE user_id=$1 AND entry_key=$2 AND date=$3 AND meal_type=$4 AND grams=$5 AND ingredient_id=$6
           AND unit=$7 AND (NOT from_pantry OR $8)`, [...params, body.from_pantry]
      );
      if (previous.rowCount) { replayed++; continue; }
      const taken = await client.query("SELECT 1 FROM food_journal WHERE user_id=$1 AND entry_key=$2", [user.id, item.entry_key]);
      await client.query("ROLLBACK");
      if (taken.rowCount) return NextResponse.json({ error: "Repas déjà enregistré avec d'autres valeurs." }, { status: 409 });
      const { rows: food } = await query<{ name: string }>("SELECT name FROM ingredients WHERE id = $1", [item.ingredient_id]);
      if (!food[0]) return NextResponse.json({ error: "Aliment introuvable." }, { status: 404 });
      return NextResponse.json(
        { error: `${food[0].name} ne peut plus être ajouté au journal (valeurs nutritionnelles ou unité changées). Retirez-le, puis réessayez.` },
        { status: 422 }
      );
    }

    const deducted: PantryChange[] = [];
    const notConverted: string[] = [];
    for (const entryId of created) {
      const pantry = await syncPantryWithJournalEntry(client, entryId, user.id);
      deducted.push(...pantry.deducted);
      notConverted.push(...pantry.not_converted);
    }
    await client.query("COMMIT");
    const pantry = deducted.length || notConverted.length ? { deducted, not_converted: notConverted } : undefined;
    return NextResponse.json(
      { ids: created, ...(pantry ? { pantry } : {}), ...(replayed ? { replayed } : {}) },
      { status: created.length ? 201 : 200 }
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
