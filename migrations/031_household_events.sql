-- Les NOTIFY sont émis au COMMIT et dédoublonnés par PostgreSQL dans la transaction.
-- Seuls le foyer destinataire et la rubrique circulent, jamais les données du repas.
CREATE FUNCTION notify_kitchen_change() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  target INTEGER;
  previous INTEGER;
  source_id INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'recipes' THEN
    -- Le retrait du partage doit aussi réveiller les appareils de l'ancien foyer.
    IF TG_OP <> 'INSERT' THEN previous := OLD.shared_household_id; END IF;
    IF TG_OP <> 'DELETE' THEN target := NEW.shared_household_id; END IF;
    IF COALESCE(OLD.is_public,false) OR COALESCE(NEW.is_public,false) THEN
      source_id := COALESCE(NEW.id, OLD.id);
      PERFORM pg_notify('todocook_changes', h::text || ':recipes')
      FROM (
        SELECT home_of(COALESCE(NEW.created_by, OLD.created_by)) AS h
        UNION SELECT household_id FROM family_meals WHERE recipe_id=source_id
        UNION SELECT household_id FROM meal_plans WHERE recipe_id=source_id
        UNION SELECT household_id FROM meal_preps WHERE recipe_id=source_id
      ) homes WHERE h IS NOT NULL;
    END IF;
  ELSIF TG_TABLE_NAME = 'households' THEN
    target := COALESCE(NEW.id, OLD.id);
  ELSIF TG_TABLE_NAME = 'shopping_list_items' THEN
    SELECT household_id INTO target FROM shopping_lists WHERE id=COALESCE(NEW.list_id, OLD.list_id);
  ELSIF TG_TABLE_NAME = 'family_meal_profiles' THEN
    SELECT household_id INTO target FROM family_meals WHERE id=COALESCE(NEW.family_meal_id, OLD.family_meal_id);
  ELSE
    IF TG_OP <> 'INSERT' THEN previous := OLD.household_id; END IF;
    IF TG_OP <> 'DELETE' THEN target := NEW.household_id; END IF;
  END IF;
  IF previous IS NOT NULL AND previous IS DISTINCT FROM target THEN
    PERFORM pg_notify('todocook_changes', previous::text || ':' || TG_ARGV[0]);
  END IF;
  IF target IS NOT NULL THEN
    PERFORM pg_notify('todocook_changes', target::text || ':' || TG_ARGV[0]);
  END IF;
  RETURN NULL;
END;
$$;

-- pantry_lots met déjà à jour pantry_items (015). La modification d'une recette
-- réécrit son en-tête et ses ingrédients dans une seule transaction.
DO $$
DECLARE t TEXT; topic TEXT;
BEGIN
  FOR t, topic IN SELECT * FROM (VALUES
    ('pantry_items','stock'), ('shopping_checks','shopping'), ('shopping_extras','shopping'),
    ('shopping_lists','lists'), ('shopping_list_items','lists'),
    ('meal_plans','meals'), ('meal_preps','meals'), ('family_meals','meals'), ('family_meal_profiles','meals'),
    ('recipes','recipes'), ('households','home'), ('household_members','home'),
    ('household_profiles','home'), ('household_invitations','home')
  ) AS routes(tab, area) LOOP
    EXECUTE format('CREATE TRIGGER notify_kitchen AFTER INSERT OR UPDATE OR DELETE ON %I
      FOR EACH ROW EXECUTE FUNCTION notify_kitchen_change(%L)', t, topic);
  END LOOP;
END;
$$;
