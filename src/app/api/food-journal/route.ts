import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { getPool, query } from "@/lib/db";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { hasNutrition } from "@/lib/open-food-facts";
import { restorePantry, syncPantryWithJournalEntry, type DeductionMap } from "@/lib/pantry-sync";
import { dateQuerySchema, foodJournalCreateSchema, foodJournalUpdateSchema, idQuerySchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/** Exécute `work` dans une transaction ; ROLLBACK en cas d'erreur ou si `work` le demande. */
async function inTransaction<T>(work: (client: PoolClient) => Promise<{ commit: boolean; result: T }>): Promise<T> {
  const client = await (await getPool()).connect();
  try {
    await client.query("BEGIN");
    const { commit, result } = await work(client);
    await client.query(commit ? "COMMIT" : "ROLLBACK");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, dateQuerySchema);
  if (parsed.response) return parsed.response;
  const day = parsed.data.date;
  const result = await query(
    `SELECT id, ingredient_id, name, brand, grams, unit, meal_type, calories_100g, protein_100g, carbs_100g, fat_100g, from_pantry
     FROM food_journal WHERE user_id = $1 AND date = $2 ORDER BY id`, [user.id, day]
  );
  return NextResponse.json(result.rows);
}

export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, foodJournalCreateSchema);
  if (parsed.response) return parsed.response;
  const body = parsed.data;
  // « ml » : produit vendu en ml (boisson), dont les valeurs sont données pour 100 ml
  const unit = body.unit ?? "g";
  const params = [user.id, body.entry_key, body.date, body.meal_type, body.grams, body.ingredient_id, unit];

  // Saisie et retrait du garde-manger ensemble : tout ou rien
  const created = await inTransaction(async (client) => {
    const inserted = await client.query<{ id: number }>(
      `INSERT INTO food_journal(user_id, entry_key, date, meal_type, grams, ingredient_id, unit, name, brand,
          calories_100g, protein_100g, carbs_100g, fat_100g, from_pantry)
       SELECT $1, $2, $3, $4, $5, id, $7, name, brand, calories, protein, carbs, fat, $8
       FROM ingredients WHERE id = $6 AND calories IS NOT NULL AND protein IS NOT NULL
         AND carbs IS NOT NULL AND fat IS NOT NULL AND ($7 = 'g' OR package_unit = 'ml')
       ON CONFLICT (user_id, entry_key) DO NOTHING RETURNING id`, [...params, body.from_pantry ?? false]
    );
    if (!inserted.rowCount) return { commit: false, result: null };
    const pantry = await syncPantryWithJournalEntry(client, inserted.rows[0].id, user.id);
    return { commit: true, result: { id: inserted.rows[0].id, pantry } };
  });
  if (created) return NextResponse.json(created, { status: 201 });

  // Renvoi de la même saisie (coupure réseau) : rien n'est retiré une seconde fois. Le choix « retirer du
  // garde-manger » doit être le même : sinon on confirmerait « sans retrait » alors que le stock a baissé
  const previous = await query(
    `SELECT id FROM food_journal WHERE user_id=$1 AND entry_key=$2 AND date=$3 AND meal_type=$4 AND grams=$5 AND ingredient_id=$6
       AND unit=$7 AND from_pantry=$8`, [...params, body.from_pantry ?? false]
  );
  if (previous.rowCount) return NextResponse.json(previous.rows[0]);
  const { rows: food } = await query("SELECT calories, protein, carbs, fat, package_unit FROM ingredients WHERE id = $1", [body.ingredient_id]);
  if (!food[0]) return NextResponse.json({ error: "Aliment introuvable." }, { status: 404 });
  if (unit === "ml" && food[0].package_unit !== "ml") {
    return NextResponse.json({ error: "Ce produit se saisit en grammes, pas en ml." }, { status: 422 });
  }
  if (!hasNutrition(food[0])) {
    return NextResponse.json(
      { error: "Valeurs nutritionnelles inconnues pour ce produit : il ne peut pas être ajouté au journal." },
      { status: 422 }
    );
  }
  return NextResponse.json({ error: "Saisie déjà enregistrée avec d'autres valeurs." }, { status: 409 });
}

export async function PATCH(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, foodJournalUpdateSchema);
  if (parsed.response) return parsed.response;
  const body = parsed.data;
  // Nouvelle quantité (ou choix « pris dans le garde-manger ») : le retrait est recalculé
  const pantry = await inTransaction(async (client) => {
    const result = await client.query(
      "UPDATE food_journal SET grams=$3, meal_type=$4, from_pantry=COALESCE($5, from_pantry) WHERE user_id=$1 AND id=$2",
      [user.id, body.id, body.grams, body.meal_type, body.from_pantry ?? null]
    );
    if (!result.rowCount) return { commit: false, result: null };
    return { commit: true, result: await syncPantryWithJournalEntry(client, body.id, user.id) };
  });
  if (!pantry) return NextResponse.json({ error: "Aliment introuvable." }, { status: 404 });
  return NextResponse.json({ success: true, pantry });
}

export async function DELETE(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, idQuerySchema);
  if (parsed.response) return parsed.response;
  const { id } = parsed.data;
  // Ce qui avait été retiré du garde-manger y est remis (converti dans l'unité actuelle du stock)
  const notRestored = await inTransaction(async (client) => {
    const { rows } = await client.query<{ pantry_deducted: DeductionMap }>(
      "DELETE FROM food_journal WHERE user_id=$1 AND id=$2 RETURNING pantry_deducted", [user.id, id]
    );
    return { commit: true, result: rows[0] ? await restorePantry(client, rows[0].pantry_deducted, user.id) : [] };
  });
  return NextResponse.json({ success: true, ...(notRestored.length ? { pantry: { not_restored: notRestored } } : {}) });
}
