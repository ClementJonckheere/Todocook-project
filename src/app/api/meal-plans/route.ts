import { NextRequest, NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { getPool, query } from "@/lib/db";
import { syncPantryWithMeal } from "@/lib/pantry-sync";
import { lockPrep } from "@/lib/meal-prep-server";
import { EPSILON, isReserving, portionsText } from "@/lib/meal-prep";
import { todayInAppTimezone } from "@/lib/timezone";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { FamilyRefusal, leaveFamilyMeal, serveFamilyMeal } from "@/lib/family-meals-server";
import { dateRangeQuerySchema, idQuerySchema, mealPlanConsumeSchema, mealPlanCreateSchema } from "@/lib/schemas";

const round2 = (value: number) => Math.round(value * 100) / 100;

export const dynamic = "force-dynamic";

const mealFields = `mp.*, 'personal:' || mp.id || ':' || mp.xmin::text AS replace_token, r.name AS recipe_name, COALESCE((mp.nutrition_per_portion->>'calories')::float8, r.calories / GREATEST(r.servings, 1)) AS calories,
          COALESCE((mp.nutrition_per_portion->>'protein')::float8, r.protein / GREATEST(r.servings, 1)) AS protein,
          COALESCE((mp.nutrition_per_portion->>'carbs')::float8, r.carbs / GREATEST(r.servings, 1)) AS carbs,
          COALESCE((mp.nutrition_per_portion->>'fat')::float8, r.fat / GREATEST(r.servings, 1)) AS fat,
          r.image_url, r.prep_time, r.cook_time, r.servings`;

export async function GET(request: NextRequest) {
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const userId = authUser.id;
    const parsed = parseQuery(request, dateRangeQuerySchema);
    if (parsed.response) return parsed.response;
    const { startDate, endDate } = parsed.data;

    let result;
    if (startDate && endDate) {
      result = await query(
        `SELECT ${mealFields}
         FROM meal_plans mp
         JOIN recipes r ON mp.recipe_id = r.id
         WHERE mp.user_id = $1 AND mp.date >= $2 AND mp.date <= $3
         ORDER BY mp.date, mp.meal_type`,
        [userId, startDate, endDate]
      );
    } else {
      result = await query(
        `SELECT ${mealFields}
         FROM meal_plans mp
         JOIN recipes r ON mp.recipe_id = r.id
         WHERE mp.user_id = $1
         ORDER BY mp.date DESC, mp.meal_type
         LIMIT 50`,
        [userId]
      );
    }

    return NextResponse.json(result.rows);
  } catch (error) {
    console.error("GET /api/meal-plans error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const authUser = await getAuthUser(request);
  if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const userId = authUser.id;
  const parsed = await parseJsonBody(request, mealPlanCreateSchema);
  if (parsed.response) return parsed.response;
  const { recipe_id, prep_id, date, meal_type, planned_portions, request_id, eaten } = parsed.data;
  const today = parsed.data.today ?? todayInAppTimezone();

  let client: PoolClient | undefined;
  try {
    // Même ajout renvoyé après une coupure : le repas existe déjà
    if (request_id) {
      const replay = await query("SELECT id FROM meal_plans WHERE user_id = $1 AND request_id = $2", [userId, request_id]);
      if (replay.rows[0]) return NextResponse.json((await mealById(replay.rows[0].id)), { status: 200 });
    }

    let planId: number | undefined;
    if (prep_id !== undefined) {
      // Portion d'un plat déjà cuisiné : rien à retirer du garde-manger, valeurs figées à la cuisson
      client = await (await getPool()).connect();
      await client.query("BEGIN");
      const prep = await lockPrep(client, userId, prep_id, today);
      const refuse = async (status: number, error: string) => {
        await client!.query("ROLLBACK");
        return NextResponse.json({ error }, { status });
      };
      if (!prep || prep.remaining <= EPSILON) return refuse(404, "Plat introuvable");
      if (date < prep.cooked_on) return refuse(400, "Ce plat n’était pas encore cuisiné ce jour-là.");
      if (date > prep.use_by) return refuse(400, `Ce plat est à finir d’ici le ${prep.use_by.split("-").reverse().join("/")}.`);
      if (planned_portions > prep.available + EPSILON) {
        return refuse(409, prep.available > EPSILON
          ? `Il reste ${portionsText(prep.available)} de ce plat à prévoir.`
          : "Toutes les portions de ce plat sont déjà prévues.");
      }
      const { rows } = await client.query(
        `INSERT INTO meal_plans (user_id, recipe_id, date, meal_type, planned_portions, consumed_portions, prep_id, request_id,
                                 nutrition_per_portion, ingredients_per_portion)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (user_id, request_id) WHERE request_id IS NOT NULL DO NOTHING RETURNING id`,
        [userId, prep.recipe_id, date, meal_type, planned_portions, eaten ? planned_portions : 0, prep.id, request_id ?? null,
          JSON.stringify(prep.nutrition_per_portion), JSON.stringify(prep.ingredients_per_portion)]
      );
      await client.query("COMMIT");
      planId = rows[0]?.id;
    } else {
      // Ajout et repas mangé dans la même transaction : une panne entre les deux ne laisse pas un repas
      // « pas mangé » qu'un renvoi de la même demande ferait ensuite passer pour enregistré
      client = await (await getPool()).connect();
      await client.query("BEGIN");
      const { rows: planRows } = await client.query(
        `INSERT INTO meal_plans (user_id, recipe_id, date, meal_type, planned_portions, request_id)
         SELECT $1::integer, id, $3, $4, $5, $6 FROM recipes WHERE id = $2 AND (is_public OR created_by = $1 OR shared_household_id = home_of($1))
         ON CONFLICT (user_id, request_id) WHERE request_id IS NOT NULL DO NOTHING RETURNING id`,
        [userId, recipe_id, date, meal_type, planned_portions, request_id ?? null]
      );
      if (!planRows.length) {
        await client.query("ROLLBACK");
        const replay = request_id ? await query("SELECT id FROM meal_plans WHERE user_id = $1 AND request_id = $2", [userId, request_id]) : null;
        if (!replay?.rows[0]) return NextResponse.json({ error: "Recette introuvable" }, { status: 404 });
        return NextResponse.json(await mealById(replay.rows[0].id), { status: 200 });
      }
      planId = planRows[0].id;
      // Recette ordinaire mangée tout de suite : comme « J'ai mangé » (garde-manger compris)
      if (eaten) await consume(client, planId!, userId, planned_portions);
      await client.query("COMMIT");
    }
    if (planId === undefined) {
      // Envoi parallèle de la même demande : il a créé le repas
      const replay = await query("SELECT id FROM meal_plans WHERE user_id = $1 AND request_id = $2", [userId, request_id]);
      return NextResponse.json(await mealById(replay.rows[0].id), { status: 200 });
    }
    return NextResponse.json(await mealById(planId), { status: 201 });
  } catch (error) {
    await client?.query("ROLLBACK").catch(() => undefined);
    console.error("POST /api/meal-plans error:", error);
    return NextResponse.json({ error: "Erreur lors de l'ajout du repas" }, { status: 500 });
  } finally {
    client?.release();
  }
}

async function mealById(id: number) {
  const { rows } = await query(`SELECT ${mealFields} FROM meal_plans mp JOIN recipes r ON mp.recipe_id = r.id WHERE mp.id = $1`, [id]);
  return rows[0];
}

/** Portions mangées d'un repas ordinaire : valeurs et ingrédients figés, garde-manger ajusté (transaction de l'appelant). */
async function consume(client: PoolClient, id: number, userId: number, portions: number) {
  const result = await client.query(
    `UPDATE meal_plans mp SET consumed_portions = $3,
      nutrition_per_portion = CASE WHEN $3::float8 = 0 THEN NULL ELSE
        COALESCE(mp.nutrition_per_portion, jsonb_build_object(
          'calories', r.calories / GREATEST(r.servings, 1),
          'protein', r.protein / GREATEST(r.servings, 1),
          'carbs', r.carbs / GREATEST(r.servings, 1),
          'fat', r.fat / GREATEST(r.servings, 1)
        )) END,
      -- Ingrédients d'une portion, figés eux aussi : une correction reprend ce qui a été mangé ce jour-là
      ingredients_per_portion = CASE WHEN $3::float8 = 0 THEN NULL ELSE
        COALESCE(mp.ingredients_per_portion, (
          SELECT COALESCE(jsonb_agg(jsonb_build_object('ingredient_id', ri.ingredient_id,
                   'quantity', ri.quantity / GREATEST(r.servings, 1), 'unit', COALESCE(ri.unit, 'g')) ORDER BY ri.id), '[]'::jsonb)
          FROM recipe_ingredients ri WHERE ri.recipe_id = r.id
        )) END
     FROM recipes r WHERE mp.recipe_id = r.id AND mp.id = $1 AND mp.user_id = $2`,
    [id, userId, portions]
  );
  if (!result.rowCount) return null;
  return syncPantryWithMeal(client, id, userId, portions);
}

/**
 * Portions réellement mangées d'un repas planifié. Les valeurs nutritionnelles et les ingrédients
 * sont figés à la première consommation, et le garde-manger est ajusté en conséquence (voir syncPantryWithMeal) :
 * ingrédients retirés quand on mange, remis en stock quand on ajuste à la baisse ou qu'on annule.
 */
export async function PATCH(request: Request) {
  let client: PoolClient | undefined;
  try {
    const user = await getAuthUser(request);
    if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
    const parsed = await parseJsonBody(request, mealPlanConsumeSchema);
    if (parsed.response) return parsed.response;
    const { id, portions } = parsed.data;
    const today = parsed.data.today ?? todayInAppTimezone();

    client = await (await getPool()).connect();
    await client.query("BEGIN");
    const { rows: plans } = await client.query<{ prep_id: number | null; family_meal_id: number | null }>(
      "SELECT prep_id, family_meal_id FROM meal_plans WHERE id = $1 AND user_id = $2", [id, user.id]
    );
    if (!plans[0]) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "Repas introuvable" }, { status: 404 });
    }
    let pantry: Awaited<ReturnType<typeof consume>> = { deducted: [], not_converted: [] };
    if (plans[0].family_meal_id !== null && plans[0].prep_id === null) {
      // Repas du foyer pas encore servi : rien n'a été mangé, rien n'est retiré
      if (portions === 0) {
        await client.query("COMMIT");
        return NextResponse.json({ success: true, pantry });
      }
      // Le premier « J'ai mangé » sert tout le repas : ingrédients retirés une seule fois pour tous
      const served = await serveFamilyMeal(client, user.id, { id: plans[0].family_meal_id, request_id: crypto.randomUUID(), storage: "frais", today }, true);
      plans[0].prep_id = served.prepId;
      pantry = served.pantry;
    }
    if (plans[0].prep_id !== null) {
      // Repas servi depuis un plat préparé : le garde-manger a été ajusté à la cuisson, seules les portions du plat comptent
      const prep = await lockPrep(client, user.id, plans[0].prep_id, today);
      if (!prep) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Ce plat n’est plus disponible dans votre foyer." }, { status: 409 });
      }
      // Relu sous le verrou du plat (pris aussi sur ses repas) : valeurs à jour
      const { rows: own } = await client.query<{ planned_portions: number; consumed_portions: number; date: string }>(
        "SELECT planned_portions, consumed_portions, to_char(date, 'YYYY-MM-DD') AS date FROM meal_plans WHERE id = $1", [id]
      );
      // Portions libres, plus celles déjà comptées pour ce repas (prévues ou mangées) : pas celles
      // prévues pour d'autres repas du même plat
      const mine = own[0];
      const allowed = round2((prep?.available ?? 0) + (isReserving(mine, today) ? Number(mine.planned_portions) : 0) + Number(mine.consumed_portions));
      if (portions > allowed + EPSILON) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: `Il ne reste que ${portionsText(allowed)} de ce plat.` }, { status: 409 });
      }
      await client.query("UPDATE meal_plans SET consumed_portions = $2 WHERE id = $1", [id, portions]);
    } else {
      pantry = await consume(client, id, user.id, portions);
    }
    await client.query("COMMIT");
    return NextResponse.json({ success: true, pantry });
  } catch (error) {
    await client?.query("ROLLBACK").catch(() => undefined);
    if (error instanceof FamilyRefusal) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("PATCH /api/meal-plans error:", error);
    return NextResponse.json({ error: "Enregistrement impossible" }, { status: 500 });
  } finally {
    client?.release();
  }
}

export async function DELETE(request: Request) {
  let client: PoolClient | undefined;
  try {
    const authUser = await getAuthUser(request);
    if (!authUser) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });

    const parsed = parseQuery(request, idQuerySchema);
    if (parsed.response) return parsed.response;
    const { id } = parsed.data;

    // Repas du foyer : seul ce convive se retire, les autres gardent le repas
    client = await (await getPool()).connect();
    await client.query("BEGIN");
    const left = await leaveFamilyMeal(client, authUser.id, id);
    const result = left ? { rowCount: 1 } : await client.query(
      "DELETE FROM meal_plans WHERE id = $1 AND user_id = $2 AND consumed_portions = 0", [id, authUser.id]
    );
    await client.query("COMMIT");
    if (result.rowCount === 0) {
      return NextResponse.json({ error: "Repas non trouvé" }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    await client?.query("ROLLBACK").catch(() => undefined);
    if (error instanceof FamilyRefusal) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("DELETE /api/meal-plans error:", error);
    return NextResponse.json({ error: "Erreur lors de la suppression" }, { status: 500 });
  } finally {
    client?.release();
  }
}
