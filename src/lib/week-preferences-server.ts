import { z } from "zod";
import type { PoolClient } from "pg";
import { getPool } from "./db";
import { defaults, neutral, criteria, participants, foodInfo, timeLimit, type Preferences } from "./week-preferences";
import type { Diners } from "./family-meal";
import { FamilyRefusal } from "./family-meals-server";

const list=z.string().max(400);
const tastes=z.object({
  likes:list,dislikes:list,exclude:list.refine(raw=>raw.split(/[,;\n]/).every(t=>!t.trim() || /[a-zÀ-ÿ0-9]/i.test(t)),"Vérifiez les exclusions."),
  diet:z.enum(["all","vegetarian","noMeat","noPork"]),
}).strict();
const target=z.int().min(0).max(14).nullable();
const id=z.int().positive().max(2147483647);
export const preferenceSchema=z.object({
  home:id,revision:z.int().nonnegative(),
  rules:z.object({minutes:z.array(z.int().min(0).max(720)).length(7),
    targets:z.object({meat:target,fish:target,vegetarian:target}).strict(),guests:tastes}).strict(),
  mine:tastes, profiles:z.array(z.object({id,tastes}).strict()).max(100),
}).strict();

export async function readPreferences(user:number,client?:PoolClient):Promise<Preferences> {
  const {rows:[row]}=await (client ?? await getPool()).query(
    `SELECT h.id AS home,h.week_revision AS revision,h.week_rules AS rules,
        (SELECT jsonb_object_agg(k,v) FROM (
          SELECT 'm'||user_id AS k,week_tastes AS v FROM household_members WHERE household_id=h.id
          UNION ALL SELECT 'p'||id,week_tastes FROM household_profiles WHERE household_id=h.id
        ) t) AS people
     FROM households h WHERE h.id=home_of($1)`,[user]);
  for (const key of Object.keys(row.people)) row.people[key] ??= neutral;
  return {...row,rules:row.rules ?? defaults};
}

export async function savePreferences(client:PoolClient,user:number,data:z.infer<typeof preferenceSchema>) {
  const result=await client.query(
    `UPDATE households SET week_rules=$1,week_revision=week_revision+1
     WHERE id=$2 AND id=home_of($3) AND week_revision=$4`,[data.rules,data.home,user,data.revision]);
  if (!result.rowCount) throw new FamilyRefusal(409,"Le foyer ou les préférences ont changé. Actualisez la semaine.");
  await client.query("UPDATE household_members SET week_tastes=$1 WHERE household_id=$2 AND user_id=$3",[data.mine,data.home,user]);
  for (const profile of data.profiles) {
    const changed=await client.query("UPDATE household_profiles SET week_tastes=$1 WHERE household_id=$2 AND id=$3",
      [profile.tastes,data.home,profile.id]);
    if (!changed.rowCount) throw new FamilyRefusal(409,"Profil indisponible. Actualisez la semaine.");
  }
  return readPreferences(user,client);
}

export async function verifyChoices(client:PoolClient,user:number,meals:(Diners & {recipe_id:number;prep_id?:number;date:string})[]) {
  const prefs=await readPreferences(user,client);
  const checks=meals.map(meal=>({meal,filter:criteria(participants(prefs,meal)),limit:timeLimit(prefs.rules,meal.date)}));
  if (!checks.some(c=>c.filter.strict || c.limit)) return;
  const {rows}=await client.query<{id:number;name:string;foods:string[];minutes:number|null}>(
    `SELECT r.id,r.name,r.prep_time+r.cook_time AS minutes,
       ARRAY(SELECT i.name FROM recipe_ingredients ri JOIN ingredients i ON i.id=ri.ingredient_id WHERE ri.recipe_id=r.id) AS foods
     FROM recipes r WHERE r.id=ANY($1::int[]) AND (r.is_public OR r.shared_household_id=$2) FOR SHARE`,
    [meals.map(m=>m.recipe_id),prefs.home]);
  for (const {meal,filter,limit} of checks) {
    const dish=rows.find(r=>r.id===meal.recipe_id);
    if (meal.prep_id ? filter.strict : (!dish || (limit && (!dish.minutes || dish.minutes>limit)) ||
        (filter.strict && (!dish.foods.length || !filter.allows(foodInfo(dish.name,dish.foods)))))) {
      throw new FamilyRefusal(409,"Un repas ne correspond plus aux restrictions ou au temps disponible. Actualisez la semaine.");
    }
  }
}
