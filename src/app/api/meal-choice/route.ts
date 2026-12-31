import { NextResponse } from "next/server";
import type { PoolClient } from "pg";
import { getAuthUser, UNAUTHENTICATED_RESPONSE } from "@/lib/auth";
import { parseJsonBody, parseQuery } from "@/lib/api-validation";
import { choiceSchema, slotSchema } from "@/lib/schemas";
import { getPool } from "@/lib/db";
import { lockKitchen } from "@/lib/kitchen";
import { familyTransaction } from "@/lib/family-route";
import { createFamilyMeal, FamilyRefusal, familyMealById } from "@/lib/family-meals-server";
import { composeDish } from "@/lib/meal-draft";
import { computeRecipeNutrition } from "@/lib/recipe-nutrition";

export const dynamic = "force-dynamic";

// Deux tables distinctes. La version de la ligne évite d'écraser une modification
// des convives entre l'aperçu et le clic, même si la recette n'a pas changé.
async function slot(db: Pick<PoolClient, "query">, user: number, date: string, type: string) {
  const { rows } = await db.query<{ id: number; family: boolean; name: string; token: string }>(
    `SELECT m.id, false AS family, r.name, 'personal:' || m.id || ':' || m.xmin::text AS token,
       json_build_object('members',json_build_array(json_build_object('id',m.user_id,'portions',m.planned_portions)),
          'profiles','[]'::json,'guests',0) AS diners
     FROM meal_plans m JOIN recipes r ON r.id=m.recipe_id
     WHERE m.user_id=$1 AND m.date=$2 AND m.meal_type=$3 AND m.household_id=home_of($1)
       AND m.family_meal_id IS NULL AND m.consumed_portions=0 AND m.prep_id IS NULL
     UNION ALL
     SELECT f.id, true, r.name, 'family:' || f.id || ':' || f.xmin::text,
       json_build_object('guests',f.guests,
         'members',COALESCE((SELECT json_agg(json_build_object('id',mp.user_id,'portions',mp.planned_portions) ORDER BY mp.user_id)
           FROM meal_plans mp WHERE mp.family_meal_id=f.id),'[]'::json),
         'profiles',COALESCE((SELECT json_agg(json_build_object('id',fp.profile_id,'portions',fp.portions) ORDER BY fp.profile_id)
           FROM family_meal_profiles fp WHERE fp.family_meal_id=f.id),'[]'::json))
     FROM family_meals f JOIN recipes r ON r.id=f.recipe_id
     WHERE f.household_id=home_of($1) AND f.date=$2 AND f.meal_type=$3 AND f.prep_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM meal_plans m WHERE m.family_meal_id=f.id AND m.consumed_portions>0)
     ORDER BY family DESC, id`, [user, date, type]);
  return rows;
}

export async function GET(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const params = parseQuery(request, slotSchema);
  if (params.response) return params.response;
  return NextResponse.json(await slot(await getPool(), user.id, params.data.date, params.data.meal_type));
}

async function saveDraft(client: PoolClient, user: number, home: number | null, name: string) {
  // Recomposer avec les mêmes règles que l'aperçu. Ni prix ni nutrition fournis par le client.
  const draft = composeDish(name);
  if (!draft || draft.name !== name) throw new FamilyRefusal(400, "Proposition indisponible.");
  const { rows } = await client.query(
    "SELECT * FROM ingredients WHERE name=ANY($1) AND barcode IS NULL ORDER BY id", [draft.ingredients.map(i => i.name)]);
  const lines = draft.ingredients.map(i => {
    const ingredient = rows.find(row => row.name === i.name && row.unit === i.unit);
    if (!ingredient) throw new FamilyRefusal(409, "Ingrédient indisponible dans le catalogue : " + i.name);
    return { ...i, ingredient };
  });
  const n = computeRecipeNutrition(lines);
  if (!n) throw new FamilyRefusal(409, "Valeurs nutritionnelles incomplètes.");
  // Réutiliser uniquement une fiche identique dans le même périmètre de partage.
  const existing = await client.query(
    `SELECT r.id FROM recipes r
     WHERE r.created_by=$1 AND r.shared_household_id IS NOT DISTINCT FROM $2::integer
       AND NOT r.is_public AND r.name=$3 AND r.instructions=$4 AND r.servings=1
       AND (SELECT jsonb_agg(jsonb_build_array(i.ingredient_id,i.quantity,i.unit) ORDER BY i.ingredient_id)
            FROM recipe_ingredients i WHERE i.recipe_id=r.id)=$5::jsonb
     ORDER BY r.id LIMIT 1 FOR SHARE`,
    [user, home, name, draft.instructions, JSON.stringify([...lines].sort((a,b) => a.ingredient.id - b.ingredient.id)
      .map(i => [i.ingredient.id, i.quantity, i.unit]))]);
  if (existing.rows.length) return existing.rows[0].id as number;
  const result = await client.query(
    `INSERT INTO recipes (name,instructions,prep_time,cook_time,servings,calories,protein,carbs,fat,is_public,created_by,shared_household_id)
     VALUES ($1,$2,10,$3,1,$4,$5,$6,$7,false,$8,$9) RETURNING id`,
    [name,draft.instructions,draft.minutes-10,n.calories,n.protein,n.carbs,n.fat,user,home]);
  const id = result.rows[0].id;
  for (const line of lines) {
    await client.query("INSERT INTO recipe_ingredients (recipe_id,ingredient_id,quantity,unit) VALUES ($1,$2,$3,$4)",
      [id, line.ingredient.id, line.quantity, line.unit]);
  }
  return id as number;
}

export async function POST(request: Request) {
  const user = await getAuthUser(request);
  if (!user) return NextResponse.json(UNAUTHENTICATED_RESPONSE, { status: 401 });
  const parsed = await parseJsonBody(request, choiceSchema);
  if (parsed.response) return parsed.response;
  const data = parsed.data;
  return familyTransaction("POST /api/meal-choice", async client => {
    await lockKitchen(client, user.id);
    const home = (await client.query("SELECT home_of($1) AS id", [user.id])).rows[0].id;
    if (data.home !== undefined && data.home !== home) throw new FamilyRefusal(409, "Votre foyer a changé.");
    const personal = data.planned_portions !== undefined;
    const replay = await client.query(personal
      ? "SELECT id FROM meal_plans WHERE user_id=$1 AND request_id=$2 AND household_id=$3"
      : "SELECT id FROM family_meals WHERE created_by=$1 AND request_id=$2 AND household_id=$3",
    [user.id,data.request_id,home]);
    const response = async (id: number, status: number) => NextResponse.json(personal ? { id } :
      await familyMealById(client, user.id, id), { status });
    if (replay.rows.length) return response(replay.rows[0].id, 200);

    const previous = await slot(client, user.id, data.date, data.meal_type);
    const conflict = () => new FamilyRefusal(409, "Le planning a changé. Vérifiez le créneau avant de confirmer.");
    if (data.replace === "empty" && previous.length) throw conflict();
    if (data.replace !== "empty" && data.replace !== "keep") {
      const target = previous.find(row => row.token === data.replace);
      if (!target) throw conflict();
      const removed = await client.query(target.family
        ? "DELETE FROM family_meals WHERE id=$1 AND household_id=home_of($2) AND prep_id IS NULL AND xmin::text=$3"
        : "DELETE FROM meal_plans WHERE id=$1 AND user_id=$2 AND family_meal_id IS NULL AND consumed_portions=0 AND prep_id IS NULL AND xmin::text=$3",
      [target.id,user.id,target.token.split(":")[2]]);
      if (!removed.rowCount) throw conflict();
    }

    const recipe = data.recipe_id ?? await saveDraft(client, user.id, personal ? null : home, data.draft!);
    if (personal) {
      const result = await client.query(
        `INSERT INTO meal_plans (user_id,recipe_id,date,meal_type,planned_portions,request_id)
         SELECT $1::integer,id,$3,$4,$5,$6 FROM recipes WHERE id=$2 AND (is_public OR created_by=$1 OR shared_household_id=home_of($1))
         RETURNING id`, [user.id,recipe,data.date,data.meal_type,data.planned_portions,data.request_id]);
      if (!result.rows.length) throw new FamilyRefusal(404, "Recette introuvable.");
      return response(result.rows[0].id, 201);
    }
    const created = await createFamilyMeal(client, user.id, { ...data, recipe_id: recipe });
    return response(created.id, 201);
  });
}
