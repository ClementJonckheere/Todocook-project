-- 016 : congélation et décongélation sans doublon après une coupure réseau.
-- La fiche attribue un identifiant à chaque déplacement et le renvoie tel quel lors d'un nouvel essai
-- (même principe que food_journal.entry_key). La clé est enregistrée dans la transaction du
-- déplacement : un déplacement refusé ou annulé ne la garde pas. Un nouvel essai avec une clé déjà
-- enregistrée reçoit la réponse du premier, sans que le stock soit déplacé une seconde fois.
CREATE TABLE IF NOT EXISTS pantry_moves (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  move_key UUID NOT NULL,
  -- Requête d'origine (sans la date du jour) : une clé réutilisée pour une autre demande est refusée
  request JSONB NOT NULL,
  response JSONB,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, move_key)
);
CREATE INDEX IF NOT EXISTS idx_pantry_moves_created ON pantry_moves(created_at);
