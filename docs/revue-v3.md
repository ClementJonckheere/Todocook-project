# TodoCook V3.0 – Revue des parcours familiaux

La revue porte sur la PWA et les routes partagées à partir de la V2.9, avec les migrations 037 et 038. Aucune nouvelle migration. Le projet Expo conserve son interface.

## Constats et corrections

| Parcours | Problème observé | Comportement attendu en V3 |
| --- | --- | --- |
| Suggestions et carte du soir | Ajout personnel direct, sans examen du créneau | Ouvrir le planning avec la recette présélectionnée et le choix des convives. Si le créneau est occupé, proposer de remplacer ou de conserver le premier plat. |
| Remplacement | Les convives par défaut pouvaient faire disparaître les invités | Reprendre les participants et leurs portions quand le foyer n’a pas explicitement demandé une autre répartition. Refuser une version obsolète du créneau. |
| Tickets | Les modifications distantes restaient invisibles jusqu'au rechargement | Relire les données sur les événements du foyer. Différer les mises à jour pendant l’édition des associations. |
| Budget et suppression | Un ancien écran pouvait écraser une décision récente | Conserver le brouillon de l’objectif et vérifier le montant précédent ou la révision du ticket à l’écriture. Les clients antérieurs sans ces champs restent compatibles. |
| Catalogue | Chargement de fiches complètes, avec un sélecteur par ligne même fermée | Charger uniquement identifiant, nom et unité à la demande. Créer le sélecteur à l’ouverture du produit. |
| Accès en magasin | La liste partageait l’onglet du planning | Ouvrir Courses en un geste, retrouver le scanner et les tickets depuis Courses, Stock ou Accueil. |
| Recommandations | Deux interfaces concurrentes | Les anciens liens ouvrent les idées de repas de saison. L’ancienne API locale de similarité reste disponible pour compatibilité. |
| Lisibilité | Zoom mobile bloqué, couleurs incomplètes en mode sombre | Autoriser le zoom et renforcer le focus clavier et les contrastes sur les suggestions et la création de recette. |

## Vérifications reproductibles

Utiliser une base locale isolée, un catalogue de démonstration et deux comptes de test dans le même foyer.

1. Ouvrir Tickets sur les deux appareils. Saisir un objectif sans valider sur le premier. Modifier l’objectif sur le second. Le premier doit signaler le conflit sans perdre la saisie.
2. Enregistrer un ticket de 20 lignes sur le second. Sur le premier, ouvrir la modification. Aucun sélecteur d’ingrédient ne doit être monté avant d’ouvrir un produit. Une seule ligne ouverte doit créer un seul sélecteur. Ranger et vérifier les lignes traitées sur le second appareil.
3. Prévoir un dîner pour deux membres, un profil à demi-portion et un invité. Ouvrir les suggestions, choisir un autre dîner et sélectionner le remplacement. Vérifier les 3,5 portions et le créneau unique depuis le second compte.
4. Partir d’un stock vide. Ouvrir la liste, attendre sa sauvegarde hors connexion, couper le réseau et recharger. Rétablir la connexion, approvisionner les produits, servir le repas, rejouer la même demande puis annuler. Vérifier les quantités avant et après.
5. Contrôler les raccourcis, le renvoi des anciens liens et les largeurs de 320 et 375 pixels en mode mobile. Contrôler aussi les tests automatisés web et la compilation Android.

## Limites de validation

Les parcours ont été contrôlés sous Chromium avec une fenêtre mobile et une base PostgreSQL isolée. Les tests de repas et de stock combinent interactions d’interface et appels directs aux routes. Le service worker a été testé après une première visite en ligne. L’installation depuis Safari, l’accès à une caméra physique et la reprise après mise en veille sur téléphone restent à valider sur appareils réels. Cette revue fonctionnelle ne mesure pas la latence en production.
