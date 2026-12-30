/**
 * Test d'intégration des migrations : exécuté seulement si TEST_DATABASE_URL pointe vers une base
 * Postgres jetable (c'est le cas dans la CI). La base est entièrement vidée.
 */
import { Pool } from "pg";
import { listMigrationFiles, migrate } from "@/lib/migrate";

const url = process.env.TEST_DATABASE_URL;
const describeDb = url ? describe : describe.skip;

describe("listMigrationFiles", () => {
  it("returns numbered SQL files in order", () => {
    const files = listMigrationFiles();
    expect(files.length).toBeGreaterThan(0);
    expect([...files].sort()).toEqual(files);
    files.forEach((file) => expect(file).toMatch(/^\d{3}_[\w-]+\.sql$/));
  });
});

describeDb("migrate (Postgres)", () => {
  const pool = new Pool({ connectionString: url });

  beforeAll(async () => {
    await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  });
  afterAll(() => pool.end());

  it("applies every migration once, then nothing", async () => {
    expect(await migrate(pool)).toHaveLength(listMigrationFiles().length);
    expect(await migrate(pool)).toEqual([]);
  });

  it("stores dates as DATE and exposes consumed totals", async () => {
    const { rows } = await pool.query(
      `SELECT table_name, data_type FROM information_schema.columns
       WHERE column_name = 'date' AND table_name IN ('meal_plans', 'food_journal')`
    );
    expect(rows.map((row) => row.data_type)).toEqual(["date", "date"]);

    const user = await pool.query("INSERT INTO users(email, first_name, last_name) VALUES ('t@t.fr','T','T') RETURNING id");
    const ingredient = await pool.query("INSERT INTO ingredients(name, calories, protein, carbs, fat) VALUES ('Riz', 130, 2.7, 28, 0.3) RETURNING id");
    await pool.query(
      `INSERT INTO food_journal(user_id, entry_key, date, meal_type, ingredient_id, name, grams, calories_100g, protein_100g, carbs_100g, fat_100g)
       VALUES ($1, gen_random_uuid(), '2026-01-15', 'diner', $2, 'Riz', 200, 130, 2.7, 28, 0.3)`,
      [user.rows[0].id, ingredient.rows[0].id]
    );
    const totals = await pool.query("SELECT date::text, calories FROM consumed_daily_totals WHERE user_id = $1", [user.rows[0].id]);
    expect(totals.rows).toEqual([{ date: "2026-01-15", calories: 260 }]);
  });
});

describeDb("migration 005 (valeurs nutritionnelles des recettes de référence)", () => {
  const pool = new Pool({ connectionString: url });
  const migration005 = listMigrationFiles().find((file) => file.startsWith("005_"))!;
  afterAll(() => pool.end());

  it("convertit les recettes de référence en totaux et corrige les repas déjà consommés", async () => {
    const fs = await import("fs");
    const path = await import("path");
    const { MIGRATIONS_DIR } = await import("@/lib/migrate");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const user = await client.query("INSERT INTO users(email, first_name, last_name) VALUES ('m5@t.fr','M','5') RETURNING id");
      const ref = await client.query(
        "INSERT INTO recipes(name, servings, calories, protein, carbs, fat) VALUES ('Gratin', 6, 320, 8, 35, 18) RETURNING id"
      );
      const solo = await client.query(
        "INSERT INTO recipes(name, servings, calories, protein, carbs, fat) VALUES ('Toast', 1, 350, 14, 28, 22) RETURNING id"
      );
      const mine = await client.query(
        "INSERT INTO recipes(name, servings, calories, protein, carbs, fat, created_by) VALUES ('Perso', 4, 1200, 40, 100, 50, $1) RETURNING id",
        [user.rows[0].id]
      );
      // Repas consommé avec la valeur erronée figée : 320 / 6
      await client.query(
        `INSERT INTO meal_plans(user_id, recipe_id, date, consumed_portions, nutrition_per_portion)
         VALUES ($1, $2, '2026-01-01', 1, jsonb_build_object('calories', 320.0 / 6, 'protein', 8.0 / 6, 'carbs', 35.0 / 6, 'fat', 18.0 / 6))`,
        [user.rows[0].id, ref.rows[0].id]
      );

      await client.query(fs.readFileSync(path.join(MIGRATIONS_DIR, migration005), "utf8"));

      const recipes = await client.query("SELECT name, calories, protein FROM recipes WHERE id = ANY($1) ORDER BY name", [
        [ref.rows[0].id, solo.rows[0].id, mine.rows[0].id],
      ]);
      expect(recipes.rows).toEqual([
        { name: "Gratin", calories: 1920, protein: 48 }, // 6 portions x 320 kcal
        { name: "Perso", calories: 1200, protein: 40 }, // recette d'utilisateur : inchangée
        { name: "Toast", calories: 350, protein: 14 }, // une seule portion : inchangée
      ]);
      const meal = await client.query("SELECT nutrition_per_portion->>'calories' AS kcal FROM meal_plans WHERE recipe_id = $1", [ref.rows[0].id]);
      expect(Number(meal.rows[0].kcal)).toBeCloseTo(320);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});

describeDb("migration 006 (recettes de référence recalculées depuis leurs ingrédients)", () => {
  const pool = new Pool({ connectionString: url });
  const migration006 = listMigrationFiles().find((file) => file.startsWith("006_"))!;
  afterAll(() => pool.end());

  it("donne exactement le même résultat que computeRecipeNutrition, toutes conversions comprises", async () => {
    const fs = await import("fs");
    const path = await import("path");
    const { MIGRATIONS_DIR } = await import("@/lib/migrate");
    const { computeRecipeNutrition } = await import("@/lib/recipe-nutrition");
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const ing = async (name: string, unit: string, kcal: number, prot: number, carbs: number, fat: number, barcode: string | null = null) =>
        (await client.query(
          "INSERT INTO ingredients(name, unit, calories, protein, carbs, fat, barcode) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *",
          [name, unit, kcal, prot, carbs, fat, barcode]
        )).rows[0];
      const riz = await ing("Riz test", "g", 130, 2.7, 28, 0.3);
      const oeuf = await ing("Oeuf", "pièce", 155, 13, 1.1, 11);
      const huile = await ing("Huile d'olive", "ml", 884, 0, 0, 100);
      const lait = await ing("Lait", "ml", 42, 3.4, 5, 1);
      const marque = await ing("Céréales marque", "g", 380, 8, 80, 2, "3000000000001");
      const lines = [
        { ingredient: riz, quantity: 0.25, unit: "kg" },
        { ingredient: oeuf, quantity: 3, unit: "pièce" },
        { ingredient: huile, quantity: 15, unit: "ml" },
        { ingredient: lait, quantity: 200, unit: "ml" },
        { ingredient: marque, quantity: 40, unit: "g" },
      ];
      const ref = await client.query(
        "INSERT INTO recipes(name, servings, calories, protein, carbs, fat) VALUES ('Réf', 4, 1, 1, 1, 1) RETURNING id"
      );
      // Recette de référence non convertible (produit de marque en « pièce ») : doit rester intacte
      const odd = await client.query(
        "INSERT INTO recipes(name, servings, calories, protein, carbs, fat) VALUES ('Bizarre', 1, 999, 9, 9, 9) RETURNING id"
      );
      const user = await client.query("INSERT INTO users(email, first_name, last_name) VALUES ('m6@t.fr','M','6') RETURNING id");
      const mine = await client.query(
        "INSERT INTO recipes(name, servings, calories, protein, carbs, fat, created_by) VALUES ('Perso', 1, 777, 7, 7, 7, $1) RETURNING id",
        [user.rows[0].id]
      );
      for (const line of lines) {
        await client.query("INSERT INTO recipe_ingredients(recipe_id, ingredient_id, quantity, unit) VALUES ($1,$2,$3,$4)",
          [ref.rows[0].id, line.ingredient.id, line.quantity, line.unit]);
      }
      await client.query("INSERT INTO recipe_ingredients(recipe_id, ingredient_id, quantity, unit) VALUES ($1,$2,1,'pièce')",
        [odd.rows[0].id, marque.id]);
      await client.query("INSERT INTO recipe_ingredients(recipe_id, ingredient_id, quantity, unit) VALUES ($1,$2,100,'g')",
        [mine.rows[0].id, riz.id]);

      await client.query(fs.readFileSync(path.join(MIGRATIONS_DIR, migration006), "utf8"));

      const get = async (id: number) =>
        (await client.query("SELECT calories, protein, carbs, fat FROM recipes WHERE id = $1", [id])).rows[0];
      expect(await get(ref.rows[0].id)).toEqual(computeRecipeNutrition(lines));
      expect(await get(odd.rows[0].id)).toEqual({ calories: 999, protein: 9, carbs: 9, fat: 9 });
      expect(await get(mine.rows[0].id)).toEqual({ calories: 777, protein: 7, carbs: 7, fat: 7 });
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});

describeDb("migration 027 sur des comptes existants", () => {
  const pool = new Pool({ connectionString: url });
  afterAll(() => pool.end());

  it("crée un foyer individuel par compte sans modifier les données existantes", async () => {
    const { readFileSync } = await import("fs");
    const { MIGRATIONS_DIR } = await import("@/lib/migrate");
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("CREATE SCHEMA before_households; SET LOCAL search_path TO before_households");
      await db.query("CREATE TABLE users(id SERIAL PRIMARY KEY, first_name TEXT); INSERT INTO users(first_name) VALUES ('Ada'),('Tom')");
      await db.query("CREATE TABLE pantry_items(user_id INT REFERENCES users(id), quantity INT); INSERT INTO pantry_items VALUES(1,500),(2,200)");
      await db.query(readFileSync(MIGRATIONS_DIR + "/027_households.sql", "utf8"));
      const result = await db.query(`SELECT first_name,quantity,household_id,role FROM users u
        JOIN household_members m ON m.user_id=u.id JOIN pantry_items p ON p.user_id=u.id ORDER BY u.id`);
      expect(result.rows).toEqual([
        { first_name: "Ada", quantity: 500, household_id: expect.any(Number), role: "owner" },
        { first_name: "Tom", quantity: 200, household_id: expect.any(Number), role: "owner" },
      ]);
      expect(result.rows[0].household_id).not.toBe(result.rows[1].household_id);
    } finally {
      await db.query("ROLLBACK");
      db.release();
    }
  });
});

describeDb("migration 028 avec un foyer déjà constitué", () => {
  const pool = new Pool({ connectionString: url });
  afterAll(() => pool.end());

  it("sépare les stocks et les coches identiques des deux anciens espaces", async () => {
    const { readFileSync } = await import("fs");
    const { MIGRATIONS_DIR } = await import("@/lib/migrate");
    const db = await pool.connect();
    try {
      await db.query("BEGIN");
      await db.query("CREATE SCHEMA before_kitchen; SET LOCAL search_path TO before_kitchen");
      for (const f of listMigrationFiles().filter(f => f < "028")) {
        await db.query(readFileSync(MIGRATIONS_DIR + "/" + f, "utf8"));
      }
      await db.query(`
        INSERT INTO users(email,first_name,last_name) VALUES ('a@example.org','A','A'),('b@example.org','B','B');
        DELETE FROM households WHERE id=(SELECT household_id FROM household_members WHERE user_id=2);
        INSERT INTO household_members SELECT 2, household_id, 'adult' FROM household_members WHERE user_id=1;
        INSERT INTO ingredients(name) VALUES ('Riz');
        INSERT INTO pantry_items(user_id,ingredient_id,quantity) VALUES (1,1,500),(2,1,200);
        INSERT INTO shopping_checks(user_id,week_start,ingredient_id,unit,quantity)
          VALUES (1,'2027-01-04',1,'g',30),(2,'2027-01-04',1,'g',60)`);
      await db.query(readFileSync(MIGRATIONS_DIR + "/028_household_kitchen.sql", "utf8"));
      const result = await db.query(`SELECT p.quantity AS stock,c.quantity AS checked,h.archived_for,
        p.household_id=home_of(2) AS active FROM pantry_items p JOIN shopping_checks c USING(household_id)
        JOIN households h ON h.id=p.household_id ORDER BY p.user_id`);
      expect(result.rows).toEqual([
        { stock: 500, checked: 30, archived_for: null, active: true },
        { stock: 200, checked: 60, archived_for: 2, active: false },
      ]);
    } finally {
      await db.query("ROLLBACK");
      db.release();
    }
  });
});
