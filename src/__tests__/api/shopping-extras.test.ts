import { call, closeDb, createIngredient, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import * as extras from "@/app/api/shopping-list/extras/route";
import * as extra from "@/app/api/shopping-list/extras/[id]/route";
import { newRequestId, readAddResponse } from "@/lib/shopping-extras";

describeDb("liste de courses : articles ajoutés à la main", () => {
  let user: TestUser;
  let other: TestUser;
  beforeAll(async () => { user = await createUser("courses-ajouts"); other = await createUser("courses-ajouts-autre"); });
  afterAll(closeDb);

  const WEEK = "2026-12-07"; // un lundi
  const add = (body: Record<string, unknown>, who = user) => call(extras.POST, "/x", { method: "POST", token: who.token, body: { week: WEEK, ...body } });
  const list = (week = WEEK, who = user) => call(extras.GET, "/x", { token: who.token, query: { week } });

  it("ingrédient du catalogue : nom et unité repris du catalogue ; ajouté deux fois, la quantité s'additionne", async () => {
    const riz = await createIngredient({ name: "Riz courses", unit: "g" });
    const first = await add({ ingredient_id: riz.id, quantity: 500 });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ week: WEEK, ingredient_id: riz.id, name: "Riz courses", quantity: 500, unit: "g", checked: false });

    const again = await add({ ingredient_id: riz.id, quantity: 250 });
    expect(again.body).toMatchObject({ id: first.body.id, quantity: 750 });
    expect((await list()).body.filter((e: { ingredient_id: number }) => e.ingredient_id === riz.id)).toHaveLength(1);

    // Une autre unité reste un article séparé
    const other = await add({ ingredient_id: riz.id, quantity: 2, unit: "paquet" });
    expect(other.body.id).not.toBe(first.body.id);
  });

  it("texte libre, avec ou sans quantité ; le même texte n'est pas dupliqué", async () => {
    const eponges = await add({ name: "  Éponges " });
    expect(eponges.status).toBe(201);
    expect(eponges.body).toMatchObject({ ingredient_id: null, name: "Éponges", quantity: null, unit: null });
    expect((await add({ name: "éponges" })).body.id).toBe(eponges.body.id);

    const lait = await add({ name: "Lait", quantity: 2, unit: "L" });
    expect(lait.body).toMatchObject({ name: "Lait", quantity: 2, unit: "L" });
    // Une unité sans quantité est ignorée
    expect((await add({ name: "Pain", unit: "g" })).body).toMatchObject({ quantity: null, unit: null });
  });

  it("coche, quantité, suppression ; un article coché n'absorbe plus un nouvel ajout", async () => {
    const pates = await add({ name: "Pâtes", quantity: 1, unit: "kg" });
    const checked = await call(extra.PATCH, "/x", { method: "PATCH", token: user.token, params: { id: pates.body.id }, body: { checked: true } });
    expect(checked.body).toMatchObject({ checked: true, quantity: 1 });
    // Déjà acheté : un nouvel ajout crée une nouvelle ligne
    expect((await add({ name: "Pâtes", quantity: 1, unit: "kg" })).body.id).not.toBe(pates.body.id);

    const qty = await call(extra.PATCH, "/x", { method: "PATCH", token: user.token, params: { id: pates.body.id }, body: { quantity: 3 } });
    expect(qty.body).toMatchObject({ checked: true, quantity: 3, unit: "kg" });
    const cleared = await call(extra.PATCH, "/x", { method: "PATCH", token: user.token, params: { id: pates.body.id }, body: { quantity: null } });
    expect(cleared.body).toMatchObject({ quantity: null, unit: null });

    expect((await call(extra.DELETE, "/x", { method: "DELETE", token: user.token, params: { id: pates.body.id } })).status).toBe(200);
    expect((await list()).body.find((e: { id: number }) => e.id === pates.body.id)).toBeUndefined();
  });

  it("modification de la quantité et de l'unité", async () => {
    const patch = (id: number, body: Record<string, unknown>) =>
      call(extra.PATCH, "/x", { method: "PATCH", token: user.token, params: { id }, body });
    const lait = await add({ name: "Lait demi-écrémé" });
    // Un article sans quantité en reçoit une, avec son unité
    expect((await patch(lait.body.id, { quantity: 2, unit: "L" })).body).toMatchObject({ quantity: 2, unit: "L" });
    // Quantité seule : l'unité est conservée
    expect((await patch(lait.body.id, { quantity: 1.5 })).body).toMatchObject({ quantity: 1.5, unit: "L" });
    // Unité retirée ("" ou null), quantité conservée
    expect((await patch(lait.body.id, { unit: "" })).body).toMatchObject({ quantity: 1.5, unit: null });
    expect((await patch(lait.body.id, { unit: "bouteille" })).body).toMatchObject({ quantity: 1.5, unit: "bouteille" });
    // Sans quantité, l'unité est ignorée
    expect((await patch(lait.body.id, { quantity: null, unit: "L" })).body).toMatchObject({ quantity: null, unit: null });
    expect((await patch(lait.body.id, { unit: "L" })).body).toMatchObject({ quantity: null, unit: null });
    // Entrées invalides
    expect((await patch(lait.body.id, { quantity: -1 })).status).toBe(400);
    expect((await patch(lait.body.id, { unit: "x".repeat(21) })).status).toBe(400);
  });

  it("rangés par semaine, et propres à chaque utilisateur", async () => {
    const next = await add({ name: "Café", week: "2026-12-14" });
    expect((await list()).body.find((e: { id: number }) => e.id === next.body.id)).toBeUndefined();
    expect((await list("2026-12-14")).body.map((e: { name: string }) => e.name)).toEqual(["Café"]);

    expect((await list(WEEK, other)).body).toEqual([]);
    const id = next.body.id;
    expect((await call(extra.PATCH, "/x", { method: "PATCH", token: other.token, params: { id }, body: { checked: true } })).status).toBe(404);
    expect((await call(extra.DELETE, "/x", { method: "DELETE", token: other.token, params: { id } })).status).toBe(404);
    expect((await query("SELECT checked FROM shopping_extras WHERE id = $1", [id])).rows[0].checked).toBe(false);
  });

  it("entrées invalides refusées", async () => {
    expect((await add({ week: "2026-12-08", name: "Mardi" })).status).toBe(400); // pas un lundi
    expect((await add({})).status).toBe(400); // ni ingrédient ni texte
    expect((await add({ name: "   " })).status).toBe(400);
    expect((await add({ name: "x".repeat(101) })).status).toBe(400);
    expect((await add({ name: "Riz", quantity: 0 })).status).toBe(400);
    expect((await add({ ingredient_id: 2147483000 })).status).toBe(400); // ingrédient inconnu
    expect((await list("demain")).status).toBe(400);
    expect((await call(extra.PATCH, "/x", { method: "PATCH", token: user.token, params: { id: 1 }, body: {} })).status).toBe(400);
  });

  it("le même ajout renvoyé après une coupure (même identifiant) n'est compté qu'une fois", async () => {
    const riz = await createIngredient({ name: "Riz renvoyé", unit: "g" });
    const request_id = newRequestId();
    const first = await add({ ingredient_id: riz.id, quantity: 500, request_id });
    expect(first.status).toBe(201);
    const again = await add({ ingredient_id: riz.id, quantity: 500, request_id });
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ id: first.body.id, quantity: 500 });

    // Un nouvel ajout (autre identifiant) s'additionne normalement
    expect((await add({ ingredient_id: riz.id, quantity: 250, request_id: newRequestId() })).body).toMatchObject({ id: first.body.id, quantity: 750 });
    // Le renvoi redonne l'article tel qu'il est maintenant, sans rien ajouter
    expect((await add({ ingredient_id: riz.id, quantity: 500, request_id })).body).toMatchObject({ quantity: 750 });
  });

  it("deux envois simultanés du même ajout : une seule fois", async () => {
    const farine = await createIngredient({ name: "Farine simultanée", unit: "g" });
    const request_id = newRequestId();
    const [a, b] = await Promise.all([
      add({ ingredient_id: farine.id, quantity: 300, request_id }),
      add({ ingredient_id: farine.id, quantity: 300, request_id }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    const rows = (await list()).body.filter((e: { ingredient_id: number }) => e.ingredient_id === farine.id);
    expect(rows).toEqual([expect.objectContaining({ quantity: 300 })]);
  });

  it("l'identifiant est propre à chaque utilisateur ; un ajout retiré entre-temps n'est pas recréé", async () => {
    const request_id = newRequestId();
    const mine = await add({ name: "Café renvoyé", request_id });
    const theirs = await add({ name: "Café renvoyé", request_id }, other);
    expect(theirs.status).toBe(201);
    expect(theirs.body.id).not.toBe(mine.body.id);

    await call(extra.DELETE, "/x", { method: "DELETE", token: user.token, params: { id: mine.body.id } });
    const replay = await add({ name: "Café renvoyé", request_id });
    expect(replay.status).toBe(409);
    expect((await list()).body.some((e: { name: string }) => e.name === "Café renvoyé")).toBe(false);

    expect((await add({ name: "Thé", request_id: "pas-un-uuid" })).status).toBe(400);
    const { rows } = await query("SELECT count(*)::int AS n FROM shopping_extra_requests WHERE request_id = $1", [request_id]);
    expect(rows[0].n).toBe(2);
  });
});

describe("readAddResponse", () => {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  it("enregistré, refusé ou à vérifier", async () => {
    expect(await readAddResponse(json(201, { id: 3, name: "Riz" }))).toMatchObject({ kind: "saved", extra: { id: 3 } });
    expect(await readAddResponse(json(400, { error: "Ingrédient introuvable" }))).toEqual({ kind: "refused", message: "Ingrédient introuvable" });
    expect(await readAddResponse(json(500, {}))).toEqual({ kind: "refused", message: "Ajout impossible." });
    // Passerelle en erreur ou réponse illisible : le serveur a pu enregistrer l'ajout
    expect(await readAddResponse(json(504, {}))).toEqual({ kind: "unsure" });
    expect(await readAddResponse(new Response("{tronq", { status: 201 }))).toEqual({ kind: "unsure" });
  });
  it("identifiants au format UUID v4, tous différents", () => {
    const ids = new Set(Array.from({ length: 50 }, newRequestId));
    expect(ids.size).toBe(50);
    for (const value of ids) expect(value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});
