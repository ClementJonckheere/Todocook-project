-- Date de péremption du garde-manger : une date calendaire (« à consommer avant le 12/03 »),
-- et non un horodatage dont le jour dépendrait du fuseau du serveur.
ALTER TABLE pantry_items ALTER COLUMN expires_at TYPE DATE USING expires_at::date;
CREATE INDEX IF NOT EXISTS idx_pantry_items_user_expiry ON pantry_items(user_id, expires_at) WHERE expires_at IS NOT NULL;
