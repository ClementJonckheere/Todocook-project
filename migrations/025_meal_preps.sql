-- 025 : plats cuisinés en avance (préparations).
-- Une préparation, c'est une recette cuisinée une fois pour plusieurs portions : ses ingrédients sont
-- retirés du garde-manger à la cuisson (pantry_deducted), ses valeurs et ses ingrédients par portion sont
-- figés à ce moment. Les repas servis ensuite depuis ce plat (meal_plans.prep_id) ne retirent plus rien
-- du garde-manger et n'apparaissent plus dans la liste de courses.
-- Portions restantes = portions − jetées − mangées dans les repas rattachés.
CREATE TABLE IF NOT EXISTS meal_preps (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  -- Identifiant envoyé par l'application : renvoyer la même préparation après une coupure ne la crée pas deux fois
  request_id UUID NOT NULL,
  cooked_on DATE NOT NULL,
  portions DOUBLE PRECISION NOT NULL CHECK (portions > 0 AND portions <= 100),
  discarded_portions DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (discarded_portions >= 0),
  storage TEXT NOT NULL DEFAULT 'frais' CHECK (storage IN ('frais', 'congelateur')),
  use_by DATE NOT NULL,
  nutrition_per_portion JSONB NOT NULL,
  ingredients_per_portion JSONB NOT NULL,
  pantry_deducted JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, request_id)
);
CREATE INDEX IF NOT EXISTS idx_meal_preps_user ON meal_preps (user_id, use_by);
COMMENT ON TABLE meal_preps IS 'Plats cuisinés en avance : portions, conservation, date limite, portions jetées.';

ALTER TABLE meal_plans ADD COLUMN IF NOT EXISTS prep_id INTEGER REFERENCES meal_preps(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_meal_plans_prep ON meal_plans (prep_id) WHERE prep_id IS NOT NULL;
-- Ajout d'un repas depuis un plat préparé (« J'en mange une ») : pas de doublon après une coupure
ALTER TABLE meal_plans ADD COLUMN IF NOT EXISTS request_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS meal_plans_user_request_key ON meal_plans (user_id, request_id) WHERE request_id IS NOT NULL;
