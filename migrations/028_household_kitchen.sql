-- Les espaces individuels des invités restent intacts pendant leur séjour.
ALTER TABLE households ADD COLUMN archived_for INTEGER REFERENCES users(id) ON DELETE CASCADE;
CREATE INDEX ON households(archived_for) WHERE archived_for IS NOT NULL;
-- Les membres éventuellement déjà réunis sous la 027 possédaient encore leurs données
-- individuelles. Deux lignes du même ingrédient ne doivent ni fusionner ni entrer en conflit.
INSERT INTO households(archived_for) SELECT user_id FROM household_members WHERE role='adult';
CREATE FUNCTION home_of(account INTEGER) RETURNS INTEGER LANGUAGE sql STABLE AS $$
  SELECT household_id FROM household_members WHERE user_id = account
$$;

-- user_id reste l'auteur du geste. Seul le foyer courant détermine l'accès.
CREATE FUNCTION assign_kitchen() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT household_id INTO STRICT NEW.household_id FROM household_members WHERE user_id=NEW.user_id FOR SHARE;
  RETURN NEW;
END;
$$;

ALTER TABLE shopping_checks DROP CONSTRAINT shopping_checks_pkey;
ALTER TABLE pantry_items DROP CONSTRAINT pantry_items_user_ingredient_storage_key;
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['pantry_items','shopping_lists','shopping_checks','shopping_extras','meal_preps','meal_plans','food_journal'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN household_id INTEGER REFERENCES households(id) ON DELETE CASCADE', t);
    EXECUTE format('UPDATE %I SET household_id=COALESCE((SELECT id FROM households WHERE archived_for=user_id),home_of(user_id))', t);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN household_id SET NOT NULL', t);
    EXECUTE format('CREATE INDEX ON %I(household_id)', t);
    EXECUTE format('CREATE TRIGGER assign_home BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION assign_kitchen()', t);
    IF t NOT IN ('meal_plans','food_journal') THEN
      EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I, ALTER COLUMN user_id DROP NOT NULL, ADD FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE SET NULL', t, t || '_user_id_fkey');
    END IF;
  END LOOP;
END;
$$;
-- Un repas et son journal appartiennent toujours à leur auteur, même si le foyer disparaît.
ALTER TABLE meal_plans DROP CONSTRAINT meal_plans_household_id_fkey,
  ALTER COLUMN household_id DROP NOT NULL,
  ADD FOREIGN KEY(household_id) REFERENCES households(id) ON DELETE SET NULL;
ALTER TABLE food_journal DROP CONSTRAINT food_journal_household_id_fkey,
  ALTER COLUMN household_id DROP NOT NULL,
  ADD FOREIGN KEY(household_id) REFERENCES households(id) ON DELETE SET NULL;
ALTER TABLE pantry_items ADD UNIQUE(household_id, ingredient_id, storage);
ALTER TABLE shopping_checks ADD PRIMARY KEY(household_id, week_start, ingredient_id, unit);
CREATE INDEX ON meal_plans(household_id,date);
ALTER TABLE recipes ADD COLUMN shared_household_id INTEGER REFERENCES households(id) ON DELETE SET NULL;
CREATE INDEX ON recipes(shared_household_id) WHERE shared_household_id IS NOT NULL;

-- Séparer l'historique de consommation des réservations qui restent actives.
ALTER TABLE meal_preps ADD COLUMN departed_portions DOUBLE PRECISION NOT NULL DEFAULT 0;

-- Une recette retirée du partage ne doit plus transmettre ses futures modifications
-- aux repas déjà inscrits par un autre membre. Copie technique non publiée, sans texte privé.
CREATE FUNCTION freeze_family_plans(source_id int, planner int) RETURNS void LANGUAGE plpgsql AS $$
DECLARE frozen int;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM meal_plans WHERE recipe_id=source_id AND user_id=planner)
     AND NOT EXISTS (SELECT 1 FROM meal_preps WHERE recipe_id=source_id AND user_id=planner) THEN RETURN; END IF;
  INSERT INTO recipes(name,servings,calories,protein,carbs,fat,is_public)
    SELECT name,servings,calories,protein,carbs,fat,false FROM recipes WHERE id=source_id RETURNING id INTO frozen;
  INSERT INTO recipe_ingredients(recipe_id,ingredient_id,quantity,unit)
    SELECT frozen,ingredient_id,quantity,unit FROM recipe_ingredients WHERE recipe_id=source_id;
  UPDATE meal_plans SET recipe_id=frozen WHERE recipe_id=source_id AND user_id=planner;
  UPDATE meal_preps SET recipe_id=frozen WHERE recipe_id=source_id AND user_id=planner;
END;
$$;
