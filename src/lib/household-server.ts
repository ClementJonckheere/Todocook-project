import { randomBytes } from "crypto";
import type { PoolClient } from "pg";
import { z } from "zod";
import { hashToken } from "./auth";
import type { Household } from "./household";

const id = z.int().positive().max(2147483647);
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const base = z.object({ home: id });
export const commandSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), token }),
  base.extend({ action: z.literal("shareRecipe"), id, shared: z.boolean() }),
  base.extend({ action: z.literal("restore"), id }),
  base.extend({ action: z.literal("join"), token }),
  base.extend({ action: z.literal("rename"), name: z.string().trim().min(1).max(60) }),
  base.extend({ action: z.literal("invite"), email: z.string().trim().max(254).email().toLowerCase().optional() }),
  base.extend({ action: z.literal("revoke"), id }),
  base.extend({ action: z.literal("leave") }),
  base.extend({ action: z.literal("remove"), id }),
  base.extend({ action: z.literal("transfer"), id }),
  base.extend({ action: z.literal("permission"), id, allowed: z.boolean() }),
  base.extend({ action: z.literal("profile"), name: z.string().trim().min(1).max(40), portions: z.number().positive().max(10).optional() }),
  base.extend({ action: z.literal("profilePortions"), id, portions: z.number().positive().max(10) }),
  base.extend({ action: z.literal("removeProfile"), id }),
  base.extend({ action: z.literal("dissolve") }),
]);

export class HouseholdError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}
const changed = () => new HouseholdError("Le foyer a changé. Actualisez la page.");
const denied = () => new HouseholdError("Action réservée au propriétaire du foyer.", 403);
const invalid = () => new HouseholdError("Invitation indisponible. Vérifiez le compte utilisé et la validité du lien.", 410);

export async function readHome(db: PoolClient, user: number): Promise<Household> {
  const home = (await db.query(
    "SELECT h.id,h.name,m.role,m.can_invite FROM households h JOIN household_members m ON m.household_id=h.id WHERE m.user_id=$1", [user]
  )).rows[0];
  if (!home) throw changed();
  const members = await db.query(
    `SELECT m.user_id AS id, u.first_name AS name, m.role, m.can_invite
     FROM household_members m JOIN users u ON u.id=m.user_id
     WHERE m.household_id=$1 ORDER BY m.joined_at,m.user_id`, [home.id]);
  const profiles = await db.query("SELECT id,name,portions FROM household_profiles WHERE household_id=$1 ORDER BY id", [home.id]);
  const invitations = home.role === "owner" || home.can_invite ? (await db.query(
    `SELECT id,expires_at FROM household_invitations WHERE household_id=$1 AND expires_at>now()
     AND ($2 OR creator_id=$3) ORDER BY id`, [home.id, home.role === "owner", user])).rows : [];
  const archives = await db.query("SELECT id,name FROM households WHERE archived_for=$1 ORDER BY id DESC", [user]);
  return { id: home.id, name: home.name, archives: archives.rows, members: members.rows, profiles: profiles.rows, invitations };
}

// Toujours verrouiller les deux foyers dans le même ordre avant de revérifier les droits.
async function lock(db: PoolClient, ids: number[]) {
  await db.query("SELECT id FROM households WHERE id=ANY($1) ORDER BY id FOR UPDATE", [ids]);
}

async function transfer(db: PoolClient, home: number, target: number) {
  await db.query("UPDATE household_members SET role='adult',can_invite=false WHERE household_id=$1 AND role='owner'", [home]);
  const result = await db.query("UPDATE household_members SET role='owner',can_invite=false WHERE household_id=$1 AND user_id=$2", [home, target]);
  if (!result.rowCount) throw changed();
  await db.query("DELETE FROM household_invitations WHERE household_id=$1", [home]);
}

async function freezeOtherPlans(db: PoolClient, user: number, home: number, recipe?: number) {
  // Les repas du foyer gardent une copie de la recette de l'auteur qui part ou arrête le partage.
  await db.query(
    `SELECT freeze_family_meals(r.id,$2) FROM recipes r
     WHERE r.shared_household_id=$2 AND r.created_by=$1 AND ($3::int IS NULL OR r.id=$3)`, [user, home, recipe ?? null]);
  // Départ dans les deux sens (auteur ou convive), ou arrêt du partage d'une seule recette.
  await db.query(
    `SELECT freeze_family_plans(r.id,m.user_id)
     FROM recipes r JOIN household_members m ON m.household_id=r.shared_household_id
     WHERE r.shared_household_id=$2 AND r.created_by<>m.user_id
       AND (r.created_by=$1 OR m.user_id=$1) AND ($3::int IS NULL OR r.id=$3)`, [user, home, recipe ?? null]);
}

// Un départ, une suppression de compte ou de profil peut retirer le dernier convive.
// Le service conserve son historique, même si les participants ont tous quitté le foyer.
async function removeEmptyMeals(db: PoolClient, home: number) {
  await db.query(
    `DELETE FROM family_meals f WHERE household_id=$1 AND prep_id IS NULL AND guests=0
       AND NOT EXISTS (SELECT 1 FROM meal_plans WHERE family_meal_id=f.id)
       AND NOT EXISTS (SELECT 1 FROM family_meal_profiles WHERE family_meal_id=f.id)`, [home]);
}

// Changer de foyer n'emporte ni les achats communs ni les recettes des autres.
async function detach(db: PoolClient, user: number, home: number) {
  await freezeOtherPlans(db, user, home);
  // Repas du foyer : retiré de ceux pas encore servis, ceux déjà servis restent à son journal.
  await db.query(
    `DELETE FROM meal_plans mp USING family_meals f
     WHERE mp.family_meal_id=f.id AND f.household_id=$2 AND mp.user_id=$1 AND f.prep_id IS NULL`, [user, home]);
  await db.query(
    `UPDATE meal_plans mp SET family_meal_id=NULL FROM family_meals f
     WHERE mp.family_meal_id=f.id AND f.household_id=$2 AND mp.user_id=$1`, [user, home]);
  await removeEmptyMeals(db, home);
  await db.query("DELETE FROM household_members WHERE user_id=$1 AND household_id=$2", [user, home]);
  await db.query("DELETE FROM household_invitations WHERE creator_id=$1", [user]);
  await db.query("UPDATE recipes SET shared_household_id=NULL WHERE created_by=$1 AND shared_household_id=$2", [user, home]);
  await db.query("DELETE FROM pantry_moves WHERE user_id=$1", [user]);
  await db.query("DELETE FROM shopping_put_away_requests WHERE user_id=$1", [user]);
}

async function restore(db: PoolClient, user: number, archive: number) {
  const claimed = await db.query("UPDATE households SET archived_for=NULL WHERE id=$1 AND archived_for=$2", [archive, user]);
  if (!claimed.rowCount) throw changed();
  await db.query("INSERT INTO household_members(user_id,household_id,role) VALUES($1,$2,'owner')", [user, archive]);
}

async function leave(db: PoolClient, user: number, home: number) {
  await detach(db, user, home);
  // Les anciens repas restent au calendrier personnel, sans réserver les achats du foyer quitté.
  await db.query("UPDATE meal_plans SET household_id=NULL WHERE user_id=$1 AND household_id=$2", [user, home]);
  await db.query("UPDATE food_journal SET household_id=NULL WHERE user_id=$1 AND household_id=$2", [user, home]);
  const archive = (await db.query("SELECT id FROM households WHERE archived_for=$1 ORDER BY id DESC LIMIT 1", [user])).rows[0];
  if (archive) await restore(db, user, archive.id);
  else await db.query("SELECT create_personal_household($1)", [user]);
}

// Dans la transaction de suppression du compte, le plus ancien adulte prend la relève.
export async function beforeAccountDeletion(db: PoolClient, user: number) {
  const id = (await db.query("SELECT household_id FROM household_members WHERE user_id=$1", [user])).rows[0]?.household_id;
  if (!id) return;
  await lock(db, [id]);
  const home = await readHome(db, user);
  if (home.id !== id) throw changed();
  // Le retrait du journal ne rend pas les portions déjà mangées à la famille.
  await db.query(`UPDATE meal_preps p SET departed_portions=departed_portions+e.n
    FROM (SELECT prep_id, SUM(consumed_portions) n FROM meal_plans WHERE user_id=$1 AND prep_id IS NOT NULL GROUP BY prep_id) e
    WHERE p.id=e.prep_id`, [user]);
  await db.query("DELETE FROM meal_plans WHERE user_id=$1 AND family_meal_id IS NOT NULL AND prep_id IS NULL", [user]);
  await removeEmptyMeals(db, id);
  if (home.members.length === 1) await db.query("DELETE FROM households WHERE id=$1", [id]);
  else if (home.members.find(m => m.id === user)?.role === "owner") {
    await transfer(db, id, home.members.find(m => m.id !== user)!.id);
  }
  await db.query("DELETE FROM household_members WHERE user_id=$1", [user]);
}

// Les liens libres existants restent valides. Une invitation nominative associe
// le jeton à l’adresse du compte sans inscrire cette adresse dans le lien ou la table.
function invitationHash(value: string, email?: string) {
  return hashToken(email ? value + ":" + email.trim().toLowerCase() : value);
}

async function invitation(db: PoolClient, value: string, user: number) {
  const account = (await db.query("SELECT email FROM users WHERE id=$1", [user])).rows[0];
  if (!account) throw invalid();
  const row = (await db.query(
    `SELECT h.id,h.name,i.token_hash FROM household_invitations i JOIN households h ON h.id=i.household_id
     WHERE i.token_hash IN ($1,$2) AND i.expires_at>clock_timestamp()`,
    [invitationHash(value), invitationHash(value, account.email)])).rows[0];
  if (!row) throw invalid();
  return row;
}

export async function changeHome(db: PoolClient, user: number, cmd: z.infer<typeof commandSchema>) {
  if (cmd.action === "preview") {
    const { id, name } = await invitation(db, cmd.token, user);
    return { preview: { id, name } };
  }
  const id = cmd.home;
  const destination = cmd.action === "join" ? await invitation(db, cmd.token, user) : null;
  await lock(db, destination ? [id, destination.id] : [id]);
  const home = await readHome(db, user);
  if (home.id !== id) throw changed();
  const actor = home.members.find(m => m.id === user)!;
  const owner = actor.role === "owner";

  if (cmd.action === "shareRecipe") {
    if (!cmd.shared) await freezeOtherPlans(db, user, id, cmd.id);
    const saved = await db.query(
      "UPDATE recipes SET shared_household_id=$3 WHERE id=$1 AND created_by=$2 AND NOT is_public",
      [cmd.id, user, cmd.shared ? id : null]);
    if (!saved.rowCount) throw new HouseholdError("Recette privée introuvable.", 404);
    return {};
  }
  if (cmd.action === "join" || cmd.action === "restore") {
    if (destination?.id === id) throw new HouseholdError("Vous faites déjà partie de ce foyer.");
    if (!owner || home.members.length > 1 || home.profiles.length) {
      throw new HouseholdError("Quittez d’abord votre foyer ou transférez sa propriété. Conservez ou retirez vos profils avant de changer de foyer.");
    }
    await detach(db, user, id);
    await db.query("UPDATE households SET archived_for=$1 WHERE id=$2", [user, id]);
    if (cmd.action === "restore") {
      await restore(db, user, cmd.id);
      return {};
    }
    const used = await db.query(
      "DELETE FROM household_invitations WHERE household_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp() RETURNING id",
      [destination.id, destination.token_hash]);
    if (!used.rowCount) throw invalid();
    await db.query("INSERT INTO household_members(user_id,household_id,role) VALUES($1,$2,'adult')", [user, destination.id]);
    return {};
  }
  if (cmd.action === "invite" || cmd.action === "revoke") {
    if (!owner && !actor.can_invite) throw denied();
    if (cmd.action === "revoke") {
      const result = await db.query("DELETE FROM household_invitations WHERE household_id=$1 AND id=$2 AND ($3 OR creator_id=$4)", [id, cmd.id, owner, user]);
      if (!result.rowCount) throw changed();
      return {};
    }
    if (cmd.email && (await db.query(
      "SELECT 1 FROM household_members m JOIN users u ON u.id=m.user_id WHERE m.household_id=$1 AND lower(u.email)=$2",
      [id,cmd.email])).rowCount) throw new HouseholdError("Cette personne est déjà membre du foyer.");
    await db.query("DELETE FROM household_invitations WHERE household_id=$1 AND expires_at<=now()", [id]);
    const secret = randomBytes(32).toString("base64url");
    const result = await db.query("INSERT INTO household_invitations(household_id,creator_id,token_hash) VALUES($1,$2,$3) RETURNING id", [id, user, invitationHash(secret, cmd.email)]);
    return { token: secret, invitationId: result.rows[0].id };
  }
  if (cmd.action === "leave" || cmd.action === "remove") {
    if (cmd.action === "remove" && !owner) throw denied();
    const target = cmd.action === "leave" ? user : cmd.id;
    if (!home.members.some(m => m.id === target && m.role === "adult")) {
      throw new HouseholdError("Le propriétaire doit d’abord transférer son rôle.");
    }
    await leave(db, target, id);
    return {};
  }
  if (!owner) throw denied();
  switch (cmd.action) {
    case "rename":
      await db.query("UPDATE households SET name=$2 WHERE id=$1", [id, cmd.name]);
      break;
    case "transfer":
      if (cmd.id === user) throw changed();
      await transfer(db, id, cmd.id);
      break;
    case "permission":
      if (!(await db.query("UPDATE household_members SET can_invite=$3 WHERE household_id=$1 AND user_id=$2 AND role='adult'", [id, cmd.id, cmd.allowed])).rowCount) throw changed();
      if (!cmd.allowed) await db.query("DELETE FROM household_invitations WHERE household_id=$1 AND creator_id=$2", [id, cmd.id]);
      break;
    case "profile":
      await db.query("INSERT INTO household_profiles(household_id,name,portions) VALUES($1,$2,$3)", [id, cmd.name, cmd.portions ?? 1]);
      break;
    case "profilePortions":
      if (!(await db.query("UPDATE household_profiles SET portions=$3 WHERE household_id=$1 AND id=$2", [id, cmd.id, cmd.portions])).rowCount) throw changed();
      break;
    case "removeProfile":
      if (!(await db.query("DELETE FROM household_profiles WHERE household_id=$1 AND id=$2", [id, cmd.id])).rowCount) throw changed();
      await removeEmptyMeals(db, id);
      break;
    case "dissolve":
      for (const member of home.members) if (member.id !== user) await leave(db, member.id, id);
      await db.query("DELETE FROM household_profiles WHERE household_id=$1", [id]);
      await removeEmptyMeals(db, id);
      await db.query("DELETE FROM household_invitations WHERE household_id=$1", [id]);
      await db.query("UPDATE recipes SET shared_household_id=NULL WHERE shared_household_id=$1", [id]);
      await db.query("UPDATE households SET name='Mon foyer' WHERE id=$1", [id]);
      break;
  }
  return {};
}
