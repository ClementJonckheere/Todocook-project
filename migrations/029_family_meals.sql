-- Repas du foyer : une recette prévue une fois pour plusieurs convives.
-- Chaque membre qui mange a sa ligne meal_plans (family_meal_id), dans son propre calendrier et son
-- journal. Les profils sans compte et les invités ne sont comptés que pour les portions.
-- Servir le repas crée un plat (meal_preps) : les ingrédients sont retirés une seule fois.
CREATE TABLE family_meals (
  id SERIAL PRIMARY KEY,
  household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  date DATE NOT NULL,
  meal_type TEXT NOT NULL,
  guests DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (guests >= 0 AND guests <= 50),
  prep_id INTEGER REFERENCES meal_preps(id) ON DELETE SET NULL,
  request_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON family_meals(household_id, date);
CREATE UNIQUE INDEX family_meals_request_key ON family_meals(created_by, request_id) WHERE request_id IS NOT NULL;

CREATE TABLE family_meal_profiles (
  family_meal_id INTEGER NOT NULL REFERENCES family_meals(id) ON DELETE CASCADE,
  profile_id INTEGER NOT NULL REFERENCES household_profiles(id) ON DELETE CASCADE,
  portions DOUBLE PRECISION NOT NULL CHECK (portions > 0 AND portions <= 10),
  PRIMARY KEY (family_meal_id, profile_id)
);

ALTER TABLE meal_plans ADD COLUMN family_meal_id INTEGER REFERENCES family_meals(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX meal_plans_family_member ON meal_plans(family_meal_id, user_id) WHERE family_meal_id IS NOT NULL;

-- Portion habituelle d'un profil sans compte (un enfant mange souvent une demi-portion).
ALTER TABLE household_profiles ADD COLUMN portions DOUBLE PRECISION NOT NULL DEFAULT 1 CHECK (portions > 0 AND portions <= 10);

-- Une recette qui cesse d'être partagée reste lisible pour les repas du foyer déjà prévus :
-- une copie technique non publiée remplace la recette dans ces repas, leurs lignes et leur plat.
CREATE FUNCTION freeze_family_meals(source_id int, home int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE frozen int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM family_meals WHERE recipe_id=source_id AND household_id=home) THEN RETURN; END IF;
  INSERT INTO recipes(name,servings,calories,protein,carbs,fat,is_public)
    SELECT name,servings,calories,protein,carbs,fat,false FROM recipes WHERE id=source_id RETURNING id INTO frozen;
  INSERT INTO recipe_ingredients(recipe_id,ingredient_id,quantity,unit)
    SELECT frozen,ingredient_id,quantity,unit FROM recipe_ingredients WHERE recipe_id=source_id;
  UPDATE meal_plans SET recipe_id=frozen
    WHERE family_meal_id IN (SELECT id FROM family_meals WHERE recipe_id=source_id AND household_id=home);
  UPDATE meal_preps SET recipe_id=frozen
    WHERE id IN (SELECT prep_id FROM family_meals WHERE recipe_id=source_id AND household_id=home AND prep_id IS NOT NULL);
  UPDATE family_meals SET recipe_id=frozen WHERE recipe_id=source_id AND household_id=home;
END;
$$;
