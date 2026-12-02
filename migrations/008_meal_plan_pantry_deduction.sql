-- 008 : déduction du garde-manger quand un repas planifié est marqué comme mangé.
-- pantry_deducted mémorise, pour chaque repas, ce qui a réellement été retiré de chaque article
-- du garde-manger ({ "<pantry_item_id>": quantité dans l'unité de l'article }), pour pouvoir le
-- remettre exactement en stock si la consommation est ajustée ou annulée.
ALTER TABLE meal_plans ADD COLUMN IF NOT EXISTS pantry_deducted JSONB NOT NULL DEFAULT '{}'::jsonb;
