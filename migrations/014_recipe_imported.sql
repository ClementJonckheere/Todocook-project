-- Recettes créées par un import de fichier TodoCook. Seules celles-ci sont complétées automatiquement
-- quand un nouvel import contient une recette du même nom : une recette personnelle homonyme (créée à la
-- main, ou importée avant cette colonne) n'est jamais modifiée, l'utilisateur choisit de l'ignorer ou
-- d'importer une copie.
ALTER TABLE recipes ADD COLUMN IF NOT EXISTS imported BOOLEAN NOT NULL DEFAULT false;
