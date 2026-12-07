-- 021 : identifiant de rangement (« Ranger mes courses »).
-- Un ingrédient calculé rangé n'est plus marqué : sa coche est supprimée, la liste recalculée montre
-- ce qui reste à acheter (achat partiel) et un nouvel achat peut être coché puis rangé.
-- La protection contre un double envoi passe par cet identifiant, réutilisé quand l'application renvoie
-- la même demande : le résultat enregistré est redonné, rien n'est rangé deux fois.
-- (shopping_checks.stored_at, ajoutée en 020, n'est plus utilisée.)
CREATE TABLE IF NOT EXISTS shopping_put_away_requests (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  request_id UUID NOT NULL,
  result JSONB,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, request_id)
);
CREATE INDEX IF NOT EXISTS idx_shopping_put_away_requests_created ON shopping_put_away_requests (created_at);
