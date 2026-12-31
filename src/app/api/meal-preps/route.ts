import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { idQuerySchema, mealPrepCreateSchema, mealPrepQuerySchema, mealPrepUpdateSchema } from "@/lib/schemas";
import { todayInAppTimezone } from "@/lib/timezone";
import { addDays, EPSILON, portionsText, limitFor } from "@/lib/meal-prep";
import { activePreps, lockPrep, prepById } from "@/lib/meal-prep-server";
import { recordPrepWaste, wasteRequestDone } from "@/lib/waste-server";
import { deductPortions, restorePantry, syncPantryWithMeal, type DeductionMap, type PortionLine } from "@/lib/pantry-sync";

export const dynamic = "force-dynamic";

const fmt = (value: number) => value.toLocaleString("fr-FR");

async function inTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await (await getPool()).connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Réponse d'erreur levée depuis une transaction (annulée) */
class Refusal extends Error {
  constructor(public status: number, message: string) { super(message); }
}
const refusal = (error: unknown) =>
  error instanceof Refusal ? NextResponse.json({ error: error.message }, { status: error.status }) : null;

/** Plats préparés dont il reste des portions (le plus urgent d'abord). */
export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, mealPrepQuerySchema);
  if (parsed.response) return parsed.response;
  try {
    return NextResponse.json(await activePreps(user.id, parsed.data.today ?? todayInAppTimezone()));
  } catch (error) {
    console.error("GET /api/meal-preps error:", error);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

/**
 * « J'ai cuisiné N portions » depuis un repas du planning : le plat entier est retiré du garde-manger
 * (à la place des seules portions de ce repas), le repas est servi depuis ce plat et le reste est
 * gardé au frais ou au congélateur. Renvoyer la même demande (request_id) ne cuisine pas deux fois.
 */
export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, mealPrepCreateSchema);
  if (parsed.response) return parsed.response;
  const { request_id, meal_plan_id, portions, storage } = parsed.data;
  const today = parsed.data.today ?? todayInAppTimezone();

  try {
    const result = await inTransaction(async (client) => {
      const { rows: meals } = await client.query<{
        id: number; recipe_id: number; date: string; planned_portions: number; consumed_portions: number; prep_id: number | null; family_meal_id: number | null;
        nutrition_per_portion: Record<string, number> | null; ingredients_per_portion: PortionLine[] | null;
        pantry_deducted: DeductionMap; recipe_nutrition: Record<string, number>; servings: number;
      }>(
        `SELECT mp.id, mp.recipe_id, to_char(mp.date, 'YYYY-MM-DD') AS date, mp.planned_portions, mp.consumed_portions, mp.prep_id, mp.family_meal_id,
                mp.nutrition_per_portion, mp.ingredients_per_portion, mp.pantry_deducted, r.servings,
                jsonb_build_object('calories', r.calories / GREATEST(r.servings, 1), 'protein', r.protein / GREATEST(r.servings, 1),
                  'carbs', r.carbs / GREATEST(r.servings, 1), 'fat', r.fat / GREATEST(r.servings, 1)) AS recipe_nutrition
         FROM meal_plans mp JOIN recipes r ON r.id = mp.recipe_id
         WHERE mp.id = $1 AND mp.user_id = $2 AND mp.household_id=home_of($2) FOR UPDATE OF mp`,
        [meal_plan_id, user.id]
      );
      const meal = meals[0];
      if (!meal) throw new Refusal(404, "Repas introuvable");

      // Même demande renvoyée après une coupure : le plat existe déjà, on le renvoie tel quel
      const existing = await client.query<{ id: number }>("SELECT id FROM meal_preps WHERE user_id = $1 AND request_id = $2", [user.id, request_id]);
      if (existing.rows[0]) {
        if (meal.prep_id !== existing.rows[0].id) throw new Refusal(409, "Plat déjà enregistré pour un autre repas.");
        return { status: 200, prep: await prepById(client, user.id, existing.rows[0].id, today), pantry: { deducted: [], not_converted: [] } };
      }
      if (meal.prep_id !== null) throw new Refusal(409, "Ce repas vient déjà d’un plat préparé.");
      if (meal.family_meal_id !== null) throw new Refusal(409, "Repas du foyer : indiquez les portions cuisinées avec « Repas servi ».");
      if (meal.date > addDays(today, 1)) throw new Refusal(400, "Indiquez le plat cuisiné le jour du repas, une fois préparé.");
      const served = Number(meal.consumed_portions) || Number(meal.planned_portions);
      if (portions <= served + EPSILON) {
        throw new Refusal(400, `Le plat doit compter plus que les ${portionsText(served)} de ce repas.`);
      }

      // Valeurs et ingrédients d'une portion : ceux déjà figés pour ce repas, sinon ceux de la recette aujourd'hui
      let lines = meal.ingredients_per_portion;
      if (!lines) {
        const servings = Math.max(Number(meal.servings) || 1, 1);
        const { rows } = await client.query<{ ingredient_id: number; quantity: number; unit: string | null }>(
          "SELECT ingredient_id, quantity, unit FROM recipe_ingredients WHERE recipe_id = $1 ORDER BY id", [meal.recipe_id]
        );
        lines = rows.map((row) => ({ ingredient_id: row.ingredient_id, quantity: Number(row.quantity) / servings, unit: row.unit || "g" }));
      }
      const nutrition = meal.nutrition_per_portion ?? meal.recipe_nutrition;

      const inserted = await client.query<{ id: number }>(
        `INSERT INTO meal_preps (user_id, recipe_id, request_id, cooked_on, portions, storage, use_by, nutrition_per_portion, ingredients_per_portion)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) ON CONFLICT (user_id, request_id) DO NOTHING RETURNING id`,
        [user.id, meal.recipe_id, request_id, meal.date, portions, storage, limitFor(storage, meal.date), JSON.stringify(nutrition), JSON.stringify(lines)]
      );
      // Même demande enregistrée entre-temps par un envoi parallèle : il a déjà tout fait
      if (!inserted.rows[0]) throw new Refusal(409, "Plat en cours d’enregistrement, rechargez.");
      const prepId = inserted.rows[0].id;

      // Le plat entier remplace les portions de ce repas dans le garde-manger
      const notRestored = await restorePantry(client, meal.pantry_deducted, user.id);
      const notConverted: string[] = [];
      const { deducted, changes } = await deductPortions(client, user.id, lines, portions, meal.date, notConverted);
      await client.query("UPDATE meal_preps SET pantry_deducted = $1 WHERE id = $2", [JSON.stringify(deducted), prepId]);
      await client.query(
        `UPDATE meal_plans SET prep_id = $1, pantry_deducted = '{}'::jsonb, nutrition_per_portion = $2,
           ingredients_per_portion = CASE WHEN consumed_portions > 0 THEN $3::jsonb ELSE ingredients_per_portion END
         WHERE id = $4`,
        [prepId, JSON.stringify(nutrition), JSON.stringify(lines), meal.id]
      );
      return {
        status: 201,
        prep: await prepById(client, user.id, prepId, today),
        pantry: { deducted: changes, not_converted: notConverted, ...(notRestored.length ? { not_restored: notRestored } : {}) },
      };
    });
    return NextResponse.json({ prep: result.prep, pantry: result.pantry }, { status: result.status });
  } catch (error) {
    const response = refusal(error);
    if (response) return response;
    console.error("POST /api/meal-preps error:", error);
    return NextResponse.json({ error: "Enregistrement impossible" }, { status: 500 });
  }
}

/**
 * Conservation et fin d'un plat : congeler (3 mois à partir d'aujourd'hui), décongeler (à finir
 * le lendemain), jeter les portions libres (celles qui ne sont pas prévues dans le planning).
 */
export async function PATCH(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, mealPrepUpdateSchema);
  if (parsed.response) return parsed.response;
  const { id, action } = parsed.data;
  const today = parsed.data.today ?? todayInAppTimezone();

  try {
    const prep = await inTransaction(async (client) => {
      const locked = await lockPrep(client, user.id, id, today);
      // Renvoi d'un « Jeter » déjà appliqué (coupure) : rien de plus, le plat tel qu'il est
      if (action === "discard" && parsed.data.request_id) {
        const done = await wasteRequestDone(client, user.id, parsed.data.request_id, id);
        if (done === "done") return prepById(client, user.id, id, today);
        if (done === "other") throw new Refusal(409, "Cette demande a déjà servi pour un autre geste : réessayez.");
      }
      if (!locked || locked.remaining <= EPSILON) throw new Refusal(404, "Plat introuvable");
      if (action === "freeze") {
        if ((await client.query("SELECT 1 FROM family_meals WHERE source_prep_id=$1 AND prep_id IS NULL AND date >= $2",[id,today])).rowCount)
          throw new Refusal(409,"Ce plat est prévu pour le foyer. Retirez le repas avant de le congeler.");
        if (locked.storage === "congelateur") throw new Refusal(409, "Ce plat est déjà au congélateur.");
        if (locked.use_by < today) throw new Refusal(409, "Date dépassée : ce plat ne se congèle plus.");
        await client.query("UPDATE meal_preps SET storage = 'congelateur', use_by = $2, updated_at = NOW() WHERE id = $1", [id, limitFor("congelateur", today)]);
      } else if (action === "thaw") {
        if (locked.storage === "frais") throw new Refusal(409, "Ce plat n’est pas au congélateur.");
        // Date du congélateur dépassée : décongeler ne lui redonne pas un jour de plus
        if (locked.use_by < today) throw new Refusal(409, "Date dépassée : ce plat ne se décongèle plus, il est à jeter.");
        // Décongelé au réfrigérateur : à finir dans les 24 heures
        await client.query("UPDATE meal_preps SET storage = 'frais', use_by = $2, updated_at = NOW() WHERE id = $1", [id, addDays(today, 1)]);
      } else {
        const amount = parsed.data.portions ?? locked.available;
        if (amount <= EPSILON || amount > locked.available + EPSILON) {
          throw new Refusal(409, locked.reserved > EPSILON
            ? `${portionsText(locked.reserved)} ${locked.reserved > 1 ? "sont prévues" : "est prévue"} dans le planning : retirez d’abord ${locked.reserved > 1 ? "ces repas" : "ce repas"}.`
            : `Il reste ${fmt(locked.available)} portion${locked.available > 1 ? "s" : ""} à jeter au plus.`);
        }
        await client.query("UPDATE meal_preps SET discarded_portions = discarded_portions + $2, updated_at = NOW() WHERE id = $1", [id, amount]);
        // Compté dans l'analyse du gaspillage (motif « Date dépassée » si la date limite est passée)
        const calories = Number(locked.nutrition_per_portion?.calories);
        await recordPrepWaste(client, user.id, {
          requestId: parsed.data.request_id ?? crypto.randomUUID(), prepId: id, recipeId: locked.recipe_id, portions: amount, today,
          expired: locked.use_by < today, caloriesPerPortion: Number.isFinite(calories) ? calories : null,
          ingredients: locked.ingredients_per_portion ?? [],
        });
      }
      return prepById(client, user.id, id, today);
    });
    return NextResponse.json(prep);
  } catch (error) {
    const response = refusal(error);
    if (response) return response;
    console.error("PATCH /api/meal-preps error:", error);
    return NextResponse.json({ error: "Enregistrement impossible" }, { status: 500 });
  }
}

/**
 * Annule un plat (« Annuler » juste après l'avoir enregistré, ou erreur de saisie) : ses ingrédients
 * sont remis en stock et les repas qui en étaient servis redeviennent des repas ordinaires — ceux
 * déjà mangés retirent alors du garde-manger leurs seules portions, comme avant.
 */
export async function DELETE(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = parseQuery(request, idQuerySchema);
  if (parsed.response) return parsed.response;
  const { id } = parsed.data;

  try {
    const pantry = await inTransaction(async (client) => {
      // Les portions comptées n'y servent pas : seuls les ingrédients retirés à la cuisson sont lus
      const locked = await lockPrep(client, user.id, id, todayInAppTimezone());
      if (!locked) throw new Refusal(404, "Plat introuvable");
      const family = await client.query("SELECT 1 FROM family_meals WHERE prep_id = $1 OR source_prep_id=$1", [id]);
      if (family.rowCount) throw new Refusal(409, "Plat d’un repas du foyer : annulez le service depuis ce repas.");
      const cancellable = await client.query(
        `SELECT 1 FROM meal_preps p WHERE p.id=$1 AND p.user_id=$2 AND p.departed_portions=0
           AND NOT EXISTS (SELECT 1 FROM meal_plans WHERE prep_id=p.id AND user_id<>$2)`, [id, user.id]);
      if (!cancellable.rowCount) throw new Refusal(409, "Seul le cuisinier peut annuler un plat qui n’a pas été utilisé par un autre membre.");
      const notRestored = await restorePantry(client, locked.pantry_deducted, user.id);
      const { rows: plans } = await client.query<{ id: number; consumed_portions: number }>(
        "UPDATE meal_plans SET prep_id = NULL WHERE prep_id = $1 RETURNING id, consumed_portions", [id]
      );
      for (const plan of plans) {
        if (Number(plan.consumed_portions) > 0) await syncPantryWithMeal(client, plan.id, user.id, Number(plan.consumed_portions));
      }
      await client.query("DELETE FROM meal_preps WHERE id = $1", [id]);
      return notRestored.length ? { not_restored: notRestored } : {};
    });
    return NextResponse.json({ success: true, pantry });
  } catch (error) {
    const response = refusal(error);
    if (response) return response;
    console.error("DELETE /api/meal-preps error:", error);
    return NextResponse.json({ error: "Suppression impossible" }, { status: 500 });
  }
}
