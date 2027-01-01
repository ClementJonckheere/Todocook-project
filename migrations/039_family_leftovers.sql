-- La préparation d'origine reste distincte du marqueur de service.
ALTER TABLE family_meals
  ADD COLUMN source_prep_id INTEGER REFERENCES meal_preps(id) ON DELETE SET NULL,
  ADD COLUMN leftover_service_id UUID,
  ADD CONSTRAINT same_preparation CHECK (source_prep_id IS NULL OR prep_id IS NULL OR source_prep_id=prep_id);
CREATE INDEX family_meals_source ON family_meals(source_prep_id) WHERE source_prep_id IS NOT NULL;

-- Avant service, réserver tout le groupe. Après service, les comptes ont leur
-- propre ligne consommée et seuls les profils et invités restent à compter ici.
CREATE VIEW family_prep_usage AS
SELECT f.id, f.source_prep_id AS prep_id, f.date,
  CASE WHEN f.prep_id IS NULL THEN f.guests
    + COALESCE((SELECT SUM(planned_portions) FROM meal_plans WHERE family_meal_id=f.id),0)
    + COALESCE((SELECT SUM(portions) FROM family_meal_profiles WHERE family_meal_id=f.id),0)
    ELSE 0 END AS planned_portions,
  COALESCE(f.served_others,0) AS consumed_portions
FROM family_meals f WHERE f.source_prep_id IS NOT NULL;
