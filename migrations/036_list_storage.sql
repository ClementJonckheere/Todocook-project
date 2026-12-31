-- Dernier rangement manuel par semaine. La version invalide les confirmations anciennes.
CREATE TABLE list_storage (
  household_id INTEGER NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  ingredient_id INTEGER NOT NULL REFERENCES ingredients(id) ON DELETE CASCADE,
  version SERIAL NOT NULL,
  quantity DOUBLE PRECISION NOT NULL,
  unit TEXT NOT NULL,
  PRIMARY KEY (household_id, week_start, ingredient_id)
);
