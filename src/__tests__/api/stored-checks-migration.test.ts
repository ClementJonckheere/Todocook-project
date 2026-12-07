import { readFileSync } from "fs";
import path from "path";
import { call, closeDb, createIngredient, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import * as checks from "@/app/api/shopping-list/checks/route";
import * as putAway from "@/app/api/shopping-list/put-away/route";

describeDb("migration 022 : anciennes coches déjà rangées", () => {
  let user: TestUser;
  beforeAll(async () => { user = await createUser("coches-rangees"); });
  afterAll(closeDb);

  const WEEK = "2026-12-07";
  const list = async () => (await call(checks.GET, "/x", { token: user.token, query: { week: WEEK } })).body as { ingredient_id: number }[];

  it("retire les coches rangées avec l'ancienne version et garde celles encore à ranger", async () => {
    const riz = await createIngredient({ name: "Riz ancien achat partiel", unit: "g" });
    const lait = await createIngredient({ name: "Lait pas encore rangé", unit: "ml" });
    // Ancienne version : 180 g cochés, 120 g rangés ; la coche restait, marquée rangée
    await query(
      `INSERT INTO shopping_checks (user_id, week_start, ingredient_id, unit, quantity, stored_at) VALUES
       ($1, $2, $3, 'g', 180, NOW()), ($1, $2, $4, 'ml', 1000, NULL)`,
      [user.id, WEEK, riz.id, lait.id]
    );
    // Sans la migration, la coche rangée reparaît et le riz serait rangé une seconde fois
    expect((await list()).map((c) => c.ingredient_id).sort()).toEqual([riz.id, lait.id].sort());

    await query(readFileSync(path.join(process.cwd(), "migrations/022_drop_stored_checks.sql"), "utf8"));

    expect((await list()).map((c) => c.ingredient_id)).toEqual([lait.id]);
    const again = await call(putAway.POST, "/x", { method: "POST", token: user.token, body: {
      week: WEEK, items: [{ source: "check", ingredient_id: riz.id, list_unit: "g", quantity: 180, unit: "g", storage: "frais" }],
    } });
    expect(again.status).toBe(409);
    // L'achat en attente se range toujours
    const pending = await call(putAway.POST, "/x", { method: "POST", token: user.token, body: {
      week: WEEK, items: [{ source: "check", ingredient_id: lait.id, list_unit: "ml", quantity: 1000, unit: "ml", storage: "frais" }],
    } });
    expect(pending.status).toBe(200);
  });
});
