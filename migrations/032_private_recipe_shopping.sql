-- Une recette privée n'est pas diffusée au foyer. Ses portions encore à préparer
-- participent toutefois aux courses communes. L'édition réécrit la recette et ses
-- ingrédients dans la même transaction, NOTIFY n'est transmis qu'au COMMIT.
CREATE FUNCTION notify_private_recipe_shopping() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('todocook_changes', h::text || ':shopping')
  FROM (
    SELECT household_id AS h FROM meal_plans
    WHERE recipe_id = NEW.id AND prep_id IS NULL AND planned_portions > consumed_portions
    UNION
    SELECT household_id FROM family_meals WHERE recipe_id = NEW.id AND prep_id IS NULL
  ) affected;
  RETURN NULL;
END;
$$;

CREATE TRIGGER notify_private_recipe_shopping AFTER UPDATE ON recipes
FOR EACH ROW WHEN (NOT NEW.is_public AND NEW.shared_household_id IS NULL)
EXECUTE FUNCTION notify_private_recipe_shopping();
