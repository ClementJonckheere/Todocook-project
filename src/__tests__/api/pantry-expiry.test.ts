import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import * as pantry from "@/app/api/pantry/route";
import * as suggestions from "@/app/api/suggestions/route";

describeDb("dates de péremption du garde-manger", () => {
  let alice: TestUser;
  let bob: TestUser;
  beforeAll(async () => {
    alice = await createUser("peremption");
    bob = await createUser("peremption-bob");
  });
  afterAll(closeDb);

  const add = (user: TestUser, body: object) => call(pantry.POST, "/x", { method: "POST", token: user.token, body });
  const patch = (user: TestUser, body: object) => call(pantry.PATCH, "/x", { method: "PATCH", token: user.token, body });
  const item = async (user: TestUser, ingredientId: number) =>
    (await call(pantry.GET, "/x", { token: user.token })).body.find((row: { ingredient_id: number }) => row.ingredient_id === ingredientId);

  it("enregistre la date à l'ajout et garde la plus proche quand on regroupe", async () => {
    const lait = await createIngredient();
    expect((await add(alice, { ingredient_id: lait.id, quantity: 500, expires_at: "2026-05-20" })).status).toBe(201);
    expect(await item(alice, lait.id)).toMatchObject({ quantity: 500, expires_at: "2026-05-20" });
    await add(alice, { ingredient_id: lait.id, quantity: 500, expires_at: "2026-05-12" });
    await add(alice, { ingredient_id: lait.id, quantity: 500, expires_at: "2026-06-01" });
    await add(alice, { ingredient_id: lait.id, quantity: 100 }); // sans date : la date connue est conservée
    expect(await item(alice, lait.id)).toMatchObject({ quantity: 1600, expires_at: "2026-05-12" });
  });

  it("réapprovisionner un aliment épuisé remplace l'ancienne date", async () => {
    const yaourt = await createIngredient();
    await add(alice, { ingredient_id: yaourt.id, quantity: 4, expires_at: "2026-01-05" });
    await query("UPDATE pantry_items SET quantity = 0 WHERE user_id = $1 AND ingredient_id = $2", [alice.id, yaourt.id]);
    await add(alice, { ingredient_id: yaourt.id, quantity: 4, expires_at: "2026-02-10" });
    expect(await item(alice, yaourt.id)).toMatchObject({ quantity: 4, expires_at: "2026-02-10" });
  });

  it("modifie ou retire la date et la quantité ; refuse les valeurs invalides et les aliments d'autrui", async () => {
    const beurre = await createIngredient();
    await add(alice, { ingredient_id: beurre.id, quantity: 250 });
    const { id } = await item(alice, beurre.id);
    expect((await patch(alice, { id, expires_at: "2026-07-01" })).body).toMatchObject({ expires_at: "2026-07-01", quantity: 250 });
    expect((await patch(alice, { id, quantity: 125 })).body).toMatchObject({ expires_at: "2026-07-01", quantity: 125 });
    expect((await patch(alice, { id, expires_at: null })).body.expires_at).toBeNull();

    expect((await patch(alice, { id, expires_at: "2026-02-30" })).status).toBe(400);
    expect((await patch(alice, { id, quantity: -1 })).status).toBe(400);
    expect((await patch(alice, { id })).status).toBe(400);
    expect((await patch(bob, { id, expires_at: "2030-01-01" })).status).toBe(404);
    expect((await call(pantry.PATCH, "/x", { method: "PATCH", body: { id, expires_at: null } })).status).toBe(401);
    expect((await item(alice, beurre.id)).expires_at).toBeNull();
  });

  it("les suggestions mettent en avant les recettes qui utilisent des aliments à consommer bientôt", async () => {
    const user = await createUser("peremption-suggestions");
    const creme = await createIngredient(), oeufs = await createIngredient(), vieux = await createIngredient();
    const urgente = await createRecipe(user, { name: "Recette urgente", servings: 1, ingredients: [{ id: creme.id, quantity: 10 }] });
    const tranquille = await createRecipe(user, { name: "Recette tranquille", servings: 1, ingredients: [{ id: oeufs.id, quantity: 10 }] });
    const perimee = await createRecipe(user, { name: "Recette périmée", servings: 1, ingredients: [{ id: vieux.id, quantity: 10 }] });
    await add(user, { ingredient_id: creme.id, quantity: 100, expires_at: "2026-03-12" }); // dans 2 jours
    await add(user, { ingredient_id: oeufs.id, quantity: 100, expires_at: "2026-04-30" });
    await add(user, { ingredient_id: vieux.id, quantity: 100, expires_at: "2026-03-01" }); // déjà périmé

    const { body } = await call(suggestions.GET, "/x", { token: user.token, query: { today: "2026-03-10", maxMissing: "0" } });
    const mine = body.recipes.filter((r: { id: number }) => [urgente.id, tranquille.id, perimee.id].includes(r.id));
    expect(mine[0]).toMatchObject({ id: urgente.id, expiring_count: 1, expiring_ingredient_names: [creme.name] });
    expect(mine.find((r: { id: number }) => r.id === perimee.id).expiring_count).toBe(0);
    expect((await call(suggestions.GET, "/x", { token: user.token, query: { today: "demain" } })).status).toBe(400);
  });
});
