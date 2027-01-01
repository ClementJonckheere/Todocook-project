import { setMailSenderForTests, type Mail } from "@/lib/mailer";
import { call, closeDb, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import { GET, POST } from "@/app/api/household/route";
import { DELETE } from "@/app/api/account/route";
import { getPool } from "@/lib/db";
import { changeHome, HouseholdError } from "@/lib/household-server";
import type { Household } from "@/lib/household";

const read = async (user: TestUser): Promise<Household> =>
  (await call(GET, "/x", { token: user.token })).body.home;
const post = (user: TestUser, home: number, action: string, args = {}) =>
  call(POST, "/x", { method: "POST", token: user.token, body: { home, action, ...args } });
const invite = async (owner: TestUser, user: TestUser) => {
  const id = (await read(owner)).id;
  const { token } = (await post(owner, id, "invite")).body;
  expect((await post(user, (await read(user)).id, "join", { token })).status).toBe(200);
  return id;
};

describeDb("Foyers", () => {
  afterAll(closeDb);
  it("réserve le lien envoyé au compte invité et ne révèle ni le jeton ni l’adresse aux membres",async()=>{
    const a=await createUser("ownerMail"), b=await createUser("guestMail"), c=await createUser("otherMail");
    const id=(await read(a)).id, solo=(await read(b)).id, other=(await read(c)).id;
    const mails:Mail[]=[];
    setMailSenderForTests(async mail=>{mails.push(mail);});
    try {
      expect((await post(a,id,"invite",{email:"invalide"})).status).toBe(400);
      expect((await post(a,id,"invite",{email:a.email})).status).toBe(409);
      const response=await post(a,id,"invite",{email:b.email.toUpperCase()});
      expect(response.body.delivery).toBe("sent");
      expect(response.body.token).toBeUndefined();
      expect(mails).toHaveLength(1);
      expect(mails[0].to).toBe(b.email.toLowerCase());
      const token=mails[0].text.match(/login#foyer=([A-Za-z0-9_-]{43})/)?.[1];
      expect(token).toBeTruthy();
      expect(JSON.stringify(await read(a))).not.toContain(mails[0].to);
      expect((await post(c,other,"preview",{token})).status).toBe(410);
      expect((await post(c,other,"join",{token})).status).toBe(410);
      expect((await post(b,solo,"preview",{token})).body.preview.id).toBe(id);
      expect((await post(b,solo,"join",{token})).status).toBe(200);
      expect((await post(b,id,"preview",{token})).status).toBe(410);
      expect((await post(b,id,"invite",{email:c.email})).status).toBe(403);
      expect(mails).toHaveLength(1);
    } finally {setMailSenderForTests(null);}
  });

  it("propose le même lien nominatif à copier si l’envoi échoue",async()=>{
    const a=await createUser("mailFallback"),b=await createUser("recipient");
    const id=(await read(a)).id;
    setMailSenderForTests(async()=>{throw Error("hors ligne");});
    try {
      const result=await post(a,id,"invite",{email:b.email});
      expect(result.body.delivery).toBe("unconfirmed");
      expect((await read(a)).invitations).toHaveLength(1);
      const {token}=result.body;
      expect((await post(a,id,"preview",{token})).status).toBe(410);
      expect((await post(b,(await read(b)).id,"join",{token})).status).toBe(200);
    } finally {setMailSenderForTests(null);}
  });

  it("crée des foyers distincts, masque les informations privées et consomme le lien une fois", async () => {
    const a = await createUser("Alice"), b = await createUser("Bob"), c = await createUser("Claire");
    const id = (await read(a)).id;
    const solo = (await read(b)).id;
    expect(solo).not.toBe(id);
    expect((await post(a, id, "rename", { name: "Les amis" })).status).toBe(200);
    const { token } = (await post(a, id, "invite")).body;
    expect(JSON.stringify(await read(a))).not.toContain(token);
    expect((await post(b, solo, "preview", { token })).body.preview).toEqual({ id, name: "Les amis" });
    expect((await read(b)).id).toBe(solo);
    expect((await post(b, solo, "join", { token })).status).toBe(200);
    const home = await read(b);
    expect(home.members).toHaveLength(2);
    expect(home.members[0]).toEqual({ name: "Alice", id: a.id, role: "owner", can_invite: false });
    expect((await post(c, (await read(c)).id, "join", { token })).status).toBe(410);
    expect((await post(b, id, "remove", { id: a.id })).status).toBe(403);
    expect((await post(b, id, "invite")).status).toBe(403);
    expect((await post(c, id, "rename", { name: "Autre" })).status).toBe(409);
    expect((await post(a, id, "transfer", { id: c.id })).status).toBe(409);
    expect((await read(a)).members[0].role).toBe("owner");
    expect((await post(a, id, "permission", { id: b.id, allowed: true })).status).toBe(200);
    const link = (await post(b, id, "invite")).body.token;
    await post(a, id, "permission", { id: b.id, allowed: false });
    expect((await post(c, (await read(c)).id, "join", { token: link })).status).toBe(410);
    expect((await post(a, id, "leave")).status).toBe(409);
    expect((await post(a, id, "transfer", { id: b.id })).status).toBe(200);
    expect((await post(a, id, "leave")).status).toBe(200);
    expect((await read(a)).id).not.toBe(id);
    expect((await read(b)).members[0].role).toBe("owner");
  });

  it("refuse les liens révoqués ou expirés et protège les profils sans compte", async () => {
    const a = await createUser("Alex"), b = await createUser("Blanche");
    const id = (await read(a)).id, other = (await read(b)).id;
    const first = (await post(a, id, "invite")).body;
    expect((await post(b, other, "revoke", { id: first.invitationId })).status).toBe(409);
    expect((await post(a, id, "revoke", { id: first.invitationId })).status).toBe(200);
    expect((await post(b, other, "join", { token: first.token })).status).toBe(410);
    const expired = (await post(a, id, "invite")).body;
    await query("UPDATE household_invitations SET expires_at=now()-interval '1 minute' WHERE id=$1", [expired.invitationId]);
    expect((await post(b, other, "join", { token: expired.token })).status).toBe(410);
    const child = (await post(b, other, "profile", { name: "Lou" })).body.home.profiles[0];
    const { token } = (await post(a, id, "invite")).body;
    expect((await post(b, other, "join", { token })).status).toBe(409);
    expect((await post(a, id, "removeProfile", { id: child.id })).status).toBe(409);
    await post(b, other, "removeProfile", { id: child.id });
    expect((await post(b, other, "join", { token })).status).toBe(200);
    expect((await post(b, id, "profile", { name: "Lou" })).status).toBe(403);
    expect((await post(a, id, "remove", { id: b.id })).status).toBe(200);
    expect((await read(b)).id).not.toBe(id);
    expect((await post(b, id, "rename", { name: "Ancien" })).status).toBe(409);
  });

  it("un seul adulte rejoint le foyer lors de deux acceptations simultanées", async () => {
    const a = await createUser("Alix"), b = await createUser("Basile"), c = await createUser("Chris");
    const id = (await read(a)).id;
    const { token } = (await post(a, id, "invite")).body;
    // Deux connexions distinctes, sans les en-têtes simulés partagés du harnais HTTP.
    const pool = await getPool();
    const join = async (user: TestUser, home: number) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await changeHome(client, user.id, { action: "join", home, token });
        await client.query("COMMIT");
        return 200;
      } catch (error) {
        await client.query("ROLLBACK");
        if (error instanceof HouseholdError) return error.status;
        throw error;
      } finally {
        client.release();
      }
    };
    const [left, right] = await Promise.all([read(b), read(c)]);
    const results = await Promise.all([join(b, left.id), join(c, right.id)]);
    expect(results.sort()).toEqual([200, 410]);
    expect((await read(a)).members).toHaveLength(2);
    expect((await read(b)).id).not.toBe((await read(c)).id);
  });

  it("transmet la propriété à la suppression du compte puis recrée des foyers individuels", async () => {
    const a = await createUser("Ana"), b = await createUser("Ben"), c = await createUser("Cam");
    const id = await invite(a, b);
    await invite(a, c);
    const result = await call(DELETE, "/x", { method: "DELETE", token: a.token, body: { password: a.password, confirmation: "SUPPRIMER" } });
    expect(result.status).toBe(200);
    expect((await read(b)).members[0]).toMatchObject({ id: b.id, role: "owner" });
    expect((await post(c, id, "dissolve")).status).toBe(403);
    expect((await post(b, id, "dissolve")).status).toBe(200);
    expect((await read(b)).id).not.toBe((await read(c)).id);
    expect((await read(c)).members[0].role).toBe("owner");
  });
});
