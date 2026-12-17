-- 026 : ce qui part à la poubelle, pour l'analyse du gaspillage.
-- Une ligne par geste « Jeter » : un aliment du garde-manger (quantité dans l'unité de la ligne
-- pantry_items, parts de lots retirées mémorisées pour pouvoir annuler) ou des portions d'un plat préparé.
-- Le nom, le poids estimé et les calories sont figés au moment du geste : l'analyse ne change pas si
-- l'aliment est ensuite renommé ou retiré du catalogue.
CREATE TABLE IF NOT EXISTS waste_logs (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Identifiant de la demande : un renvoi après une coupure ne jette pas deux fois
  request_id UUID NOT NULL,
  date DATE NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('garde-manger', 'plat')),
  reason TEXT NOT NULL CHECK (reason IN ('perime', 'abime', 'trop', 'reste', 'autre')),
  ingredient_id INTEGER REFERENCES ingredients(id) ON DELETE SET NULL,
  pantry_item_id INTEGER REFERENCES pantry_items(id) ON DELETE SET NULL,
  -- Annuler un plat (erreur de saisie) annule aussi ce qui en a été jeté
  prep_id INTEGER REFERENCES meal_preps(id) ON DELETE CASCADE,
  recipe_id INTEGER REFERENCES recipes(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  quantity DOUBLE PRECISION NOT NULL CHECK (quantity > 0),
  unit TEXT NOT NULL,
  -- Poids estimé en grammes et calories perdues ; NULL si inconnus (pièce sans poids, produit incomplet)
  grams DOUBLE PRECISION,
  calories DOUBLE PRECISION,
  lots JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, request_id)
);
CREATE INDEX IF NOT EXISTS idx_waste_logs_user_date ON waste_logs(user_id, date);
