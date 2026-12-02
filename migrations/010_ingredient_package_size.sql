-- Taille de l'emballage des produits scannés (Open Food Facts : « 500 g », « 75 cl »…),
-- toujours ramenée en grammes ou en millilitres. Elle permet d'ajouter au garde-manger
-- « 2 paquets » sous forme de quantité exploitable (1 000 g), et non « 2 unités ».
ALTER TABLE ingredients ADD COLUMN IF NOT EXISTS package_quantity DOUBLE PRECISION
  CHECK (package_quantity IS NULL OR (package_quantity > 0 AND package_quantity <= 100000));
ALTER TABLE ingredients ADD COLUMN IF NOT EXISTS package_unit TEXT
  CHECK (package_unit IS NULL OR package_unit IN ('g', 'ml'));
