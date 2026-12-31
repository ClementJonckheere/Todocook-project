# V2.9 — Achats récurrents du foyer

Appliquer la migration 038. Elle ne dépend pas de la migration 037 de la V2.8.
Dans la liste web de la semaine en cours, ouvrir « Achats récurrents ».
Chaque suggestion nécessite une confirmation. Elle est ajoutée comme article
modifiable et peut être cochée puis rangée normalement. Les réglages sont
communs au foyer. Le calcul demande une connexion et utilise la date du serveur
(Europe/Paris par défaut).

## Calcul

- Trois jours d’achat distincts sur 90 jours, espacés au total d’au moins deux
  semaines. La quantité hebdomadaire correspond aux achats associés à
  l’ingrédient, hors dernier jour, divisés par les semaines entre premier et
  dernier achat. Les achats interrompus depuis plus de deux intervalles moyens
  (au minimum 14 jours) sont écartés. Un ticket manquant peut fausser l’estimation.
- Sinon, trois jours de cuisine sur 28 jours, couvrant au moins deux semaines.
  Les ingrédients des préparations et des repas consommés hors préparation sont
  divisés par quatre pour estimer une semaine. Une préparation est comptée une
  fois à la cuisson. Les deux sources ne sont jamais additionnées.
- L’autonomie indique les jours entiers au rythme estimé sur le stock utilisable
  aujourd’hui, frais et congelé. Elle ne prédit pas les dates de péremption.
- La cible vaut une semaine ou le minimum choisi dans l’unité du catalogue.
  Du total sont déduits le stock, les besoins encore à acheter du planning et
  les ajouts de la semaine non rangés, même cochés. Les pièces sont arrondies
  au supérieur. Une quantité inconnue, une unité incompatible, une date à
  vérifier ou un article libre de même nom suspend la suggestion.
- Désactiver un produit ne retire rien de la liste et ne modifie pas les
  ingrédients demandés par les recettes. Effacer le minimum rétablit le calcul.
