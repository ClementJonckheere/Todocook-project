-- 019 : identifiant d'ajout à la liste de courses.
-- L'application envoie un identifiant par ajout et le réutilise si elle réessaie après une coupure :
-- un ajout déjà enregistré n'est pas appliqué une seconde fois (la quantité ne double pas).
CREATE TABLE IF NOT EXISTS shopping_extra_requests (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  extra_id INTEGER REFERENCES shopping_extras(id) ON DELETE SET NULL,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, request_id)
);
CREATE INDEX IF NOT EXISTS idx_shopping_extra_requests_created ON shopping_extra_requests (created_at);
