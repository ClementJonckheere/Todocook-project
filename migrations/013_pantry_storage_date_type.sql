-- Garde-manger : lieu de stockage et type de date.
-- - storage : « frais » (réfrigérateur ou placard) ou « congelateur ». Un même aliment peut avoir une ligne
--   par lieu (« Congeler une partie » crée la ligne du congélateur avec sa propre date).
-- - date_type : « dlc » (à consommer jusqu'au : ne plus consommer après) ou « ddm » (de préférence avant :
--   encore consommable après) ; NULL tant que l'utilisateur ne l'a pas précisé.
ALTER TABLE pantry_items ADD COLUMN IF NOT EXISTS storage TEXT NOT NULL DEFAULT 'frais'
  CHECK (storage IN ('frais', 'congelateur'));
ALTER TABLE pantry_items ADD COLUMN IF NOT EXISTS date_type TEXT
  CHECK (date_type IS NULL OR date_type IN ('dlc', 'ddm'));

ALTER TABLE pantry_items DROP CONSTRAINT IF EXISTS pantry_items_user_id_ingredient_id_key;
ALTER TABLE pantry_items ADD CONSTRAINT pantry_items_user_ingredient_storage_key UNIQUE (user_id, ingredient_id, storage);
