-- 018 : coches des ingrédients calculés de la liste de courses, enregistrées par semaine.
-- Un ingrédient de la liste est identifié par son ingrédient et son unité d'affichage.
-- quantity : quantité à acheter au moment de la coche. Si la liste en demande ensuite davantage
-- (un repas ajouté au planning), l'article redevient à acheter.
CREATE TABLE IF NOT EXISTS shopping_checks (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  week_start DATE NOT NULL CHECK (EXTRACT(ISODOW FROM week_start) = 1),
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  unit TEXT NOT NULL CHECK (length(unit) BETWEEN 1 AND 20),
  quantity DOUBLE PRECISION NOT NULL CHECK (quantity >= 0),
  checked_at TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, week_start, ingredient_id, unit)
);
