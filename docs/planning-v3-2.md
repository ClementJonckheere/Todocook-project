# Organiser ma semaine

Depuis Planning, ouvrir « Organiser ma semaine », choisir les déjeuners, les dîners ou les deux, puis vérifier les convives. Les repas déjà prévus restent en place. Un cadenas conserve un plat pendant les nouvelles propositions, tant que les créneaux, les convives et les portions le permettent. Les préférences de cette simulation se ferment avec le panneau.

## Calcul

- Les produits frais sont filtrés selon le calendrier indicatif de France métropolitaine. La saison s’applique aux nouvelles recettes. Un reste déjà cuisiné peut être proposé indépendamment de la saison.
- Les restes au frais sont prioritaires si la préparation est utilisable à la date du repas et suffit à tous. Pour plusieurs convives, la recette doit être publique ou partagée avec le foyer. Les portions réservées sont retirées des disponibilités. Le repas ne génère aucun achat. On peut le remplacer pour libérer les portions.
- Le classement utilise les lots à finir, les quantités disponibles, les paquets déjà prévus, les favoris et le nombre d’ingrédients supplémentaires. Les plats prévus la semaine précédente ont moins de poids.
- L’objectif de dépenses est indicatif. Le calcul inclut les lignes alimentaires des tickets enregistrés pour la semaine et estime les achats manquants à partir des prix du foyer. Les ajouts manuels encore à acheter sont exclus. Un ticket enregistré sans rangement est compté comme payé mais ses produits ne couvrent pas encore les besoins.
- En cas de dépassement, la génération initiale compare une seconde combinaison centrée sur les prix si les propositions alternatives sont chiffrées. Une relance explicite favorise le changement. Le calcul ne garantit pas un minimum global.

## Déploiement

Appliquer la migration 039 avec la procédure habituelle avant de servir la nouvelle version. Elle ajoute la référence au plat préparé, la clé de service et la vue de comptabilisation des portions. Les anciens repas restent inchangés.

## Vérification

1. Prévoir un reste de quatre portions pour deux adultes, un enfant à demi-portion et un invité. Vérifier la disponibilité de 0,5 portion depuis un deuxième compte.
2. Servir puis annuler. Le plat reste réservé au planning. Retirer ensuite le repas pour retrouver quatre portions libres. Le stock d’ingrédients reste identique.
3. Vérifier la déduction des seuls achats alimentaires du budget, le message pour les prix manquants et la conservation des verrous lors d’une relance.
