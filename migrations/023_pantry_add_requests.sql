-- 023 : identifiant d'ajout au garde-manger (scanner, ajout manuel).
-- L'application envoie un identifiant par ajout et le réutilise si elle renvoie le même ajout après une
-- coupure : un paquet déjà enregistré n'est pas ajouté une seconde fois (500 g ne deviennent pas 1 kg).
CREATE TABLE IF NOT EXISTS pantry_add_requests (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  pantry_item_id INTEGER REFERENCES pantry_items(id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, request_id)
);
CREATE INDEX IF NOT EXISTS idx_pantry_add_requests_created ON pantry_add_requests (created_at);
