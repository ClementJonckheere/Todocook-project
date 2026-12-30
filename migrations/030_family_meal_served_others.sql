-- Portions des profils sans compte et des invités sorties du plat au service. Les portions
-- d'un membre qui supprime ensuite son compte s'y ajoutent dans departed_portions : la
-- différence signale qu'une partie du plat a été mangée par un compte disparu.
ALTER TABLE family_meals ADD COLUMN served_others DOUBLE PRECISION;
UPDATE family_meals f SET served_others = f.guests
  + COALESCE((SELECT SUM(fp.portions) FROM family_meal_profiles fp WHERE fp.family_meal_id = f.id), 0)
  WHERE f.prep_id IS NOT NULL;
