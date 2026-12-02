import { randomUUID } from "crypto";
import { call, closeDb, createIngredient, createUser, describeDb, type TestUser } from "../support/api-harness";
import { appTimezone, DEFAULT_TIMEZONE, todayInAppTimezone } from "@/lib/timezone";
import * as dailyLogs from "@/app/api/daily-logs/route";
import * as foodJournal from "@/app/api/food-journal/route";

describe("fuseau horaire de l'application", () => {
  const previous = process.env.APP_TIMEZONE;
  afterEach(() => { process.env.APP_TIMEZONE = previous; });

  it("calcule la date du jour dans le fuseau de l'application, et non en UTC", () => {
    delete process.env.APP_TIMEZONE;
    // 23 h 30 UTC le 14 juin = 1 h 30 le 15 juin à Paris
    expect(todayInAppTimezone(new Date("2026-06-14T23:30:00Z"))).toBe("2026-06-15");
    process.env.APP_TIMEZONE = "America/Montreal";
    expect(todayInAppTimezone(new Date("2026-06-15T02:00:00Z"))).toBe("2026-06-14");
  });

  it("ignore un fuseau invalide", () => {
    process.env.APP_TIMEZONE = "Mars/Olympus";
    const warn = jest.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(appTimezone()).toBe(DEFAULT_TIMEZONE);
    warn.mockRestore();
  });
});

describeDb("totaux sur plusieurs jours (/api/daily-logs)", () => {
  let user: TestUser;
  beforeAll(async () => {
    user = await createUser("fuseau");
    const pain = await createIngredient({ calories: 250 });
    for (const date of ["2026-03-01", "2026-03-07", "2026-03-08"]) {
      await call(foodJournal.POST, "/x", { method: "POST", token: user.token, body: { date, meal_type: "collation", grams: 100, ingredient_id: pain.id, entry_key: randomUUID() } });
    }
  });
  afterAll(closeDb);

  const range = async (query: Record<string, string>) =>
    (await call(dailyLogs.GET, "/x", { token: user.token, query })).body.map((row: { date: string }) => row.date);

  it("utilise la date du jour envoyée par le client comme fin de la fenêtre", async () => {
    expect(await range({ days: "7", end: "2026-03-08" })).toEqual(["2026-03-08", "2026-03-07"]);
    expect(await range({ days: "7", end: "2026-03-07" })).toEqual(["2026-03-07", "2026-03-01"]);
    expect(await range({ days: "1", end: "2026-03-08" })).toEqual(["2026-03-08"]);
  });

  it("borne le nombre de jours et refuse une date invalide", async () => {
    expect(await range({ days: "0", end: "2026-03-08" })).toEqual(["2026-03-08"]); // ramené à 1
    expect(await range({ days: "abc", end: "2026-03-30" })).toEqual(["2026-03-08", "2026-03-07", "2026-03-01"]); // 30 par défaut
    expect((await call(dailyLogs.GET, "/x", { token: user.token, query: { end: "2026-02-30" } })).status).toBe(400);
    expect((await call(dailyLogs.GET, "/x", { token: user.token, query: { date: "hier" } })).status).toBe(400);
  });
});
