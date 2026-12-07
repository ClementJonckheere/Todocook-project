import { call, closeDb, createIngredient, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import * as putAway from "@/app/api/shopping-list/put-away/route";
import * as checks from "@/app/api/shopping-list/checks/route";
import * as extras from "@/app/api/shopping-list/extras/route";
import * as extra from "@/app/api/shopping-list/extras/[id]/route";
import { putAwayCandidates, purchaseUnits } from "@/lib/put-away";
import { newRequestId } from "@/lib/shopping-extras";

describeDb("Ranger mes courses", () => {
  let user: TestUser;
  let other: TestUser;
  beforeAll(async () => { user = await createUser("ranger"); other = await createUser("ranger-autre"); });
  afterAll(closeDb);

  const WEEK = "2026-12-07";
  const store = (items: Record<string, unknown>[], who = user) =>
    call(putAway.POST, "/x", { method: "POST", token: who.token, body: { week: WEEK, items } });
  const check = (ingredient_id: number, unit: string, quantity: number) =>
    call(checks.PUT, "/x", { method: "PUT", token: user.token, body: { week: WEEK, ingredient_id, unit, quantity, checked: true } });
  const pantry = async (ingredientId: number, who = user) => (await query(
    `SELECT pi.storage, pi.quantity, pi.unit, to_char(pi.expires_at, 'YYYY-MM-DD') AS expires_at
     FROM pantry_items pi WHERE pi.user_id = $1 AND pi.ingredient_id = $2 ORDER BY pi.storage`, [who.id, ingredientId])).rows;
  const addExtra = async (body: Record<string, unknown>, checked = true) => {
    const created = await call(extras.POST, "/x", { method: "POST", token: user.token, body: { week: WEEK, ...body } });
    if (checked) await call(extra.PATCH, "/x", { method: "PATCH", token: user.token, params: { id: created.body.id }, body: { checked: true } });
    return created.body.id as number;
  };

  it("la liste demandait 180 g de riz, on a acheté 500 g : 500 g entrent au frais, avec la date", async () => {
    const riz = await createIngredient({ name: "Riz rangé", unit: "g" });
    await check(riz.id, "g", 180);
    const item = { source: "check", ingredient_id: riz.id, list_unit: "g", quantity: 500, unit: "g", expires_at: "2027-06-01", storage: "frais" };
    const request_id = newRequestId();
    const res = await call(putAway.POST, "/x", { method: "POST", token: user.token, body: { week: WEEK, items: [item], request_id } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ stored: [{ name: "Riz rangé", quantity: 500, unit: "g", storage: "frais" }], skipped: 0 });
    expect(await pantry(riz.id)).toEqual([{ storage: "frais", quantity: 500, unit: "g", expires_at: "2027-06-01" }]);
    // Rangé : la coche disparaît
    const saved = (await call(checks.GET, "/x", { token: user.token, query: { week: WEEK } })).body;
    expect(saved.some((c: { ingredient_id: number }) => c.ingredient_id === riz.id)).toBe(false);

    // Même demande renvoyée (coupure) : le résultat est redonné, rien n'est rangé deux fois
    const replay = await call(putAway.POST, "/x", { method: "POST", token: user.token, body: { week: WEEK, items: [item], request_id } });
    expect(replay.body).toMatchObject({ stored: [{ name: "Riz rangé", quantity: 500 }], replayed: true });
    // Sans identifiant, le renvoi est refusé : la coche n'existe plus
    expect((await store([item])).status).toBe(409);
    expect((await pantry(riz.id))[0].quantity).toBe(500);
  });

  it("achat partiel, puis deuxième achat de la même semaine", async () => {
    const riz = await createIngredient({ name: "Riz en deux fois", unit: "g" });
    // Il manque 180 g : on coche, on n'en a trouvé que 100 g
    await check(riz.id, "g", 180);
    const first = { source: "check", ingredient_id: riz.id, list_unit: "g", quantity: 100, unit: "g", storage: "frais" };
    expect((await call(putAway.POST, "/x", { method: "POST", token: user.token, body: { week: WEEK, items: [first], request_id: newRequestId() } })).status).toBe(200);
    // Plus de coche : les 80 g restants réapparaissent à acheter, décochés
    expect((await call(checks.GET, "/x", { token: user.token, query: { week: WEEK } })).body.some((c: { ingredient_id: number }) => c.ingredient_id === riz.id)).toBe(false);

    // Un repas ajouté : la liste demande 280 g ; nouvelle coche, nouveau rangement
    await check(riz.id, "g", 280);
    const second = { ...first, quantity: 500 };
    const res = await call(putAway.POST, "/x", { method: "POST", token: user.token, body: { week: WEEK, items: [second], request_id: newRequestId() } });
    expect(res.body).toEqual({ stored: [{ name: "Riz en deux fois", quantity: 500, unit: "g", storage: "frais" }], skipped: 0 });
    expect((await pantry(riz.id))[0].quantity).toBe(600);
  });

  it("deux envois simultanés de la même demande : rangée une seule fois", async () => {
    const pates = await createIngredient({ name: "Pâtes simultanées", unit: "g" });
    await check(pates.id, "g", 500);
    const body = { week: WEEK, request_id: newRequestId(), items: [{ source: "check", ingredient_id: pates.id, list_unit: "g", quantity: 500, unit: "g", storage: "frais" }] };
    const [a, b] = await Promise.all([1, 2].map(() => call(putAway.POST, "/x", { method: "POST", token: user.token, body })));
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.replayed, b.body.replayed].filter(Boolean)).toHaveLength(1);
    expect((await pantry(pates.id))[0].quantity).toBe(500);
  });

  it("article ajouté sans quantité : rangé dans l'unité choisie (pièce)", async () => {
    const oeufs = await createIngredient({ name: "Œufs sans quantité", unit: "pièce" });
    const id = await addExtra({ ingredient_id: oeufs.id });
    const listed = (await call(extras.GET, "/x", { token: user.token, query: { week: WEEK } })).body.find((e: { id: number }) => e.id === id);
    expect(listed).toMatchObject({ quantity: null, unit: null, ingredient_unit: "pièce" });
    await store([{ source: "extra", extra_id: id, quantity: 6, unit: "pièce", storage: "frais" }]);
    expect(await pantry(oeufs.id)).toEqual([{ storage: "frais", quantity: 6, unit: "pièce", expires_at: null }]);
  });

  it("article ajouté du catalogue, rangé au congélateur, dans une autre unité ; s'ajoute au stock existant", async () => {
    const poulet = await createIngredient({ name: "Poulet rangé", unit: "g" });
    const id = await addExtra({ ingredient_id: poulet.id, quantity: 400 });
    const res = await store([{ source: "extra", extra_id: id, quantity: 0.6, unit: "kg", storage: "congelateur" }]);
    expect(res.status).toBe(200);
    expect(await pantry(poulet.id)).toEqual([{ storage: "congelateur", quantity: 0.6, unit: "kg", expires_at: null }]);
    const listed = (await call(extras.GET, "/x", { token: user.token, query: { week: WEEK } })).body;
    expect(listed.find((e: { id: number }) => e.id === id)).toMatchObject({ checked: true, stored: true });

    // Un second achat rangé au congélateur s'ajoute, converti dans l'unité du stock
    const second = await addExtra({ ingredient_id: poulet.id, quantity: 200 });
    await store([{ source: "extra", extra_id: second, quantity: 200, unit: "g", storage: "congelateur" }]);
    expect((await pantry(poulet.id))[0]).toMatchObject({ quantity: 0.8, unit: "kg" });
  });

  it("tout ou rien : un article refusé n'en range aucun", async () => {
    const lait = await createIngredient({ name: "Lait rangé", unit: "ml" });
    await check(lait.id, "ml", 1000);
    const eponges = await addExtra({ name: "Éponges rangées" });
    const pasCoche = await addExtra({ ingredient_id: (await createIngredient({ name: "Beurre pas coché", unit: "g" })).id, quantity: 250 }, false);
    const laitItem = { source: "check", ingredient_id: lait.id, list_unit: "ml", quantity: 1, unit: "L", storage: "frais" };

    const texteLibre = await store([laitItem, { source: "extra", extra_id: eponges, quantity: 1, unit: "pièce", storage: "frais" }]);
    expect(texteLibre.status).toBe(400);
    expect(texteLibre.body.error).toMatch(/pas un aliment du catalogue/);
    expect((await store([laitItem, { source: "extra", extra_id: pasCoche, quantity: 250, unit: "g", storage: "frais" }])).status).toBe(409);
    const nonCoche = await store([{ ...laitItem, ingredient_id: (await createIngredient({ name: "Œufs non cochés", unit: "pièce" })).id, list_unit: "pièce" }]);
    expect(nonCoche.status).toBe(409);
    expect(await pantry(lait.id)).toEqual([]);

    expect((await store([laitItem])).status).toBe(200);
    expect(await pantry(lait.id)).toEqual([{ storage: "frais", quantity: 1, unit: "L", expires_at: null }]);
  });

  it("unité impossible à convertir dans le stock existant : refus explicite", async () => {
    const oeufs = await createIngredient({ name: "Œufs rangés", unit: "pièce" });
    await query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit, storage) VALUES ($1, $2, 0, 'pièce', 'frais') RETURNING id", [user.id, oeufs.id])
      .then(({ rows }) => query("INSERT INTO pantry_lots (pantry_item_id, quantity) VALUES ($1, 6)", [rows[0].id]));
    await check(oeufs.id, "pièce", 6);
    const res = await store([{ source: "check", ingredient_id: oeufs.id, list_unit: "pièce", quantity: 300, unit: "ml", storage: "frais" }]);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/déjà au frais en « pièce »/);
  });

  it("isolation, entrées invalides, sans session", async () => {
    const id = await addExtra({ ingredient_id: (await createIngredient({ name: "Pâtes à moi", unit: "g" })).id, quantity: 500 });
    expect((await store([{ source: "extra", extra_id: id, quantity: 500, unit: "g", storage: "frais" }], other)).status).toBe(404);
    expect((await store([])).status).toBe(400);
    expect((await store([{ source: "extra", extra_id: id, quantity: 0, unit: "g", storage: "frais" }])).status).toBe(400);
    expect((await store([{ source: "extra", extra_id: id, quantity: 5, unit: "g", storage: "cave" }])).status).toBe(400);
    expect((await store([{ source: "autre", extra_id: id, quantity: 5, unit: "g", storage: "frais" }])).status).toBe(400);
    expect((await call(putAway.POST, "/x", { method: "POST", body: { week: WEEK, items: [] } })).status).toBe(401);
  });
});

describe("putAwayCandidates", () => {
  const base = { week: "2026-12-07", name: "", quantity: null, unit: null, checked: true, stored: false, ingredient_unit: null };
  it("articles cochés pas encore rangés ; pas le texte libre ; quantité de la liste proposée", () => {
    // Lait : coché pour 300 ml, la liste en demande maintenant 500 : plus coché, pas proposé
    const items = [
      { id: 1, name: "Riz", unit: "g", to_buy: 180 },
      { id: 2, name: "Lait", unit: "ml", to_buy: 500 },
      { id: 3, name: "Sel", unit: "g", to_buy: 10 },
    ];
    const checks = [
      { ingredient_id: 1, unit: "g", quantity: 180 },
      { ingredient_id: 2, unit: "ml", quantity: 300 },
    ];
    const extras = [
      { ...base, id: 10, ingredient_id: 7, name: "Poulet", quantity: 400, unit: "g" },
      { ...base, id: 11, ingredient_id: null, name: "Éponges" },
      { ...base, id: 12, ingredient_id: 8, name: "Beurre", checked: false },
      { ...base, id: 13, ingredient_id: 9, name: "Café", stored: true },
      { ...base, id: 14, ingredient_id: 10, name: "Œufs", ingredient_unit: "pièce" },
    ];
    expect(putAwayCandidates(items, checks, extras).map(({ name, quantity, unit, ref }) => ({ name, quantity, unit, ref }))).toEqual([
      { name: "Riz", quantity: 180, unit: "g", ref: { source: "check", ingredient_id: 1, list_unit: "g" } },
      { name: "Poulet", quantity: 400, unit: "g", ref: { source: "extra", extra_id: 10 } },
      // Sans quantité : l'unité du catalogue, pas « g »
      { name: "Œufs", quantity: null, unit: "pièce", ref: { source: "extra", extra_id: 14 } },
    ]);
    expect(purchaseUnits("g")).toEqual(["g", "kg"]);
    expect(purchaseUnits("L")).toEqual(["L", "ml"]);
    expect(purchaseUnits("pièce")).toEqual(["pièce"]);
  });
});
