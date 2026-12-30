import { call, closeDb, createIngredient, createRecipe, createUser, describeDb, query, type TestUser } from "../support/api-harness";
import { requestContext } from "../support/next-headers";
import { getPool } from "@/lib/db";
import { hashToken, SESSION_COOKIE } from "@/lib/auth";
import { GET } from "@/app/api/household/events/route";
import * as recipes from "@/app/api/recipes/[id]/route";
import * as plans from "@/app/api/meal-plans/route";
import * as shopping from "@/app/api/shopping-list/route";
import * as homes from "@/app/api/household/route";

async function open(user?: TestUser, fakeHome = 0) {
  requestContext.headers = new Headers();
  requestContext.cookies = new Map(user ? [[SESSION_COOKIE, user.token]] : []);
  return GET(new Request("http://localhost/api/household/events?household_id=" + fakeHome));
}

async function listen(user: TestUser, home: number) {
  const response = await open(user, home + 1);
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  const reader = response.body!.getReader();
  const next = async () => new TextDecoder().decode((await reader.read()).value);
  expect(await next()).toBe(`data: ready ${user.id} ${home}\n\n`);
  return { next, close: () => reader.cancel() };
}

const homeOf = async (u: TestUser) => (await query("SELECT home_of($1) AS id", [u.id])).rows[0].id;
const change = async (u: TestUser, body: object) =>
  (await call(homes.POST, "/x", { token: u.token, method: "POST", body: { home: await homeOf(u), ...body } })).body;

describeDb("Flux du foyer", () => {
  afterAll(closeDb);
  it("refuse une session absente ou révoquée", async () => {
    expect((await open()).status).toBe(401);
    const user = await createUser("flux");
    await query("DELETE FROM sessions WHERE token_hash=$1", [hashToken(user.token)]);
    expect((await open(user)).status).toBe(401);
  });

  it("transmet uniquement les rubriques du foyer validées en base, puis coupe le membre retiré", async () => {
    const a = await createUser("a"), b = await createUser("b"), outsider = await createUser("x");
    const id = await homeOf(a);
    await change(b, { action: "join", token: (await change(a, { action: "invite" })).token });
    const first = await listen(a, id);
    const second = await listen(b, id);
    try {
      const client = await (await getPool()).connect();
      try {
        await client.query("BEGIN");
        await client.query("INSERT INTO shopping_lists(user_id,title) VALUES($1,'Annulé')", [a.id]);
        await client.query("ROLLBACK");
      } finally { client.release(); }
      await query("INSERT INTO shopping_lists(user_id,title) VALUES($1,'Autre famille')", [outsider.id]);
      await createRecipe(a, { name: "Recette privée" });
      const ingredient = await createIngredient();
      await query("INSERT INTO pantry_items(user_id,ingredient_id,quantity) VALUES($1,$2,100)", [a.id,ingredient.id]);
      expect(await first.next()).toBe("data: stock\n\n");
      expect(await second.next()).toBe("data: stock\n\n");
      await change(a, { action: "remove", id: b.id });
      expect(await second.next()).toBe("data: reset\n\n");
      expect(await second.next()).toBe("");
      expect(await first.next()).toContain("home");
      await query("INSERT INTO shopping_lists(user_id,title) VALUES($1,'Courses')", [a.id]);
      expect(await first.next()).toBe("data: lists\n\n");
    } finally { await first.close(); await second.close(); }
  }, 20000);

  it("actualise uniquement les courses pour une recette privée planifiée et modifiée", async () => {
    const author = await createUser("auteur"), member = await createUser("membre");
    await change(member, { action: "join", token: (await change(author, { action: "invite" })).token });
    const ingredient = await createIngredient();
    const recipe = await createRecipe(author, { servings: 1, ingredients: [ingredient] });
    const date = "2027-01-04";
    const list = async () => (await call(shopping.GET, "/x", {
      token: member.token, query: { startDate: date, endDate: date, today: date },
    })).body;
    await call(plans.POST, "/x", { token: author.token, method: "POST", body: { recipe_id: recipe.id, date } });
    expect(await list()).toMatchObject([{ to_buy: 100 }]);
    const stream = await listen(member, await homeOf(member));
    try {
      const params = { id: recipe.id };
      const edit = await call(recipes.PUT, "/x", { token: author.token, method: "PUT", params,
        body: { name: recipe.name, servings: 1, ingredients: [{ ingredient_id: ingredient.id, quantity: 300 }] },
      });
      expect(edit.status).toBe(200);
      expect(await stream.next()).toBe("data: shopping\n\n");
      expect(await list()).toMatchObject([{ to_buy: 300 }]);
      expect((await call(recipes.GET, "/x", { token: member.token, params })).status).toBe(404);
    } finally { await stream.close(); }
  });

  it("interrompt aussi une connexion ouverte avant la révocation de la session", async () => {
    const user = await createUser("session");
    const stream = await listen(user, await homeOf(user));
    try {
      await query("DELETE FROM sessions WHERE token_hash=$1", [hashToken(user.token)]);
      await query("INSERT INTO shopping_lists(user_id,title) VALUES($1,'Après révocation')", [user.id]);
      expect(await stream.next()).toBe("data: reset\n\n");
      expect(await stream.next()).toBe("");
    } finally { await stream.close(); }
  });

  it("propose un relais avant la limite de durée de la fonction", async () => {
    const user = await createUser("relais");
    process.env.KITCHEN_STREAM_SECONDS = "1";
    try {
      const stream = await listen(user, await homeOf(user));
      try {
        expect(await stream.next()).toBe("data: rotate\n\n");
      } finally { await stream.close(); }
    } finally { delete process.env.KITCHEN_STREAM_SECONDS; }
  }, 10000);

  it("signale une écoute qui ne reçoit pas les écritures (autre base, pool par transaction)", async () => {
    const user = await createUser("sourd");
    const url = new URL(process.env.DATABASE_URL!);
    url.pathname = "/postgres";
    process.env.DATABASE_LISTEN_URL = url.href;
    const error = jest.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const response = await open(user);
      const reader = response.body!.getReader();
      expect(new TextDecoder().decode((await reader.read()).value)).toBe("data: poll\n\n");
      expect((await reader.read()).done).toBe(true);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("DATABASE_LISTEN_URL"));
    } finally {
      delete process.env.DATABASE_LISTEN_URL;
      error.mockRestore();
    }
  }, 15000);
});

