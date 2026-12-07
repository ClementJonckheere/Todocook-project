-- 022 : coches déjà rangées avec l'ancienne version (020).
-- Avant 021, un ingrédient calculé rangé gardait sa coche, marquée stored_at. Depuis 021, le rangement
-- supprime la coche et stored_at n'est plus lue : une ancienne coche rangée redevenait « à ranger ».
-- Après un achat partiel (180 g cochés, 100 g rangés), les 80 g restants paraissaient cochés et
-- « Ranger mes courses » reproposait 180 g, rangés une seconde fois sans nouvel achat.
-- On retire uniquement ces coches déjà rangées : ce qui reste à acheter réapparaît décoché, comme avec
-- la version actuelle. Les coches pas encore rangées (stored_at IS NULL) sont conservées.
DELETE FROM shopping_checks WHERE stored_at IS NOT NULL;
