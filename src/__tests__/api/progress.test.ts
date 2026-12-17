import { randomUUID } from "crypto";
import { call, closeDb, createIngredient, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import * as progress from "@/app/api/progress/route";
import * as weights from "@/app/api/weights/route";
import * as foodJournal from "@/app/api/food-journal/route";

describeDb("Progression sur plusieurs semaines", () => {
  afterAll(closeDb);

  const weigh = (owner: TestUser, date: string, weight: unknown) =>
    call(weights.POST, "/x", { method: "POST", token: owner.token, body: { date, weight } });
  const get = (owner: TestUser, q: Record<string, string> = {}) => call(progress.GET, "/x", { token: owner.token, query: q });
  const addDays = (date: string, days: number) => {
    const d = new Date(`${date}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };

  it("enregistre une pesée par jour : la nouvelle saisie remplace la précédente", async () => {
    const user = await createUser("pesee");
    expect((await weigh(user, "2026-12-01", 80.04)).body).toEqual({ date: "2026-12-01", weight: 80 });
    expect((await weigh(user, "2026-12-01", 79.66)).body).toEqual({ date: "2026-12-01", weight: 79.7 });
    const { rows } = await query("SELECT weight FROM weight_logs WHERE user_id = $1", [user.id]);
    expect(rows).toEqual([{ weight: 79.7 }]);

    expect((await weigh(user, "2026-12-01", 12)).status).toBe(400);
    expect((await weigh(user, "2026-02-30", 70)).status).toBe(400);
    expect((await weigh(user, "2999-01-01", 70)).status).toBe(400);
    expect((await call(weights.POST, "/x", { method: "POST", body: { date: "2026-12-01", weight: 70 } })).status).toBe(401);

    expect((await call(weights.DELETE, "/x", { method: "DELETE", token: user.token, query: { date: "2026-12-01" } })).status).toBe(200);
    expect((await query("SELECT 1 FROM weight_logs WHERE user_id = $1", [user.id])).rowCount).toBe(0);
  });

  it("regroupe apports et pesées par semaine et estime le maintien", async () => {
    const user = await createUser("progression", { daily_calorie_goal: 2000 });
    await query("UPDATE users SET nutrition_goal = 'perte_poids' WHERE id = $1", [user.id]);
    const food = await createIngredient({ name: "Plat progression", calories: 100, protein: 5 });
    const today = "2026-12-17";
    // 28 jours à 2 000 kcal notés, poids qui baisse de 0,5 kg par semaine
    for (let i = 0; i < 28; i++) {
      await call(foodJournal.POST, "/x", {
        method: "POST", token: user.token,
        body: { entry_key: randomUUID(), date: addDays(today, -i), meal_type: "dejeuner", ingredient_id: food.id, grams: 2000 },
      });
    }
    for (let week = 0; week < 4; week++) await weigh(user, addDays(today, -7 * week), 78 + 0.5 * week);
    // Pesée d'un autre utilisateur : jamais mélangée
    await weigh(await createUser("autre"), today, 120);

    const res = await get(user, { today, weeks: "4" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      today, goal: "perte_poids", goals: { calories: 2000, protein: 60 },
      profile_weight: 70, latest_weight: { date: today, weight: 78 },
    });
    expect(res.body.weeks.map((w: { start: string; calories: number; logged_days: number }) => [w.start, w.calories, w.logged_days])).toEqual([
      ["2026-11-23", 2000, 7], ["2026-11-30", 2000, 7], ["2026-12-07", 2000, 7], ["2026-12-14", 2000, 4],
    ]);
    expect(res.body.weigh_ins).toHaveLength(4);
    expect(res.body.analysis).toMatchObject({
      status: "en_bonne_voie", trend: { kg_per_week: -0.5, count: 4 },
      intake: { calories: 2000, protein: 100, logged_days: 28 }, maintenance: 2550, suggested_calories: null,
    });
  });

  it("refuse une période invalide et exige une session", async () => {
    const user = await createUser("progression-erreurs");
    expect((await get(user, { weeks: "2" })).status).toBe(400);
    expect((await get(user, { today: "2026-13-01" })).status).toBe(400);
    expect((await call(progress.GET, "/x")).status).toBe(401);
    // Sans données : semaines vides, pas d'analyse
    const empty = await get(user, { today: "2026-12-17" });
    expect(empty.body.weeks).toHaveLength(8);
    expect(empty.body.analysis).toMatchObject({ trend: null, intake: null, maintenance: null });
    expect(empty.body.latest_weight).toBeNull();
  });
});
