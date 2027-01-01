import * as pantry from "@/app/api/pantry/route";
import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query, randomUUID, type TestUser } from "../support/api-harness";
import * as waste from "@/app/api/waste/route";
import * as mealPreps from "@/app/api/meal-preps/route";
import * as mealPlans from "@/app/api/meal-plans/route";

describeDb("Gaspillage alimentaire", () => {
  afterAll(closeDb);

  const lots = async (itemId: number) =>
    (await query("SELECT quantity, to_char(expires_at, 'YYYY-MM-DD') AS expires_at FROM pantry_lots WHERE pantry_item_id = $1 ORDER BY expires_at NULLS LAST", [itemId]))
      .rows.map((l) => [Number(l.quantity), l.expires_at]);
  const throwAway = (user: TestUser, body: object) =>
    call(waste.POST, "/x", { method: "POST", token: user.token, body: { request_id: randomUUID(), today: "2026-12-17", ...body } });
  const analysis = async (user: TestUser, weeks?: number) =>
    (await call(waste.GET, "/x", { token: user.token, query: { today: "2026-12-17", ...(weeks ? { weeks: String(weeks) } : {}) } })).body;

  /** Lait : deux lots (300 g périmés le 15, 500 g au 30) ; 60 kcal pour 100 g */
  async function setup(label: string) {
    const user = await createUser(label);
    const lait = await createIngredient({ name: `Lait ${label}`, calories: 60 });
    const item = (await query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit) VALUES ($1, $2, 0, 'g') RETURNING id", [user.id, lait.id])).rows[0];
    await query("INSERT INTO pantry_lots (pantry_item_id, quantity, expires_at) VALUES ($1, 300, '2026-12-15'), ($1, 500, '2026-12-30')", [item.id]);
    return { user, lait, item };
  }

  const price = (user:TestUser,id:number,day="2026-12-01",cents=250) => query(
    `INSERT INTO grocery_receipts(household_id,shop,day,purchased_at,total,articles,lines)
      VALUES(home_of($1),'Test',$2,'10:10:10',$3,1,$4)`,
    [user.id,day,cents,JSON.stringify([{label:"Test",ingredient:id,amount:500,unit:"g",count:1,cents,food:true}])]);

  it("refuse la remise à zéro sur un stock modifié et distingue une correction des pertes",async()=>{
    const {user,item}=await setup("correction");
    const patch=(expected_quantity:number)=>call(pantry.PATCH,"/x",{method:"PATCH",token:user.token,
      body:{id:item.id,quantity:0,expected_quantity}});
    expect((await patch(600)).status).toBe(409);
    expect(await lots(item.id)).toHaveLength(2);
    expect((await patch(800)).status).toBe(200);
    expect(await lots(item.id)).toEqual([]);
    expect((await analysis(user)).totals.count).toBe(0);
  });

  it("regroupe les jours de perte du foyer avec un coût partiel et tient compte des annulations",async()=>{
    const {user,item,lait}=await setup("pertes");
    await throwAway(user,{pantry_item_id:item.id,quantity:100,today:"2026-12-16"});
    await price(user,lait.id);
    const second=await throwAway(user,{pantry_item_id:item.id,quantity:200});
    expect((await analysis(user)).repeated_losses).toMatchObject([{id:lait.id,days:2,cents:100,missing:1}]);
    expect((await analysis(await createUser("autre-pertes"))).repeated_losses).toEqual([]);
    await call(waste.DELETE,"/x",{method:"DELETE",token:user.token,query:{id:second.body.entry.id}});
    expect((await analysis(user)).repeated_losses).toEqual([]);
  });

  it("fige le coût du foyer au jour du geste, ignore les achats futurs et annule le montant",async()=>{
    const {user,lait,item}=await setup("waste-cost");
    await price(user,lait.id);
    await price(user,lait.id,"2026-12-18",500);
    const result=await throwAway(user,{pantry_item_id:item.id,quantity:200});
    await query("DELETE FROM grocery_receipts WHERE household_id=home_of($1)",[user.id]);
    expect((await analysis(user)).household_cost).toEqual({cents:100,priced:1,missing:0});
    expect((await analysis(await createUser("cost-other"))).household_cost.priced).toBe(0);
    await call(waste.DELETE,"/x",{method:"DELETE",token:user.token,query:{id:result.body.entry.id}});
    await throwAway(user,{pantry_item_id:item.id,quantity:100});
    expect((await analysis(user)).household_cost).toEqual({cents:0,priced:0,missing:1});
  });

  it("jette d'abord le lot périmé, une seule fois même renvoyé, et l'annulation remet le lot", async () => {
    const { user, lait, item } = await setup("waste");
    const requestId = randomUUID();
    const res = await throwAway(user, { request_id: requestId, pantry_item_id: item.id, quantity: 400 });
    expect(res.status).toBe(201);
    expect(res.body.entry).toMatchObject({ source: "garde-manger", reason: "perime", ingredient_id: lait.id, quantity: 400, unit: "g", grams: 400, calories: 240, date: "2026-12-17" });
    expect(await lots(item.id)).toEqual([[400, "2026-12-30"]]);

    const replay = await throwAway(user, { request_id: requestId, pantry_item_id: item.id, quantity: 400 });
    expect(replay.status).toBe(200);
    expect(replay.body.entry.id).toBe(res.body.entry.id);
    expect(await lots(item.id)).toEqual([[400, "2026-12-30"]]);

    // Plus que le stock : refusé ; motif choisi : gardé
    expect((await throwAway(user, { pantry_item_id: item.id, quantity: 401 })).status).toBe(409);
    const spoiled = await throwAway(user, { pantry_item_id: item.id, quantity: 100, reason: "abime" });
    expect(spoiled.body.entry.reason).toBe("abime");

    const undo = await call(waste.DELETE, "/x", { method: "DELETE", token: user.token, query: { id: String(res.body.entry.id) } });
    expect(undo.body).toEqual({ success: true, restored: true });
    expect(await lots(item.id)).toEqual([[300, "2026-12-15"], [400, "2026-12-30"]]);
    expect(Number((await query("SELECT quantity FROM pantry_items WHERE id = $1", [item.id])).rows[0].quantity)).toBe(700);
  });

  it("un identifiant déjà utilisé pour un autre aliment ou un autre plat est refusé, pas ignoré", async () => {
    const { user, item } = await setup("waste-target");
    const beurre = await createIngredient({ name: "Beurre waste-target" });
    const other = (await query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit) VALUES ($1, $2, 0, 'g') RETURNING id", [user.id, beurre.id])).rows[0];
    await query("INSERT INTO pantry_lots (pantry_item_id, quantity) VALUES ($1, 250)", [other.id]);
    const requestId = randomUUID();
    expect((await throwAway(user, { request_id: requestId, pantry_item_id: item.id, quantity: 100 })).status).toBe(201);
    expect((await throwAway(user, { request_id: requestId, pantry_item_id: other.id, quantity: 50 })).status).toBe(409);
    expect(await lots(other.id)).toEqual([[250, null]]);

    const riz = await createIngredient({ name: "Riz waste-target" });
    await price(user,riz.id);
    const recipe = await createRecipe(user, { servings: 2, ingredients: [{ id: riz.id, quantity: 200 }] });
    const plan = (await call(mealPlans.POST, "/x", { method: "POST", token: user.token, body: { recipe_id: recipe.id, date: "2026-12-14", meal_type: "diner", planned_portions: 2 } })).body;
    await call(mealPlans.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: plan.id, portions: 2 } });
    const prep = (await call(mealPreps.POST, "/x", { method: "POST", token: user.token, body: { request_id: randomUUID(), meal_plan_id: plan.id, portions: 5 } })).body.prep;
    const discard = await call(mealPreps.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: prep.id, action: "discard", portions: 1, today: "2026-12-15", request_id: requestId } });
    expect(discard.status).toBe(409);
    expect((await call(mealPreps.GET, "/x", { token: user.token, query: { today: "2026-12-15" } })).body[0]).toMatchObject({ id: prep.id, remaining: 3 });
  });

  it("annuler après un changement d'unité de l'article remet la quantité convertie", async () => {
    const { user, item } = await setup("waste-unit");
    const thrown = await throwAway(user, { pantry_item_id: item.id, quantity: 100, reason: "abime" });
    // L'article passe en kg (lots convertis), puis on annule le geste fait en grammes
    await query("UPDATE pantry_lots SET quantity = quantity / 1000 WHERE pantry_item_id = $1", [item.id]);
    await query("UPDATE pantry_items SET unit = 'kg' WHERE id = $1", [item.id]);
    const undo = await call(waste.DELETE, "/x", { method: "DELETE", token: user.token, query: { id: String(thrown.body.entry.id) } });
    expect(undo.body).toEqual({ success: true, restored: true });
    expect(await lots(item.id)).toEqual([[0.3, "2026-12-15"], [0.5, "2026-12-30"]]);
  });

  it("analyse : semaines, produits, motifs, part jetée, aliments à sauver", async () => {
    const { user, item } = await setup("waste-analysis");
    await throwAway(user, { pantry_item_id: item.id, quantity: 300 });
    await throwAway(user, { pantry_item_id: item.id, quantity: 100, reason: "trop", today: "2026-12-02" });
    const body = await analysis(user);
    expect(body.weeks_count).toBe(4);
    expect(body.totals).toEqual({ count: 2, grams: 400, calories: 240, unweighed: 0 });
    expect(body.weeks.map((w: { grams: number }) => w.grams)).toEqual([0, 100, 0, 300]);
    expect(body.foods).toHaveLength(1);
    expect(body.foods[0]).toMatchObject({ count: 2, grams: 400 });
    expect(body.reasons.map((r: { reason: string }) => r.reason).sort()).toEqual(["perime", "trop"]);
    expect(body.share).toBe(1);
    expect(body.recent.map((e: { quantity: number }) => e.quantity)).toEqual([300, 100]);
    // Le lot restant expire le 30 : rien à sauver ; un yaourt qui expire demain l'est
    expect(body.at_risk).toEqual([]);
    const yaourt = await createIngredient({ name: "Yaourt waste", unit: "pièce" });
    await query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit, expires_at) VALUES ($1, $2, 4, 'pièce', '2026-12-18')", [user.id, yaourt.id]);
    // Jambon à date limite dépassée : à jeter, pas à sauver
    const jambon = await createIngredient({ name: "Jambon waste" });
    await query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit, expires_at, date_type) VALUES ($1, $2, 100, 'g', '2026-12-16', 'dlc')", [user.id, jambon.id]);
    const again = await analysis(user, 12);
    expect(again.weeks_count).toBe(12);
    expect(again.at_risk).toEqual([expect.objectContaining({ name: "Yaourt waste", quantity: 4, expired: false })]);
    expect(again.tips[0]).toMatch(/^À sauver d’abord : yaourt waste\./);
    // Un lot à DLC dépassée ne cache pas les autres lots du même aliment : seuls ceux à sauver comptent
    const creme = await createIngredient({ name: "Crème waste" });
    const cremeItem = (await query("INSERT INTO pantry_items (user_id, ingredient_id, quantity, unit) VALUES ($1, $2, 0, 'g') RETURNING id", [user.id, creme.id])).rows[0];
    await query(
      "INSERT INTO pantry_lots (pantry_item_id, quantity, expires_at, date_type) VALUES ($1, 50, '2026-12-10', 'dlc'), ($1, 200, '2026-12-19', 'dlc'), ($1, 300, '2027-01-20', 'dlc')",
      [cremeItem.id]
    );
    expect((await analysis(user)).at_risk.map((r: { name: string; quantity: number; expires_at: string }) => [r.name, r.quantity, r.expires_at])).toEqual([
      ["Yaourt waste", 4, "2026-12-18"], ["Crème waste", 200, "2026-12-19"],
    ]);
    await query("DELETE FROM pantry_items WHERE id = $1", [cremeItem.id]);
    // Pièce sans poids connu : comptée, sans poids ni calories
    const thrown = await throwAway(user, { pantry_item_id: (await query("SELECT id FROM pantry_items WHERE ingredient_id = $1", [yaourt.id])).rows[0].id, quantity: 1 });
    expect(thrown.body.entry).toMatchObject({ grams: null, calories: null, reason: "autre" });
    expect((await analysis(user)).totals.unweighed).toBe(1);
    expect((await call(waste.GET, "/x", { token: user.token, query: { weeks: "2" } })).status).toBe(400);
  });

  it("compte les portions de plat jetées, et les rend à l'annulation", async () => {
    const user = await createUser("waste-prep");
    const riz = await createIngredient({ name: "Riz waste" });
    await price(user,riz.id);
    const recipe = await createRecipe(user, { servings: 2, ingredients: [{ id: riz.id, quantity: 200 }] });
    const plan = (await call(mealPlans.POST, "/x", { method: "POST", token: user.token, body: { recipe_id: recipe.id, date: "2026-12-14", meal_type: "diner", planned_portions: 2 } })).body;
    await call(mealPlans.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: plan.id, portions: 2 } });
    const prep = (await call(mealPreps.POST, "/x", { method: "POST", token: user.token, body: { request_id: randomUUID(), meal_plan_id: plan.id, portions: 5 } })).body.prep;

    // Date limite (17) dépassée le 18 : « Date dépassée » ; renvoi : une seule fois
    const requestId = randomUUID();
    const discard = { id: prep.id, action: "discard", today: "2026-12-18", request_id: requestId };
    expect((await call(mealPreps.PATCH, "/x", { method: "PATCH", token: user.token, body: discard })).status).toBe(200);
    expect((await call(mealPreps.PATCH, "/x", { method: "PATCH", token: user.token, body: discard })).status).toBe(200);
    const logs = (await query("SELECT id, source, reason, quantity, unit, grams, cost_cents FROM waste_logs WHERE user_id = $1", [user.id])).rows;
    expect(logs).toEqual([expect.objectContaining({ source: "plat", reason: "perime", quantity: 3, unit: "portion", grams: 300, cost_cents:150 })]);

    await call(waste.DELETE, "/x", { method: "DELETE", token: user.token, query: { id: String(logs[0].id) } });
    expect((await call(mealPreps.GET, "/x", { token: user.token })).body[0]).toMatchObject({ id: prep.id, remaining: 3 });

    // Annuler le plat efface aussi ce qui en a été jeté
    await call(mealPreps.PATCH, "/x", { method: "PATCH", token: user.token, body: { id: prep.id, action: "discard", portions: 1 } });
    await call(mealPreps.DELETE, "/x", { method: "DELETE", token: user.token, query: { id: String(prep.id) } });
    expect((await query("SELECT count(*)::int AS n FROM waste_logs WHERE user_id = $1", [user.id])).rows[0].n).toBe(0);
  });

  it("isolé par utilisateur et réservé aux connectés", async () => {
    const { item } = await setup("waste-owner");
    const other = await createUser("waste-other");
    expect((await throwAway(other, { pantry_item_id: item.id, quantity: 10 })).status).toBe(404);
    expect((await call(waste.GET, "/x", {})).status).toBe(401);
    expect((await call(waste.DELETE, "/x", { method: "DELETE", token: other.token, query: { id: "999999" } })).status).toBe(404);
  });
});
