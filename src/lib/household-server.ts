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
  base.extend({ action: z.literal("join"), token }),
  base.extend({ action: z.literal("rename"), name: z.string().trim().min(1).max(60) }),
  base.extend({ action: z.literal("invite") }),
  base.extend({ action: z.literal("revoke"), id }),
  base.extend({ action: z.literal("leave") }),
  base.extend({ action: z.literal("remove"), id }),
  base.extend({ action: z.literal("transfer"), id }),
  base.extend({ action: z.literal("permission"), id, allowed: z.boolean() }),
  base.extend({ action: z.literal("profile"), name: z.string().trim().min(1).max(40) }),
  base.extend({ action: z.literal("removeProfile"), id }),
  base.extend({ action: z.literal("dissolve") }),
]);

export class HouseholdError extends Error {
  constructor(message: string, readonly status = 409) { super(message); }
}
const changed = () => new HouseholdError("Le foyer a changé. Actualisez la page.");
const denied = () => new HouseholdError("Action réservée au propriétaire du foyer.", 403);
const invalid = () => new HouseholdError("Invitation expirée, déjà utilisée ou révoquée.", 410);

export async function readHome(db: PoolClient, user: number): Promise<Household> {
  const home = (await db.query(
    "SELECT h.id,h.name,m.role,m.can_invite FROM households h JOIN household_members m ON m.household_id=h.id WHERE m.user_id=$1", [user]
  )).rows[0];
  if (!home) throw changed();
  const members = await db.query(
    `SELECT m.user_id AS id, u.first_name AS name, m.role, m.can_invite
     FROM household_members m JOIN users u ON u.id=m.user_id
     WHERE m.household_id=$1 ORDER BY m.joined_at,m.user_id`, [home.id]);
  const profiles = await db.query("SELECT id,name FROM household_profiles WHERE household_id=$1 ORDER BY id", [home.id]);
  const invitations = home.role === "owner" || home.can_invite ? (await db.query(
    `SELECT id,expires_at FROM household_invitations WHERE household_id=$1 AND expires_at>now()
     AND ($2 OR creator_id=$3) ORDER BY id`, [home.id, home.role === "owner", user])).rows : [];
  return { id: home.id, name: home.name, members: members.rows, profiles: profiles.rows, invitations };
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

// Dans la transaction de suppression du compte, le plus ancien adulte prend la relève.
export async function beforeAccountDeletion(db: PoolClient, user: number) {
  const id = (await db.query("SELECT household_id FROM household_members WHERE user_id=$1", [user])).rows[0]?.household_id;
  if (!id) return;
  await lock(db, [id]);
  const home = await readHome(db, user);
  if (home.id !== id) throw changed();
  if (home.members.length === 1) await db.query("DELETE FROM households WHERE id=$1", [id]);
  else if (home.members.find(m => m.id === user)?.role === "owner") {
    await transfer(db, id, home.members.find(m => m.id !== user)!.id);
  }
  await db.query("DELETE FROM household_members WHERE user_id=$1", [user]);
}

async function invitation(db: PoolClient, value: string) {
  const row = (await db.query(
    `SELECT h.id,h.name FROM household_invitations i JOIN households h ON h.id=i.household_id
     WHERE i.token_hash=$1 AND i.expires_at>clock_timestamp()`, [hashToken(value)])).rows[0];
  if (!row) throw invalid();
  return row;
}

export async function changeHome(db: PoolClient, user: number, cmd: z.infer<typeof commandSchema>) {
  if (cmd.action === "preview") return { preview: await invitation(db, cmd.token) };
  const id = cmd.home;
  const destination = cmd.action === "join" ? await invitation(db, cmd.token) : null;
  await lock(db, destination ? [id, destination.id] : [id]);
  const home = await readHome(db, user);
  if (home.id !== id) throw changed();
  const actor = home.members.find(m => m.id === user)!;
  const owner = actor.role === "owner";

  if (cmd.action === "join") {
    if (destination.id === id) throw new HouseholdError("Vous faites déjà partie de ce foyer.");
    if (!owner || home.members.length > 1 || home.profiles.length) {
      throw new HouseholdError("Quittez d’abord votre foyer ou transférez sa propriété. Conservez ou retirez vos profils avant de changer de foyer.");
    }
    const used = await db.query(
      "DELETE FROM household_invitations WHERE household_id=$1 AND token_hash=$2 AND expires_at>clock_timestamp() RETURNING id",
      [destination.id, hashToken(cmd.token)]);
    if (!used.rowCount) throw invalid();
    await db.query("DELETE FROM households WHERE id=$1", [id]);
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
    await db.query("DELETE FROM household_invitations WHERE household_id=$1 AND expires_at<=now()", [id]);
    const secret = randomBytes(32).toString("base64url");
    const result = await db.query("INSERT INTO household_invitations(household_id,creator_id,token_hash) VALUES($1,$2,$3) RETURNING id", [id, user, hashToken(secret)]);
    return { token: secret, invitationId: result.rows[0].id };
  }
  if (cmd.action === "leave" || cmd.action === "remove") {
    if (cmd.action === "remove" && !owner) throw denied();
    const target = cmd.action === "leave" ? user : cmd.id;
    if (!home.members.some(m => m.id === target && m.role === "adult")) {
      throw new HouseholdError("Le propriétaire doit d’abord transférer son rôle.");
    }
    await db.query("DELETE FROM household_invitations WHERE household_id=$1 AND creator_id=$2", [id, target]);
    await db.query("DELETE FROM household_members WHERE household_id=$1 AND user_id=$2", [id, target]);
    await db.query("SELECT create_personal_household($1)", [target]);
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
      await db.query("INSERT INTO household_profiles(household_id,name) VALUES($1,$2)", [id, cmd.name]);
      break;
    case "removeProfile":
      if (!(await db.query("DELETE FROM household_profiles WHERE household_id=$1 AND id=$2", [id, cmd.id])).rowCount) throw changed();
      break;
    case "dissolve":
      await db.query("DELETE FROM households WHERE id=$1", [id]);
      for (const member of home.members) await db.query("SELECT create_personal_household($1)", [member.id]);
      break;
  }
  return {};
}
