import { randomUUID } from "crypto";
import { call, closeDb, createIngredient, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import * as foodJournal from "@/app/api/food-journal/route";

describeDb("journal alimentaire et garde-manger", () => {
  let user: TestUser;
  beforeAll(async () => { user = await createUser("journal-stock"); });
  // closeDb : à la fin du dernier bloc, qui partage la même connexion

  const stock = async (ingredientId: number, owner = user) =>
    Number((await query("SELECT quantity FROM pantry_items WHERE user_id = $1 AND ingredient_id = $2", [owner.id, ingredientId])).rows[0]?.quantity);
  const addStock = (ingredientId: number, quantity: number, unit = "g", owner = user) =>
    query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit) VALUES ($1, $2, $3, $4)", [owner.id, ingredientId, quantity, unit]);
  const post = (body: object, owner = user) =>
    call(foodJournal.POST, "/x", { method: "POST", token: owner.token, body: { date: "2026-04-01", meal_type: "collation", entry_key: randomUUID(), ...body } });
  const patch = (body: object) => call(foodJournal.PATCH, "/x", { method: "PATCH", token: user.token, body: { meal_type: "collation", ...body } });

  it("retire l'aliment du garde-manger, recalcule à la modification et le remet à la suppression", async () => {
    const yaourt = await createIngredient();
    await addStock(yaourt.id, 500);
    const created = await post({ ingredient_id: yaourt.id, grams: 125, from_pantry: true });
    expect(created.status).toBe(201);
    expect(created.body.pantry.deducted).toEqual([{ name: yaourt.name, amount: 125, unit: "g" }]);
    expect(await stock(yaourt.id)).toBe(375);

    const listed = (await call(foodJournal.GET, "/x", { token: user.token, query: { date: "2026-04-01" } })).body;
    expect(listed.find((e: { id: number }) => e.id === created.body.id)).toMatchObject({ ingredient_id: yaourt.id, from_pantry: true });

    await patch({ id: created.body.id, grams: 250 });
    expect(await stock(yaourt.id)).toBe(250);
    await patch({ id: created.body.id, grams: 250, from_pantry: false }); // finalement pas pris chez soi
    expect(await stock(yaourt.id)).toBe(500);
    await patch({ id: created.body.id, grams: 100, from_pantry: true });
    expect(await stock(yaourt.id)).toBe(400);

    await call(foodJournal.DELETE, "/x", { method: "DELETE", token: user.token, query: { id: created.body.id } });
    expect(await stock(yaourt.id)).toBe(500);
  });

  it("sans from_pantry (anciens clients), rien n'est retiré ; un renvoi de la même saisie ne retire pas deux fois", async () => {
    const pomme = await createIngredient();
    await addStock(pomme.id, 1000);
    await post({ ingredient_id: pomme.id, grams: 150 });
    expect(await stock(pomme.id)).toBe(1000);

    const entry = { ingredient_id: pomme.id, grams: 150, from_pantry: true, entry_key: randomUUID() };
    expect((await post(entry)).status).toBe(201);
    expect((await post(entry)).status).toBe(200);
    expect(await stock(pomme.id)).toBe(850);
    // Renvoi de la même saisie « sans retrait » : refusé, le stock a déjà baissé
    expect((await post({ ...entry, from_pantry: false })).status).toBe(409);
    expect(await stock(pomme.id)).toBe(850);
  });

  it("ne descend pas sous zéro, convertit les unités et signale l'inconvertible", async () => {
    const chocolat = await createIngredient();
    await addStock(chocolat.id, 30);
    const res = await post({ ingredient_id: chocolat.id, grams: 50, from_pantry: true });
    expect(res.body.pantry.deducted[0].amount).toBe(30);
    expect(await stock(chocolat.id)).toBe(0);
    await call(foodJournal.DELETE, "/x", { method: "DELETE", token: user.token, query: { id: res.body.id } });
    expect(await stock(chocolat.id)).toBe(30); // seul ce qui avait été retiré est remis

    const riz = await createIngredient();
    await addStock(riz.id, 2, "kg");
    await post({ ingredient_id: riz.id, grams: 500, from_pantry: true });
    expect(await stock(riz.id)).toBe(1.5);

    const jus = await createIngredient({ barcode: `35${Date.now()}`.slice(0, 13) });
    await addStock(jus.id, 1000, "ml");
    const unconverted = await post({ ingredient_id: jus.id, grams: 200, from_pantry: true });
    expect(unconverted.body.pantry).toEqual({ deducted: [], not_converted: [jus.name] });
    expect(await stock(jus.id)).toBe(1000);
  });

  it("ne touche jamais au garde-manger d'un autre utilisateur", async () => {
    const other = await createUser("journal-stock-autre");
    const pain = await createIngredient();
    await addStock(pain.id, 400);
    const res = await post({ ingredient_id: pain.id, grams: 100, from_pantry: true }, other);
    expect(res.status).toBe(201);
    expect(res.body.pantry.deducted).toEqual([]);
    expect(await stock(pain.id)).toBe(400);
    // Supprimer la saisie d'autrui est sans effet
    await call(foodJournal.DELETE, "/x", { method: "DELETE", token: user.token, query: { id: res.body.id } });
    expect((await query("SELECT 1 FROM food_journal WHERE id = $1", [res.body.id])).rowCount).toBe(1);
  });
});

import * as recent from "@/app/api/food-journal/recent/route";

describeDb("aliments récents du journal", () => {
  afterAll(closeDb);
  it("renvoie les derniers aliments saisis, sans doublon, du plus récent au plus ancien, et seulement les siens", async () => {
    const user = await createUser("recents");
    const other = await createUser("recents-autre");
    const [pomme, pain, yaourt] = [await createIngredient(), await createIngredient(), await createIngredient()];
    const post = (owner: TestUser, ingredientId: number) => call(foodJournal.POST, "/x", {
      method: "POST", token: owner.token,
      body: { date: "2026-04-02", meal_type: "collation", grams: 100, ingredient_id: ingredientId, entry_key: randomUUID() },
    });
    await post(user, pomme.id);
    await post(user, pain.id);
    await post(user, pomme.id);
    await post(other, yaourt.id);
    const { body } = await call(recent.GET, "/x", { token: user.token });
    expect(body.map((food: { id: number }) => food.id)).toEqual([pomme.id, pain.id]);
    expect((await call(recent.GET, "/x", {})).status).toBe(401);
  });
});
