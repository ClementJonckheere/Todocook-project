import { call, closeDb, createIngredient, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import * as checks from "@/app/api/shopping-list/checks/route";
import { isItemChecked } from "@/lib/shopping-checks";

describeDb("liste de courses : coches enregistrées des ingrédients calculés", () => {
  let user: TestUser;
  let other: TestUser;
  beforeAll(async () => { user = await createUser("courses-coches"); other = await createUser("courses-coches-autre"); });
  afterAll(closeDb);

  const WEEK = "2026-12-07"; // un lundi
  const put = (body: Record<string, unknown>, who = user) =>
    call(checks.PUT, "/x", { method: "PUT", token: who.token, body: { week: WEEK, ...body } });
  const list = (week = WEEK, who = user) => call(checks.GET, "/x", { token: who.token, query: { week } });

  it("coche puis décoche : la coche est enregistrée pour la semaine, l'ingrédient et l'unité", async () => {
    const riz = await createIngredient({ name: "Riz coché", unit: "g" });
    const checked = await put({ ingredient_id: riz.id, unit: "g", quantity: 300, checked: true });
    expect(checked.status).toBe(200);
    expect((await list()).body).toEqual([{ ingredient_id: riz.id, unit: "g", quantity: 300, stored: false }]);

    // Recocher met à jour la quantité, sans doublon
    await put({ ingredient_id: riz.id, unit: "g", quantity: 450, checked: true });
    expect((await list()).body).toEqual([{ ingredient_id: riz.id, unit: "g", quantity: 450, stored: false }]);

    // Une autre unité du même ingrédient est une ligne distincte
    await put({ ingredient_id: riz.id, unit: "paquet", quantity: 1, checked: true });
    expect((await list()).body).toHaveLength(2);

    expect((await put({ ingredient_id: riz.id, unit: "g", quantity: 450, checked: false })).status).toBe(200);
    expect((await list()).body).toEqual([{ ingredient_id: riz.id, unit: "paquet", quantity: 1, stored: false }]);
    // Décocher ce qui ne l'est pas n'est pas une erreur
    expect((await put({ ingredient_id: riz.id, unit: "g", quantity: 450, checked: false })).status).toBe(200);
  });

  it("chaque semaine et chaque utilisateur a ses coches", async () => {
    const lait = await createIngredient({ name: "Lait coché", unit: "ml" });
    await put({ ingredient_id: lait.id, unit: "ml", quantity: 500, checked: true });
    expect((await list("2026-12-14")).body).toEqual([]);
    expect((await list(WEEK, other)).body).toEqual([]);
    // L'autre utilisateur ne décoche pas celle de l'utilisateur
    await put({ ingredient_id: lait.id, unit: "ml", quantity: 500, checked: false }, other);
    expect((await list()).body.some((c: { ingredient_id: number }) => c.ingredient_id === lait.id)).toBe(true);
  });

  it("supprimée avec l'ingrédient", async () => {
    const sel = await createIngredient({ name: "Sel coché", unit: "g" });
    await put({ ingredient_id: sel.id, unit: "g", quantity: 10, checked: true });
    await query("DELETE FROM ingredients WHERE id = $1", [sel.id]);
    expect((await list()).body.some((c: { ingredient_id: number }) => c.ingredient_id === sel.id)).toBe(false);
  });

  it("refuse les entrées invalides et les appels sans session", async () => {
    const huile = await createIngredient({ name: "Huile cochée", unit: "ml" });
    expect((await put({ ingredient_id: huile.id, unit: "ml", quantity: 10, checked: true, week: "2026-12-08" })).status).toBe(400);
    expect((await put({ ingredient_id: huile.id, unit: "", quantity: 10, checked: true })).status).toBe(400);
    expect((await put({ ingredient_id: huile.id, unit: "ml", quantity: -1, checked: true })).status).toBe(400);
    expect((await put({ ingredient_id: huile.id, unit: "ml", quantity: 10, checked: "oui" })).status).toBe(400);
    expect((await put({ ingredient_id: 999999999, unit: "ml", quantity: 10, checked: true })).status).toBe(400);
    expect((await call(checks.GET, "/x", { token: user.token, query: { week: "pas-une-date" } })).status).toBe(400);
    expect((await call(checks.GET, "/x", { query: { week: WEEK } })).status).toBe(401);
  });
});

describe("isItemChecked", () => {
  const check = { ingredient_id: 1, unit: "g", quantity: 200 };
  it("cochée tant que la liste n'en demande pas davantage", () => {
    expect(isItemChecked({ id: 1, unit: "g", to_buy: 200 }, [check])).toBe(true);
    expect(isItemChecked({ id: 1, unit: "g", to_buy: 150 }, [check])).toBe(true);
    expect(isItemChecked({ id: 1, unit: "g", to_buy: 350 }, [check])).toBe(false);
    expect(isItemChecked({ id: 1, unit: "kg", to_buy: 1 }, [check])).toBe(false);
    expect(isItemChecked({ id: 2, unit: "g", to_buy: 1 }, [check])).toBe(false);
  });
});
