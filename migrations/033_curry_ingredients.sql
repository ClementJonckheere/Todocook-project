-- Repères génériques par 100 g, variables selon la marque.
INSERT INTO ingredients (name, unit, category, calories, protein, carbs, fat)
SELECT name, 'g', category, calories, protein, carbs, fat FROM (VALUES
  ('Lait de coco', 'Épicerie', 185, 1.8, 3.0, 18.5),
  ('Pâte de curry rouge', 'Épicerie', 95, 2.0, 15.0, 3.0)
) AS food(name,category,calories,protein,carbs,fat)
WHERE NOT EXISTS (SELECT 1 FROM ingredients i WHERE i.name = food.name AND i.barcode IS NULL AND i.unit = 'g');
