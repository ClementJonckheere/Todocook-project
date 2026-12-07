import { call, closeDb, createIngredient, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import * as pantry from "@/app/api/pantry/route";
import { newRequestId, requestFor } from "@/lib/request-id";

describeDb("garde-manger : un ajout renvoyé après une coupure n'est compté qu'une fois", () => {
  let user: TestUser;
  let other: TestUser;
  beforeAll(async () => { user = await createUser("ajout-unique"); other = await createUser("ajout-unique-autre"); });
  afterAll(closeDb);

  const add = (body: Record<string, unknown>, who = user) => call(pantry.POST, "/x", { method: "POST", token: who.token, body });
  const stock = async (ingredientId: number, who = user) =>
    (await query("SELECT quantity, unit FROM pantry_items WHERE user_id = $1 AND ingredient_id = $2", [who.id, ingredientId])).rows;

  it("500 g de muesli : renvoyés avec le même identifiant, le stock reste à 500 g", async () => {
    const muesli = await createIngredient({ name: "Muesli scanné", unit: "g" });
    const request_id = newRequestId();
    const first = await add({ ingredient_id: muesli.id, quantity: 500, unit: "g", request_id });
    expect(first.status).toBe(201);
    const again = await add({ ingredient_id: muesli.id, quantity: 500, unit: "g", request_id });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ replayed: true, item: { quantity: 500, unit: "g" } });
    expect(await stock(muesli.id)).toEqual([{ quantity: 500, unit: "g" }]);
    // Un nouveau paquet (autre identifiant) s'ajoute normalement
    await add({ ingredient_id: muesli.id, quantity: 500, unit: "g", request_id: newRequestId() });
    expect(await stock(muesli.id)).toEqual([{ quantity: 1000, unit: "g" }]);
  });

  it("deux envois simultanés : un seul ajout", async () => {
    const lait = await createIngredient({ name: "Lait simultané", unit: "ml" });
    const body = { ingredient_id: lait.id, quantity: 1000, unit: "ml", request_id: newRequestId() };
    const [a, b] = await Promise.all([add(body), add(body)]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(await stock(lait.id)).toEqual([{ quantity: 1000, unit: "ml" }]);
  });

  it("identifiant propre à chaque utilisateur ; libéré si l'ajout est refusé ; aliment retiré entre-temps", async () => {
    const oeufs = await createIngredient({ name: "Œufs identifiant", unit: "pièce" });
    const request_id = newRequestId();
    expect((await add({ ingredient_id: oeufs.id, quantity: 6, unit: "pièce", request_id })).status).toBe(201);
    expect((await add({ ingredient_id: oeufs.id, quantity: 6, unit: "pièce", request_id }, other)).status).toBe(201);

    // Refusé (unité incompatible) : rien n'est ajouté, le même identifiant peut resservir
    const refused = newRequestId();
    expect((await add({ ingredient_id: oeufs.id, quantity: 300, unit: "ml", request_id: refused })).status).toBe(409);
    expect((await add({ ingredient_id: oeufs.id, quantity: 6, unit: "pièce", request_id: refused })).status).toBe(201);
    expect(await stock(oeufs.id)).toEqual([{ quantity: 12, unit: "pièce" }]);

    // L'aliment a été retiré : le renvoi ne le recrée pas
    await query("DELETE FROM pantry_items WHERE user_id = $1 AND ingredient_id = $2", [user.id, oeufs.id]);
    expect((await add({ ingredient_id: oeufs.id, quantity: 6, unit: "pièce", request_id })).status).toBe(409);
    expect(await stock(oeufs.id)).toEqual([]);

    expect((await add({ ingredient_id: oeufs.id, quantity: 6, request_id: "pas-un-uuid" })).status).toBe(400);
  });
});

describe("requestFor", () => {
  it("même contenu : même identifiant ; contenu modifié : nouvel identifiant", () => {
    const first = requestFor(null, { quantity: 500 });
    expect(requestFor(first, { quantity: 500 })).toBe(first);
    expect(requestFor(first, { quantity: 1000 }).id).not.toBe(first.id);
  });
});
