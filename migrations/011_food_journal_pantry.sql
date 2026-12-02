-- Aliments du journal pris dans le garde-manger : la saisie le précise (from_pantry) et mémorise
-- ce qui a réellement été retiré, par article du garde-manger ({ "<pantry_item_id>": quantité }),
-- pour le remettre exactement en cas de modification ou de suppression (comme meal_plans.pantry_deducted).
ALTER TABLE food_journal ADD COLUMN IF NOT EXISTS from_pantry BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE food_journal ADD COLUMN IF NOT EXISTS pantry_deducted JSONB NOT NULL DEFAULT '{}'::jsonb;
