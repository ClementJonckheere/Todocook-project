# Budget du foyer

Ouvrir **Budget du foyer** depuis l’accueil ou les courses. L’onglet Mois suit le mois civil, Semaine va du lundi au dimanche. Les flèches permettent de consulter les périodes précédentes. Toucher la date ramène à la période actuelle.

## Lecture des montants

- **Achats enregistrés** additionne les lignes alimentaires des tickets du foyer par date d’achat, même sans lien au catalogue. Corriger ou supprimer un ticket met à jour les dépenses. Les objectifs hebdomadaire et mensuel sont indépendants et récurrents. Les périodes passées utilisent l’objectif actuel comme repère.
- **Reste à acheter** estime les besoins des repas du jour à la fin de la période après déduction des lots utilisables. Le calcul inclut les paquets entiers lorsque leur format est connu. Les ajouts manuels sont exclus. Un ticket enregistré sans ranger les articles peut laisser un besoin déjà acheté dans la prévision.
- **Évolution des prix** compare chaque libellé alimentaire au précédent achat du même libellé, magasin, ingrédient et unité. Les lignes identiques d’un ticket sont réunies avant division du montant par la quantité. Les articles non associés restent consultables au prix par article sans alerte. Une promotion peut expliquer une variation.
- **Gaspillage** reprend l’estimation enregistrée au moment de la perte, agrégée pour le foyer. Une perte sans prix complet est signalée. Sa valeur ne s’ajoute pas aux dépenses.
- **Fiche recette** valorise les quantités de la recette pour les portions affichées, stock compris. Le dernier ticket chiffré du foyer fournit le prix moyen pondéré de chaque ingrédient. Un ingrédient sans prix ou sans conversion disponible rend le résultat partiel. Le coût exact des lots réellement consommés n’est pas suivi.

## Remplacer un plat

Dans **Planning → Organiser ma semaine**, utiliser **Chercher moins cher** sur une proposition non verrouillée. Le calcul conserve les autres propositions et les convives, applique les filtres du planning et compare les achats de la semaine. Il ne propose un remplacement que si la comparaison est chiffrable et l’économie positive. Les plats déjà inscrits au planning restent en place. Confirmer le choix puis valider la semaine.

## Mise en service

Appliquer la migration 041 avant de déployer le code. L’objectif mensuel démarre sans plafond. La page utilise les données du foyer connecté. La saisie simultanée d’un objectif périmé est refusée.
