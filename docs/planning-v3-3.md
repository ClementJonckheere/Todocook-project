# Planning personnalisé du foyer

Ouvrir **Planning → Organiser ma semaine → Goûts, restrictions et temps disponible**. Choisir « Moi », un profil sans compte ou les invités. Cliquer sur **Enregistrer et recalculer** après modification. Les réglages sont partagés dans le foyer. Chaque compte modifie uniquement ses propres goûts et peut gérer les profils, les invités et les règles communes. Les invités partagent un réglage unique.

Les convives par défaut s’appliquent aux créneaux libres. Dans un repas, ouvrir « Convives » pour changer les présences et les portions de ce seul repas. Ces exceptions sont conservées pendant la simulation et enregistrées avec les repas validés. Un changement incompatible peut libérer un verrou.

## Comment les propositions sont choisies

- Les goûts orientent le classement. Les exclusions et les régimes écartent les correspondances détectées dans le titre et les noms d’ingrédients, même si le plat était verrouillé. Lorsqu’une restriction s’applique, le générateur écarte les restes, car la composition exacte du plat préparé peut différer de la recette actuelle.
- Les limites de temps concernent la préparation et la cuisson réunies. Une durée inconnue exclut la recette quand une limite est active. Un plat déjà préparé ne demande pas de nouvelle cuisson dans ce calcul.
- Les fréquences sont des objectifs souples pour les plats classables de la semaine. Une cible de zéro défavorise une catégorie. Pour exclure une catégorie, choisir le régime correspondant. Le classement est une estimation par mots-clés.
- Seules les propositions du générateur hebdomadaire sont concernées. Les plats déjà planifiés sont conservés. Les autres entrées manuelles et les exclusions du module de suggestions du soir restent indépendantes.

**Allergies** — Ce filtre ne garantit pas l’absence d’un allergène. Il peut manquer une appellation, un dérivé, une trace ou un ingrédient absent de la fiche. Vérifier les recettes et les emballages. Les données saisies sont visibles dans le foyer. Utiliser uniquement des noms d’aliments.

## Déploiement et contrôle

Appliquer la migration 040 avant mise en service. Les foyers existants commencent sans limite de durée ni objectif de fréquence. La révision évite l’écrasement de deux modifications simultanées. Le serveur vérifie à nouveau les restrictions et durées avant d’inscrire les repas.

Pour contrôler le parcours, exclure un aliment pour un profil à demi-portion, puis retirer le profil d’un seul dîner. Vérifier les propositions, le stock utilisé et les convives enregistrés. Relancer avec un plat verrouillé et une limite incompatible. Vérifier également qu’une seconde modification fondée sur une révision périmée est refusée.
