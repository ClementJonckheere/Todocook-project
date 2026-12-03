-- 015 : lots du garde-manger, ingrédients figés des repas mangés, unité des saisies du journal.

-- 1. Lots du garde-manger
-- Deux achats du même produit gardent chacun leur quantité et leur date (100 g au 4, 400 g au 12).
-- pantry_items reste la ligne affichée (un aliment, un lieu de stockage) ; quantity, expires_at et
-- date_type y deviennent un RÉSUMÉ tenu à jour par trigger : somme des lots, date et type du lot qui
-- expire le premier. Les quantités des lots sont dans l'unité de pantry_items. Un lot vidé est supprimé.
CREATE TABLE IF NOT EXISTS pantry_lots (
  id SERIAL PRIMARY KEY,
  pantry_item_id INTEGER NOT NULL REFERENCES pantry_items(id) ON DELETE CASCADE,
  quantity DOUBLE PRECISION NOT NULL CHECK (quantity > 0),
  expires_at DATE,
  date_type TEXT CHECK (date_type IS NULL OR date_type IN ('dlc', 'ddm')),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pantry_lots_item ON pantry_lots(pantry_item_id, expires_at);

CREATE OR REPLACE FUNCTION pantry_item_refresh(item_id INTEGER) RETURNS void AS $$
DECLARE
  first_lot RECORD;
  total DOUBLE PRECISION;
BEGIN
  SELECT COALESCE(round(sum(quantity)::numeric, 3)::float8, 0) INTO total FROM pantry_lots WHERE pantry_item_id = item_id;
  SELECT expires_at, date_type INTO first_lot FROM pantry_lots
    WHERE pantry_item_id = item_id ORDER BY expires_at ASC NULLS LAST, id LIMIT 1;
  IF FOUND THEN
    UPDATE pantry_items SET quantity = total, expires_at = first_lot.expires_at, date_type = first_lot.date_type WHERE id = item_id;
  ELSE
    -- Stock épuisé : la date et le type du dernier lot restent visibles
    UPDATE pantry_items SET quantity = 0 WHERE id = item_id;
  END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION pantry_lots_changed() RETURNS trigger AS $$
BEGIN
  IF TG_OP IN ('UPDATE', 'DELETE') THEN PERFORM pantry_item_refresh(OLD.pantry_item_id); END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') AND (TG_OP = 'INSERT' OR NEW.pantry_item_id <> OLD.pantry_item_id) THEN
    PERFORM pantry_item_refresh(NEW.pantry_item_id);
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS pantry_lots_refresh ON pantry_lots;
CREATE TRIGGER pantry_lots_refresh AFTER INSERT OR UPDATE OR DELETE ON pantry_lots
  FOR EACH ROW EXECUTE FUNCTION pantry_lots_changed();

-- Une ligne créée directement avec une quantité (données de démonstration, anciens scripts) reçoit son lot
CREATE OR REPLACE FUNCTION pantry_items_first_lot() RETURNS trigger AS $$
BEGIN
  IF NEW.quantity > 0 THEN
    INSERT INTO pantry_lots (pantry_item_id, quantity, expires_at, date_type)
    VALUES (NEW.id, NEW.quantity, NEW.expires_at::date, NEW.date_type);
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS pantry_items_first_lot ON pantry_items;
CREATE TRIGGER pantry_items_first_lot AFTER INSERT ON pantry_items
  FOR EACH ROW EXECUTE FUNCTION pantry_items_first_lot();

-- Stock existant : un lot par ligne, avec sa quantité, sa date et son type actuels
INSERT INTO pantry_lots (pantry_item_id, quantity, expires_at, date_type)
SELECT pi.id, pi.quantity, pi.expires_at::date, pi.date_type FROM pantry_items pi
WHERE pi.quantity > 0 AND NOT EXISTS (SELECT 1 FROM pantry_lots l WHERE l.pantry_item_id = pi.id);

-- 2. Ingrédients d'un repas figés à la première consommation (comme nutrition_per_portion) :
-- [{ "ingredient_id": 12, "quantity": 50, "unit": "g" }] pour UNE portion. Une correction de portions
-- reprend ce qui a été mangé ce jour-là, même si la recette a changé depuis.
ALTER TABLE meal_plans ADD COLUMN IF NOT EXISTS ingredients_per_portion JSONB;
-- Repas déjà mangés : la recette actuelle est la meilleure information disponible
UPDATE meal_plans mp SET ingredients_per_portion = COALESCE((
  SELECT jsonb_agg(jsonb_build_object('ingredient_id', ri.ingredient_id,
           'quantity', ri.quantity / GREATEST(r.servings, 1), 'unit', COALESCE(ri.unit, 'g')) ORDER BY ri.id)
  FROM recipe_ingredients ri JOIN recipes r ON r.id = ri.recipe_id WHERE ri.recipe_id = mp.recipe_id
), '[]'::jsonb)
WHERE mp.consumed_portions > 0 AND mp.ingredients_per_portion IS NULL;

-- 3. Unité d'une saisie du journal : « g », ou « ml » pour un produit vendu en ml (boissons), dont
-- les valeurs nutritionnelles sont données pour 100 ml. La colonne grams contient la quantité dans cette unité.
ALTER TABLE food_journal ADD COLUMN IF NOT EXISTS unit TEXT NOT NULL DEFAULT 'g' CHECK (unit IN ('g', 'ml'));
