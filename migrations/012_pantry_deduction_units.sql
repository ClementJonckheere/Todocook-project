-- Les retraits du garde-manger mémorisent désormais leur unité : { "<pantry_item_id>": { "amount": 100, "unit": "g" } }.
-- Sans elle, un stock épuisé puis réapprovisionné dans une autre unité (100 g retirés, 1 kg racheté)
-- recevait la quantité brute à la restitution (1 + 100 = 101 kg au lieu de 1,1 kg).
-- Les anciens retraits (simples nombres) reçoivent l'unité actuelle du stock, la meilleure information
-- disponible ; un article supprimé depuis garde l'unité g par défaut (il est ignoré à la restitution).
CREATE OR REPLACE FUNCTION pg_temp.with_units(deducted JSONB) RETURNS JSONB AS $$
  SELECT COALESCE(jsonb_object_agg(d.key,
    CASE WHEN jsonb_typeof(d.value) = 'number'
      THEN jsonb_build_object('amount', d.value, 'unit', COALESCE(pi.unit, 'g'))
      ELSE d.value END), '{}'::jsonb)
  FROM jsonb_each(deducted) d
  LEFT JOIN pantry_items pi ON d.key ~ '^[0-9]+$' AND pi.id = d.key::integer
$$ LANGUAGE sql;

UPDATE meal_plans SET pantry_deducted = pg_temp.with_units(pantry_deducted)
WHERE EXISTS (SELECT 1 FROM jsonb_each(pantry_deducted) d WHERE jsonb_typeof(d.value) = 'number');

UPDATE food_journal SET pantry_deducted = pg_temp.with_units(pantry_deducted)
WHERE EXISTS (SELECT 1 FROM jsonb_each(pantry_deducted) d WHERE jsonb_typeof(d.value) = 'number');
