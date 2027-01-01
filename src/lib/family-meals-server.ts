import { todayInAppTimezone } from "./timezone";
import type { PoolClient } from "pg";
import type { z } from "zod";
import { lockKitchen } from "./kitchen";
import { query } from "@/lib/db";
import { EPSILON, limitFor, portionsText } from "@/lib/meal-prep";
import { lockPrep } from "@/lib/meal-prep-server";
import { deductPortions, restorePantry, type DeductionMap, type PantryChange, type PortionLine } from "@/lib/pantry-sync";
import { totalPortions, type FamilyMeal } from "@/lib/family-meal";
import type { familyMealCreateSchema, familyMealServeSchema, familyMealUpdateSchema } from "@/lib/schemas";

/** Refus métier levé dans la transaction (annulée) */
export class FamilyRefusal extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const notFound = () => new FamilyRefusal(404, "Repas du foyer introuvable.");
const round2 = (value: number) => Math.round(value * 100) / 100;
const frDate = (date: string) => date.split("-").reverse().slice(0, 2).join("/");

/** Foyer de l'utilisateur, gardé stable jusqu'à la fin de la transaction */
async function homeFor(client: PoolClient, userId: number): Promise<number> {
  // Même ordre de verrouillage que les départs et changements de partage.
  await lockKitchen(client, userId);
  const { rows } = await client.query<{ household_id: number }>(
    "SELECT household_id FROM household_members WHERE user_id = $1 FOR SHARE", [userId]
  );
  if (!rows[0]) throw new FamilyRefusal(409, "Foyer indisponible. Actualisez la page.");
  return rows[0].household_id;
}

/** Les convives doivent tous appartenir au foyer (comptes et profils sans compte). */
async function checkDiners(client: PoolClient, home: number, diners: { members: { id: number }[]; profiles: { id: number }[] }) {
  const members = diners.members.map((m) => m.id);
  const profiles = diners.profiles.map((p) => p.id);
  const known = await client.query(
    "SELECT user_id FROM household_members WHERE household_id = $1 AND user_id = ANY($2) FOR SHARE", [home, members]
  );
  const kids = await client.query<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM household_profiles WHERE household_id = $1 AND id = ANY($2)", [home, profiles]
  );
  if (known.rowCount !== members.length || kids.rows[0].n !== profiles.length) {
    throw new FamilyRefusal(409, "Le foyer a changé. Actualisez la page.");
  }
}

async function saveDiners(client: PoolClient, mealId: number, diners: z.infer<typeof familyMealUpdateSchema>, recipeId: number, date: string, mealType: string) {
  // Deux téléphones peuvent avoir des identifiants de requête différents pour le même dîner.
  // Les groupes disjoints et les invités anonymes restent possibles.
  const overlap = await client.query(
    `SELECT 1 FROM family_meals f
     WHERE f.household_id=(SELECT household_id FROM family_meals WHERE id=$1)
       AND f.id<>$1 AND f.recipe_id=$2 AND f.date=$3 AND f.meal_type=$4 AND (
         EXISTS (SELECT 1 FROM meal_plans mp WHERE mp.family_meal_id=f.id AND mp.user_id=ANY($5))
         OR EXISTS (SELECT 1 FROM family_meal_profiles fp WHERE fp.family_meal_id=f.id AND fp.profile_id=ANY($6))
       ) LIMIT 1`,
    [mealId, recipeId, date, mealType, diners.members.map(m => m.id), diners.profiles.map(p => p.id)]
  );
  if (overlap.rowCount) throw new FamilyRefusal(409, "Ce plat est déjà prévu pour un de ces convives au même repas. Vérifiez le planning.");
  await client.query(
    "DELETE FROM meal_plans WHERE family_meal_id = $1 AND NOT (user_id = ANY($2))", [mealId, diners.members.map((m) => m.id)]
  );
  for (const member of diners.members) {
    await client.query(
      `INSERT INTO meal_plans (user_id, recipe_id, date, meal_type, planned_portions, family_meal_id)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (family_meal_id, user_id) WHERE family_meal_id IS NOT NULL DO UPDATE SET planned_portions = EXCLUDED.planned_portions`,
      [member.id, recipeId, date, mealType, member.portions, mealId]
    );
  }
  await client.query("DELETE FROM family_meal_profiles WHERE family_meal_id = $1", [mealId]);
  for (const profile of diners.profiles) {
    await client.query("INSERT INTO family_meal_profiles (family_meal_id, profile_id, portions) VALUES ($1, $2, $3)", [mealId, profile.id, profile.portions]);
  }
  await client.query("UPDATE family_meals SET guests = $2 WHERE id = $1", [mealId, diners.guests]);
}

const MEAL_SELECT = `
  SELECT f.id, 'family:' || f.id || ':' || f.xmin::text AS replace_token, f.recipe_id, r.name AS recipe_name, to_char(f.date, 'YYYY-MM-DD') AS date, f.meal_type, f.guests, f.prep_id, f.source_prep_id,
         planner.first_name AS planner,
         COALESCE((p.nutrition_per_portion->>'calories')::float8, r.calories / GREATEST(r.servings, 1)) AS calories,
         COALESCE((p.nutrition_per_portion->>'protein')::float8, r.protein / GREATEST(r.servings, 1)) AS protein,
         COALESCE((SELECT json_agg(json_build_object('id', mp.user_id, 'name', u.first_name, 'portions', mp.planned_portions) ORDER BY m.joined_at, mp.user_id)
                   FROM meal_plans mp JOIN users u ON u.id = mp.user_id LEFT JOIN household_members m ON m.user_id = mp.user_id
                   WHERE mp.family_meal_id = f.id), '[]') AS members,
         COALESCE((SELECT json_agg(json_build_object('id', hp.id, 'name', hp.name, 'portions', fp.portions) ORDER BY hp.id)
                   FROM family_meal_profiles fp JOIN household_profiles hp ON hp.id = fp.profile_id
                   WHERE fp.family_meal_id = f.id), '[]') AS profiles,
         (SELECT json_build_object('meal_plan_id', mp.id, 'portions', mp.planned_portions, 'consumed', mp.consumed_portions)
          FROM meal_plans mp WHERE mp.family_meal_id = f.id AND mp.user_id = $1) AS mine
  FROM family_meals f
  JOIN recipes r ON r.id = f.recipe_id
  LEFT JOIN meal_preps p ON p.id = COALESCE(f.prep_id,f.source_prep_id)
  LEFT JOIN users planner ON planner.id = f.created_by
  WHERE f.household_id = home_of($1)`;

const toMeal = (row: FamilyMeal): FamilyMeal => ({
  ...row,
  calories: Number(row.calories) || 0,
  protein: Number(row.protein) || 0,
  guests: Number(row.guests),
  members: row.members.map((m) => ({ ...m, portions: Number(m.portions) })),
  profiles: row.profiles.map((p) => ({ ...p, portions: Number(p.portions) })),
  mine: row.mine && { meal_plan_id: row.mine.meal_plan_id, portions: Number(row.mine.portions), consumed: Number(row.mine.consumed) },
});

/** Repas du foyer de la période (visibles par tous les membres, même ceux qui n'y mangent pas). */
export async function familyMeals(userId: number, start: string, end: string): Promise<FamilyMeal[]> {
  const { rows } = await query<FamilyMeal>(`${MEAL_SELECT} AND f.date BETWEEN $2 AND $3 ORDER BY f.date, f.id`, [userId, start, end]);
  return rows.map(toMeal);
}

export async function familyMealById(client: PoolClient, userId: number, id: number): Promise<FamilyMeal | null> {
  const { rows } = await client.query<FamilyMeal>(`${MEAL_SELECT} AND f.id = $2`, [userId, id]);
  return rows[0] ? toMeal(rows[0]) : null;
}

/** Verrouille un repas du foyer de l'utilisateur (deux membres ne le servent pas en même temps). */
async function lockMeal(client: PoolClient, userId: number, id: number) {
  const home = await homeFor(client, userId);
  const { rows } = await client.query<{ id: number; recipe_id: number; date: string; meal_type: string; guests: number; prep_id: number | null; source_prep_id:number|null; leftover_service_id:string|null }>(
    `SELECT id, recipe_id, to_char(date, 'YYYY-MM-DD') AS date, meal_type, guests, prep_id, source_prep_id, leftover_service_id
     FROM family_meals WHERE id = $1 AND household_id = $2 FOR UPDATE`, [id, home]
  );
  if (!rows[0]) throw notFound();
  return { home, meal: rows[0] };
}

/**
 * Prévoit une recette pour plusieurs convives. Chaque membre qui mange la retrouve dans son planning ;
 * le même identifiant de demande renvoyé après une coupure ne crée pas un second repas.
 */
export async function createFamilyMeal(client: PoolClient, userId: number, data: z.infer<typeof familyMealCreateSchema>) {
  const home = await homeFor(client, userId);
  if (data.home !== undefined && data.home !== home) throw new FamilyRefusal(409, "Le foyer a changé. Actualisez le planning.");
  const replay = async () => (await client.query<{ id: number }>(
    "SELECT id FROM family_meals WHERE created_by = $1 AND request_id = $2 AND household_id=$3", [userId, data.request_id, home]
  )).rows[0]?.id;
  const existing = await replay();
  if (existing) return { id: existing, created: false };

  const { rows: recipes } = await client.query<{ id: number; shared: boolean }>(
    "SELECT id, (is_public OR shared_household_id = $3) AS shared FROM recipes WHERE id = $1 AND (is_public OR created_by = $2 OR shared_household_id = $3) FOR SHARE",
    [data.recipe_id, userId, home]
  );
  if (!recipes[0]) throw new FamilyRefusal(404, "Recette introuvable");
  if (!recipes[0].shared) {
    throw new FamilyRefusal(409, "Cette recette est privée : partagez-la avec le foyer (Mes recettes) pour la prévoir à plusieurs.");
  }
  await checkDiners(client, home, data);

  const { rows } = await client.query<{ id: number }>(
    `INSERT INTO family_meals (household_id, created_by, recipe_id, date, meal_type, guests, request_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (created_by, request_id) WHERE request_id IS NOT NULL DO NOTHING RETURNING id`,
    [home, userId, data.recipe_id, data.date, data.meal_type, data.guests, data.request_id]
  );
  if (!rows[0]) {
    const id = await replay();
    if (!id) throw new FamilyRefusal(409, "Repas en cours d’enregistrement, rechargez.");
    return { id, created: false };
  }
  await saveDiners(client, rows[0].id, { id: rows[0].id, ...data }, data.recipe_id, data.date, data.meal_type);
  return { id: rows[0].id, created: true };
}

/** Change les convives tant que le repas n'est pas servi. */
export async function updateFamilyMeal(client: PoolClient, userId: number, data: z.infer<typeof familyMealUpdateSchema>) {
  const { home, meal } = await lockMeal(client, userId, data.id);
  if (meal.prep_id !== null) throw new FamilyRefusal(409, "Repas déjà servi : chacun peut corriger sa portion.");
  if (meal.source_prep_id) {
    const prep = await lockPrep(client,userId,meal.source_prep_id,todayInAppTimezone(),meal.id);
    if (!prep || totalPortions(data)>prep.available+1e-8) throw new FamilyRefusal(409,"Il ne reste pas assez de portions pour ces convives.");
  }
  await checkDiners(client, home, data);
  await saveDiners(client, meal.id, data, meal.recipe_id, meal.date, meal.meal_type);
}

/** Retire un repas pas encore servi (pour tous ses convives). */
export async function deleteFamilyMeal(client: PoolClient, userId: number, id: number) {
  const { meal } = await lockMeal(client, userId, id);
  if (meal.prep_id !== null) throw new FamilyRefusal(409, "Repas déjà servi : annulez d’abord le service.");
  await client.query("DELETE FROM family_meals WHERE id = $1", [id]);
}

/** Un convive se retire d'un repas pas encore servi ; un repas sans plus personne disparaît. */
export async function leaveFamilyMeal(client: PoolClient, userId: number, mealPlanId: number): Promise<boolean> {
  const { rows } = await client.query<{ family_meal_id: number }>(
    "SELECT family_meal_id FROM meal_plans WHERE id = $1 AND user_id = $2 AND family_meal_id IS NOT NULL", [mealPlanId, userId]
  );
  if (!rows[0]) return false;
  const { meal } = await lockMeal(client, userId, rows[0].family_meal_id);
  if (meal.prep_id !== null) throw new FamilyRefusal(409, "Repas du foyer déjà servi : indiquez plutôt 0 portion mangée.");
  await client.query("DELETE FROM meal_plans WHERE id = $1", [mealPlanId]);
  await client.query(
    `DELETE FROM family_meals f WHERE f.id = $1 AND f.guests = 0
       AND NOT EXISTS (SELECT 1 FROM meal_plans WHERE family_meal_id = f.id)
       AND NOT EXISTS (SELECT 1 FROM family_meal_profiles WHERE family_meal_id = f.id)`, [meal.id]
  );
  return true;
}

export interface ServeResult {
  status: 200 | 201;
  prepId: number;
  total: number;
  kept: number;
  pantry: { deducted: PantryChange[]; not_converted: string[] };
}

/**
 * « Repas servi » : le plat entier est retiré une seule fois du garde-manger, chaque membre qui mange
 * a sa portion dans son journal (il peut la corriger), et les portions en trop sont gardées comme plat
 * préparé. Le même identifiant de demande renvoyé après une coupure ne sert pas deux fois.
 */
export async function serveFamilyMeal(
  client: PoolClient, userId: number, data: Omit<z.infer<typeof familyMealServeSchema>, "today"> & { today: string },
  /** « J'ai mangé » d'un convive : un repas déjà servi entre-temps (autre membre au même moment) convient */
  alreadyServedOk = false
): Promise<ServeResult> {
  const { meal } = await lockMeal(client, userId, data.id);
  const { rows: diners } = await client.query<{ id: number; planned_portions: number; pantry_deducted: DeductionMap }>(
    "SELECT id, planned_portions, pantry_deducted FROM meal_plans WHERE family_meal_id = $1 ORDER BY id FOR UPDATE", [meal.id]
  );
  const { rows: kids } = await client.query<{ portions: number }>("SELECT portions FROM family_meal_profiles WHERE family_meal_id = $1", [meal.id]);
  const others = round2(kids.reduce((sum, k) => sum + Number(k.portions), 0) + Number(meal.guests));
  const total = totalPortions({ members: diners.map((d) => ({ id: d.id, portions: d.planned_portions })), profiles: [], guests: others });
  const empty = { deducted: [], not_converted: [] };

  const previous = (await client.query<{ id: number; portions: number }>(
    "SELECT id, portions FROM meal_preps WHERE user_id = $1 AND request_id = $2", [userId, data.request_id]
  )).rows[0];
  if (meal.prep_id !== null) {
    // Même demande renvoyée après une coupure : déjà servi par elle
    if (meal.leftover_service_id === data.request_id) return {status:200,prepId:meal.prep_id,total,kept:0,pantry:empty};
    if (!meal.source_prep_id && previous?.id === meal.prep_id) return { status: 200, prepId: meal.prep_id, total, kept: round2(Number(previous.portions) - total), pantry: empty };
    if (alreadyServedOk) return { status: 200, prepId: meal.prep_id, total, kept: 0, pantry: empty };
    throw new FamilyRefusal(409, "Ce repas a déjà été servi.");
  }
  if (previous) throw new FamilyRefusal(409, "Cette demande a déjà servi pour un autre repas : réessayez.");
  if (meal.date > data.today) throw new FamilyRefusal(400, `Ce repas est prévu le ${frDate(meal.date)} : indiquez-le une fois servi.`);
  const cooked = data.cooked ?? total;
  if (total <= EPSILON) throw new FamilyRefusal(409, "Ce repas n’a aucun convive.");
  if (cooked < total - EPSILON) throw new FamilyRefusal(400, `Le plat doit compter au moins les ${portionsText(total)} du repas.`);

  if (meal.source_prep_id) {
    const prep = await lockPrep(client,userId,meal.source_prep_id,data.today,meal.id);
    if (!prep || prep.storage!=="frais" || meal.date<prep.cooked_on || data.today>prep.use_by ||
        total>prep.available+1e-8 || Math.abs(cooked-total)>1e-8)
      throw new FamilyRefusal(409,"Ces restes ne suffisent plus ou leur date est dépassée. Vérifiez le planning.");
    await client.query(
      `UPDATE meal_plans SET prep_id=$2, consumed_portions=planned_portions, nutrition_per_portion=$3,
         ingredients_per_portion=$4 WHERE family_meal_id=$1`,
      [meal.id,prep.id,JSON.stringify(prep.nutrition_per_portion),JSON.stringify(prep.ingredients_per_portion)]);
    await client.query("UPDATE family_meals SET prep_id=$2, served_others=$3, leftover_service_id=$4 WHERE id=$1",
      [meal.id,prep.id,others,data.request_id]);
    return {status:201,prepId:prep.id,total,kept:0,pantry:empty};
  }

  const { rows: recipe } = await client.query<{ servings: number; nutrition: Record<string, number> }>(
    `SELECT servings, jsonb_build_object('calories', calories / GREATEST(servings, 1), 'protein', protein / GREATEST(servings, 1),
            'carbs', carbs / GREATEST(servings, 1), 'fat', fat / GREATEST(servings, 1)) AS nutrition FROM recipes WHERE id = $1`, [meal.recipe_id]
  );
  const servings = Math.max(Number(recipe[0].servings) || 1, 1);
  const { rows: ingredients } = await client.query<{ ingredient_id: number; quantity: number; unit: string | null }>(
    "SELECT ingredient_id, quantity, unit FROM recipe_ingredients WHERE recipe_id = $1 ORDER BY id", [meal.recipe_id]
  );
  const lines: PortionLine[] = ingredients.map((row) => ({ ingredient_id: row.ingredient_id, quantity: Number(row.quantity) / servings, unit: row.unit || "g" }));
  const nutrition = recipe[0].nutrition;

  // Profils sans compte et invités mangent tout de suite : leurs portions quittent le plat
  const { rows: inserted } = await client.query<{ id: number }>(
    `INSERT INTO meal_preps (user_id, recipe_id, request_id, cooked_on, portions, storage, use_by, nutrition_per_portion, ingredients_per_portion, departed_portions)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [userId, meal.recipe_id, data.request_id, meal.date, cooked, data.storage, limitFor(data.storage, meal.date),
      JSON.stringify(nutrition), JSON.stringify(lines), others]
  );
  const prepId = inserted[0].id;
  // Une ligne déjà déduite (repas ordinaire devenu familial) est d'abord remise en stock
  for (const diner of diners) await restorePantry(client, diner.pantry_deducted, userId);
  const notConverted: string[] = [];
  const { deducted, changes } = await deductPortions(client, userId, lines, cooked, meal.date, notConverted);
  await client.query("UPDATE meal_preps SET pantry_deducted = $1 WHERE id = $2", [JSON.stringify(deducted), prepId]);
  await client.query(
    `UPDATE meal_plans SET prep_id = $2, consumed_portions = planned_portions, nutrition_per_portion = $3,
       ingredients_per_portion = $4, pantry_deducted = '{}'::jsonb WHERE family_meal_id = $1`,
    [meal.id, prepId, JSON.stringify(nutrition), JSON.stringify(lines)]
  );
  await client.query("UPDATE family_meals SET prep_id = $2, served_others = $3 WHERE id = $1", [meal.id, prepId, others]);
  return { status: 201, prepId, total, kept: round2(cooked - total), pantry: { deducted: changes, not_converted: notConverted } };
}

/**
 * Annule le service (erreur de saisie) : les ingrédients reviennent au garde-manger et les portions
 * sortent des journaux. Impossible si une portion restante a déjà été prévue ailleurs ou jetée.
 */
export async function unserveFamilyMeal(client: PoolClient, userId: number, id: number, today: string) {
  const { meal } = await lockMeal(client, userId, id);
  // Déjà annulé (renvoi après une coupure, autre appareil) : rien à faire
  if (meal.prep_id === null) return { not_restored: [] as string[] };
  const prep = await lockPrep(client, userId, meal.prep_id, today);
  if (!prep) throw notFound();
  if (meal.source_prep_id) {
    await client.query("UPDATE meal_plans SET prep_id=NULL, consumed_portions=0, nutrition_per_portion=NULL, ingredients_per_portion=NULL WHERE family_meal_id=$1",[meal.id]);
    await client.query("UPDATE family_meals SET prep_id=NULL, served_others=NULL, leftover_service_id=NULL WHERE id=$1",[meal.id]);
    const restored = await lockPrep(client,userId,prep.id,today);
    if (!restored || restored.reserved > restored.remaining+1e-8)
      throw new FamilyRefusal(409,"Des portions sont déjà prises par un autre repas.");
    return {not_restored:[] as string[]};
  }
  const { rows } = await client.query(
    `SELECT 1 FROM meal_preps p WHERE p.id = $1 AND (p.discarded_portions > 0
       OR EXISTS (SELECT 1 FROM family_meals WHERE source_prep_id=p.id)
       OR EXISTS (SELECT 1 FROM meal_plans WHERE prep_id = p.id AND family_meal_id IS DISTINCT FROM $2))`, [meal.prep_id, meal.id]
  );
  if (rows.length) throw new FamilyRefusal(409, "Des portions de ce plat ont déjà été prévues ou jetées : le service ne peut plus être annulé.");
  // Un convive a supprimé son compte depuis le service : ses portions ont été mangées, elles ne reviennent pas au stock
  const { rows: gone } = await client.query(
    `SELECT 1 FROM meal_preps p JOIN family_meals f ON f.prep_id = p.id
     WHERE p.id = $1 AND p.departed_portions > COALESCE(f.served_others, p.departed_portions) + 0.001`, [meal.prep_id]
  );
  if (gone.length) throw new FamilyRefusal(409, "Un convive a supprimé son compte depuis le service : le service ne peut plus être annulé.");
  const notRestored = await restorePantry(client, prep.pantry_deducted, userId);
  await client.query(
    `UPDATE meal_plans SET prep_id = NULL, consumed_portions = 0, nutrition_per_portion = NULL, ingredients_per_portion = NULL,
       pantry_deducted = '{}'::jsonb WHERE family_meal_id = $1`, [meal.id]
  );
  await client.query("DELETE FROM meal_preps WHERE id = $1", [meal.prep_id]);
  await client.query("UPDATE family_meals SET served_others = NULL WHERE id = $1", [meal.id]);
  return { not_restored: notRestored };
}

/** Repas du foyer d'une ligne du planning (pour les routes du planning personnel) */
export async function familyOfPlan(client: PoolClient, mealPlanId: number, userId: number) {
  const { rows } = await client.query<{ family_meal_id: number | null; served: boolean }>(
    `SELECT mp.family_meal_id, f.prep_id IS NOT NULL AS served FROM meal_plans mp LEFT JOIN family_meals f ON f.id = mp.family_meal_id
     WHERE mp.id = $1 AND mp.user_id = $2`, [mealPlanId, userId]
  );
  return rows[0]?.family_meal_id ? { id: rows[0].family_meal_id, served: rows[0].served } : null;
}
