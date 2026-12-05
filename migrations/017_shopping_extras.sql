-- 017 : articles ajoutés à la main à la liste de courses d'une semaine, à côté des ingrédients
-- calculés depuis le planning. Un article est soit un ingrédient du catalogue (avec quantité et
-- unité), soit un texte libre (« éponges »). Le nom est copié à l'ajout : l'article reste lisible
-- si l'ingrédient est supprimé du catalogue.
CREATE TABLE IF NOT EXISTS shopping_extras (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Lundi de la semaine concernée
  week_start DATE NOT NULL CHECK (EXTRACT(ISODOW FROM week_start) = 1),
  ingredient_id INTEGER REFERENCES ingredients(id) ON DELETE SET NULL,
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 100),
  quantity DOUBLE PRECISION CHECK (quantity IS NULL OR (quantity > 0 AND quantity <= 100000)),
  unit TEXT CHECK (unit IS NULL OR length(unit) <= 20),
  checked BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_shopping_extras_user_week ON shopping_extras(user_id, week_start);
