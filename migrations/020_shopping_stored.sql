-- 020 : « Ranger mes courses ». Un article coché de la liste, rangé au garde-manger avec la quantité
-- réellement achetée, est marqué : il n'est plus proposé au rangement.
ALTER TABLE shopping_checks ADD COLUMN IF NOT EXISTS stored_at TIMESTAMP;
ALTER TABLE shopping_extras ADD COLUMN IF NOT EXISTS stored_at TIMESTAMP;
