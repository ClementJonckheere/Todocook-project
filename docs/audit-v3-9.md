# TodoCook V3.9 — Audit des parcours familiaux

Revue du 1er janvier 2027 sur la base de la V3.8, PR nº 113. Périmètre principal de la PWA et des routes partagées. Les vérifications locales utilisent des foyers fictifs et une base PostgreSQL isolée.

## Constats et corrections

| Parcours | Constat en V3.8 | Changement vérifiable |
| --- | --- | --- |
| Planning, courses et garde-manger | Le planning comptait les besoins calculés, y compris les coches couvertes, et omettait les ajouts manuels. | Les trois écrans utilisent le même calcul du reste à acheter. Une hausse du besoin au-delà de la quantité cochée réactive l’article. |
| Synchronisation | Les besoins, ajouts et coches pouvaient être lus à trois instants différents. | Une lecture de la semaine dans une transaction PostgreSQL en lecture seule avec instantané stable. Les anciens points d’accès restent disponibles pour les clients existants. |
| Budget du planning | Un repas passé encore à servir figurait dans les courses mais pouvait manquer dans le calcul hebdomadaire. | Le calcul repart du début de la semaine et vérifie la disponibilité des lots à la date la plus tardive entre aujourd’hui et le repas. Les portions déjà consommées restent exclues. |
| Courses en magasin | Une écriture locale impossible pouvait sembler réussie. Des envois déjà préparés pouvaient continuer après effacement de la file. | Relire la coche persistée avant confirmation et vérifier sa version avant chaque nouvel envoi. Un refus de stockage annule le changement affiché. |
| Temps d’attente | Certaines lectures et coches pouvaient rester en attente pendant une mauvaise connexion. | Délais de 8 s pour la session des courses, 10 s par envoi de coche et 12 s pour les lectures modifiées. La copie de la semaine reste utilisable si elle existe. |
| Fiche de stock | Deux boutons pouvaient valider la même correction. Ouvrir une fiche recalculait les courses. | Un seul bouton de confirmation pendant la correction. L’ouverture actualise le stock seul. Les modifications enregistrées actualisent aussi les courses. |

## Vérifications et reproduction

- **Portions et unités.** Deux comptes, un enfant à ½ portion et deux invités demandent 4,5 portions de 0,1 kg. Avec 200 g disponibles, les deux comptes retrouvent 250 g manquants. Cocher ces 250 g, ajouter du savon et du papier, puis cocher le papier. Seul le savon reste à acheter. Un autre foyer ne reçoit aucune ligne.
- **Service et rangement.** Les suites existantes contrôlent le retrait unique en cas de service concurrent, le journal des membres, les restes, l’annulation du service, le rangement d’un paquet entier et la reprise d’un ticket sur deux appareils simulés.
- **Dates et prix.** Un repas non servi de 100 g avec une DLC dépassée et un ticket de 3 €/kg doit laisser 100 g à acheter et 0,30 € au budget. Les prix proviennent des tickets associés. Les achats manuels et les aliments sans prix peuvent rendre l’estimation incomplète.
- **Réseau.** Sur Chromium tactile simulé en 320 px sombre, créer deux articles manuels et interrompre la modification du premier. Un article reste à acheter dans le planning et le garde-manger du même appareil. Revenir aux courses avec le réseau, vérifier la coche serveur, provoquer une erreur 503 sur la lecture de la semaine, puis réessayer. La copie conserve la coche et les ajouts redeviennent disponibles à la reprise.
- **Charge.** La lecture des données des courses passe de trois requêtes HTTP à une sur les écrans Courses et Garde-manger. La vérification de session avant envoi et les achats récurrents restent séparés. Le compteur du planning reçoit désormais aussi les ajouts et les coches. Aucun gain de latence en production n’a été mesuré.

## Points à valider avant la V4

1. Sur un iPhone et un Android physiques, vérifier la mise en veille, le retour en ligne en magasin et un changement de foyer avec la PWA installée. Une coche locale reste propre à l’appareil tant que le serveur ne l’a pas reçue.
2. Sur un foyer de test hébergé, suivre la synchronisation pendant plus de cinq minutes, puis mesurer les temps de chargement avec une grande liste. Le test local de reprise ne couvre pas la rotation du flux sur Vercel.
3. Vérifier la concordance des paniers quand un repas déjà réservé en fin de semaine et un nouveau repas plus tôt se disputent des lots à dates différentes. La proposition réserve les plats existants avant de simuler les nouveaux. La liste définitive répartit les lots par date.
4. Le client natif Expo conserve ses écrans et ses lectures séparées. La nouvelle lecture groupée est utilisée dans la PWA. L’import de tickets et l’installation sur appareils physiques n’ont pas été rejoués de bout en bout durant cette revue.
