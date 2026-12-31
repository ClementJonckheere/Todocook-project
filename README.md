# TodoCook

Assistant cuisine et nutrition : garde-manger, scanner de codes-barres (Open Food Facts),
suggestions de recettes, planning des repas avec portions, journal alimentaire,
objectifs nutritionnels personnalisés et listes de courses.

- **Web / PWA** : Next.js 16 (App Router, React 19) + routes API dans `src/app/api` ; Node.js 20.16 minimum
- **Base de données** : PostgreSQL 16 (driver `pg`, SQL écrit à la main, sans ORM)
- **Mobile** : Expo SDK 58 / React Native 0.88 dans `mobile/` (Node.js 22.13 minimum), qui consomme la même API

## V2.25 · Composer et remplacer un plat dans la PWA

Dans le planning, choisir « Ajouter un repas » puis « Composer mon plat ».
Sélectionner la base, la garniture et l’assaisonnement. Les légumes hors saison restent accessibles.
La composition s’effectue sur l’appareil. « Voir la recette » affiche les quantités et les étapes avant toute écriture.
La saisie libre reste disponible, par exemple « Pâtes au saumon avec des champignons et de la crème ».

Dans les options d’un plat, « Remplacer ce plat » reprend le créneau, les convives et les portions.
Vérifier puis confirmer. Si le repas a changé depuis l’ouverture, rouvrir ses options pour repartir de la dernière version.

## Planifier un dîner dans la PWA

Dans « Ajouter un repas », saisir par exemple « Je voudrais un poulet au curry thaïlandais avec du riz vendredi soir pour 4 personnes ».
Vérifier la proposition, les portions et les convives. Si le créneau est occupé, choisir le plat à remplacer ou conserver les deux.
La confirmation enregistre ensemble la recette éventuelle et le nouveau repas. Les courses sont recalculées à partir du planning et du stock.
Un repas déjà entamé ou associé à une préparation reste protégé.

La composition locale couvre certains currys, soupes, omelettes et plats de pâtes ou de riz aux légumes.
Pour les autres plats, utiliser le catalogue ou la création manuelle. Les nouvelles recettes sont privées ou partagées avec le foyer selon les convives.
Appliquer la migration 033 et disposer des ingrédients de référence pour le curry.

Les idées de la semaine utilisent le mois du repas et un calendrier indicatif pour la France métropolitaine.
Seuls les fruits et légumes reconnus sont filtrés. Les tomates fraîches sont proposées de juin à septembre.
Les conserves et sauces restent disponibles. La recherche explicite permet de choisir un produit hors saison.

## Démarrage rapide

```bash
cp .env.example .env.local
npm install
npm run db:up                      # Postgres via docker compose
npm run db:migrate                 # crée / met à jour le schéma
npm run db:seed                    # ingrédients et recettes de référence
npm run dev                        # http://localhost:3000
```

Pour avoir un compte prêt à l'emploi, avec un garde-manger et un planning de démonstration :

```bash
SEED_DEMO_PASSWORD=un-mot-de-passe npm run db:seed -- --demo   # demo@todocook.local
```

### Application mobile

```bash
cd mobile
npm install
npx expo start
```

En développement, l'application appelle l'API sur la machine qui lance Expo (port 3000).
Pour une autre adresse, définissez `EXPO_PUBLIC_API_URL` (voir `mobile/.env.example`).
On peut créer un compte depuis l'application (prénom, nom, email, mot de passe) : la session s'ouvre aussitôt
et le profil invite à renseigner âge, poids, taille et activité pour calculer les objectifs nutritionnels.

## Scripts

| Commande | Rôle |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js |
| `npm run lint` | ESLint 10 (`eslint-config-next/core-web-vitals`, configuration dans `eslint.config.mjs`) ; échoue au moindre avertissement (`--max-warnings 0`), en local comme en CI |
| `npm run typecheck` | Vérification TypeScript |
| `npm test` | Tests Jest. Les tests d'intégration (routes API, migrations) ne tournent que si `TEST_DATABASE_URL` est défini (**cette base est entièrement vidée**) |
| `npm run db:migrate` | Applique les migrations en attente |
| `npm run db:seed [-- --demo]` | Données de référence (et compte de démo) |

## Déploiement

Production sur Vercel avec une base Neon, déployée par GitHub Actions après une CI verte sur `main` : voir [docs/DEPLOIEMENT.md](docs/DEPLOIEMENT.md).

## Base de données

Le schéma est versionné dans `migrations/NNN_description.sql`. Chaque fichier est appliqué
une seule fois, dans une transaction, et enregistré dans la table `schema_migrations`.
Par défaut, les migrations en attente s'appliquent aussi au premier accès à la base
(`DB_AUTO_MIGRATE=false` pour désactiver ce comportement en production). `npm run db:migrate` et
`npm run db:seed` appliquent toujours les migrations, quel que soit ce réglage.

**Ajouter une migration** : créer `migrations/014_ma_modification.sql` (numéro suivant) et ne
jamais modifier une migration déjà appliquée.

Tables et vues utiles pour l'analyse SQL :

- `consumed_daily_totals` (vue) : calories et macros réellement consommées par utilisateur et par jour
  (repas planifiés marqués comme mangés + journal alimentaire)
- `meal_plans` : planning des repas, portions prévues et consommées, valeurs nutritionnelles figées au moment de la consommation
- `food_journal` : aliments consignés hors recettes (grammes + valeurs pour 100 g)
- `legacy_daily_logs` : ancienne saisie manuelle des totaux, conservée en lecture seule

Toutes les colonnes `date` sont de type `DATE`.

### Dates et fuseau horaire

- Les jours (planning, journal, totaux) sont des dates calendaires **dans le fuseau de l'utilisateur** :
  c'est toujours le client (web ou mobile) qui calcule « aujourd'hui » et l'envoie à l'API
  (`date`, `startDate`/`endDate`, `end` pour `/api/daily-logs?days=N`). Le serveur n'utilise jamais
  `CURRENT_DATE`, qui dépend du fuseau du serveur Postgres.
- Le driver renvoie les colonnes `DATE` telles quelles (`AAAA-MM-JJ`), sans conversion en objet `Date`.
- Quand le client ne fournit pas de date (ancienne version de l'application, données de démo), le serveur
  utilise le fuseau `APP_TIMEZONE` (par défaut `Europe/Paris`, `src/lib/timezone.ts`).
- Les écrans qui restent ouverts passent au jour suivant à minuit et au retour de l'application au premier
  plan (`useToday`, web et mobile).

## Authentification

- Sessions opaques stockées en base (`sessions`, seule l'empreinte SHA-256 du token est conservée),
  valables 7 jours et révoquées à la déconnexion.
- Web : cookie `httpOnly`. Mobile : en-tête `Authorization: Bearer <token>`, le token étant
  enregistré dans le trousseau sécurisé de l'appareil (`expo-secure-store`).
- Toutes les routes API exigent une session, sauf `auth/login`, `auth/register`, `auth/logout`
  et `nutrition/calculate`.
- Connexion limitée à 10 tentatives / 15 min (par IP et par email), inscription à 5 / heure par IP.
  Ce compteur est en mémoire : avec plusieurs instances, il faudra le déplacer dans Redis ou Postgres.

## Import de tickets de caisse (web et PWA)

Depuis **Scanner** ou **Liste de courses**, ouvrir **Importer un ticket de caisse**.
Photographier un ticket, sélectionner jusqu’à six captures dans l’ordre ou ouvrir un
PDF de huit pages maximum depuis les fichiers du téléphone. Limites de 15 Mo par
fichier et 30 Mo au total. Privilégier JPEG, PNG ou WebP. La lecture HEIC dépend
du navigateur. Pour un PDF protégé, utiliser des captures ou une copie déverrouillée.

PDF.js lit les lignes par position. Tesseract.js lit en français les images et les
pages sans texte exploitable. Si seul un en-tête est reconnu, réimporter le PDF
avec l’option de lecture de chaque page comme image. Vérifier les montants et les
quantités. Le retrait des chevauchements entre pages est facultatif. Copier le
texte corrigé avant de quitter la page pour en garder une copie locale.

### V2.5 · Budget alimentaire

La migration 034 ajoute le budget et les tickets du foyer. Le lecteur de lignes structurées cible
les tickets Auchan en français avec magasin, horodatage, caisse, articles et total.
Les autres mises en page restent lisibles en texte brut. Plusieurs captures complètes peuvent être importées ensemble.
Vérifier les quantités, les montants et les catégories avant validation. La date, l’heure, le magasin et le total
identifient les doublons dans le foyer. Les fichiers, le texte brut et la partie paiement restent sur l’appareil.
Seul un ticket confirmé envoie les champs de vente et les lignes vérifiées, sans modifier le stock.

Dans « Budget du foyer », régler l’objectif hebdomadaire, consulter les 200 derniers tickets,
rechercher un produit ou une enseigne, modifier les catégories et associations ou supprimer un ticket.
Pour un prix exploitable, associer la ligne à un ingrédient et confirmer la quantité totale dans son unité.
Le dernier prix connu par unité alimente les estimations de la liste de courses et du planning hebdomadaire.
Le coût par portion couvre les ingrédients de la recette. Le panier déduit le stock et tient compte des formats.
L’objectif oriente le classement des menus. Il ne garantit pas un prix en magasin et les prix manquants sont signalés.

Les commandes `npm run dev` et `npm run build` préparent les fichiers locaux dans
`public/receipt-assets`. Utiliser ces commandes pour inclure les moteurs dans le
déploiement. La première lecture nécessite une connexion pour charger les moteurs
depuis le domaine de l’application. Les images et PDF restent dans le navigateur.

## Tests

```bash
TEST_DATABASE_URL=postgresql://todocook:todocook@localhost:5432/todocook_test npm test
```

- `src/__tests__/*.test.ts` : bibliothèques (nutrition, schémas, sessions…) et migrations.
- `src/__tests__/api/*.test.ts` : routes API appelées directement avec de vraies requêtes, contre
  Postgres (harnais : `src/__tests__/support/api-harness.ts` ; seul `next/headers` est simulé).
  Ils couvrent l'authentification de chaque route protégée, l'isolation des données entre
  utilisateurs (recettes privées, listes, planning, journal, export, recommandations), le
  planning et le journal, le garde-manger et la liste de courses, l'import/export, le scanner (Open Food Facts simulé) et le proxy.
- Les tests s'exécutent en série : ils partagent la même base.

### Parcours familial dans Chromium

Utiliser une base locale jetable avec `DATABASE_URL` et deux comptes créés par le test.
Exécuter `npm run db:migrate`, `npm run db:seed`, `npm run build` puis `npm start`.
Dans un environnement Python 3.9+ avec Playwright et Chromium installés, lancer
`python scripts/check-family.py --port 3000`. La variable facultative `CHROMIUM_PATH`
permet de préciser le chemin d’un navigateur existant. Ce test contrôle la reprise
après une ouverture hors ligne, les courses liées à une recette privée, les erreurs
du profil et la déconnexion après une panne simulée.

## En-têtes de sécurité

Toutes les réponses portent des en-têtes de sécurité (`src/lib/security-headers.ts`, appliqués par `next.config.ts`) :

- **Content-Security-Policy** : ressources limitées au site (images Open Food Facts en plus), `object-src 'none'`,
  `frame-ancestors 'none'` (le site ne peut pas être affiché dans une iframe), `form-action` et `base-uri` limités
  au site. `script-src` garde `'unsafe-inline'` : une CSP à nonce imposerait le rendu dynamique de chaque page.
  `'unsafe-eval'` et les WebSockets ne sont autorisés qu'en développement.
- **Strict-Transport-Security** (2 ans) et `upgrade-insecure-requests` uniquement si `APP_URL` est en `https://` :
  un serveur lancé en HTTP (test sur le réseau local) reste utilisable.
- `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `Cross-Origin-Opener-Policy: same-origin`, `Permissions-Policy` (caméra autorisée pour le scanner, le reste coupé).
- Réponses de l'API : `Cache-Control: no-store`. En-tête `X-Powered-By` supprimé.

Pour afficher des images d'un autre domaine, ajouter celui-ci à `IMAGE_HOSTS`.

## Gestion du compte

- **Profil (web et mobile)** : changer d'adresse e-mail ou de mot de passe (mot de passe actuel requis ;
  les autres appareils sont déconnectés), supprimer son compte (mot de passe + saisie de « SUPPRIMER »).
- **Suppression** : toutes les données de l'utilisateur sont effacées. Ses recettes sont supprimées, sauf
  une recette publique utilisée par d'autres (planning, favori, note), conservée mais anonymisée.
- **Mot de passe oublié** : `/mot-de-passe-oublie` envoie un lien valable 1 heure et utilisable une fois
  (`/reinitialiser-mot-de-passe`) ; la réponse est la même que le compte existe ou non. Après
  réinitialisation, toutes les sessions sont révoquées.
- **E-mails** : envoyés via l'API Brevo (`BREVO_API_KEY`, `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME`). `APP_URL`
  est obligatoire en production : les liens ne sont jamais construits à partir de l'en-tête `Host` de la
  requête. Sans clé, en développement, le lien est affiché dans la console du serveur.

## Validation des requêtes

Chaque route API valide son corps, ses paramètres d'URL et sa query string avec [zod](https://zod.dev),
via `parseJsonBody`, `parseQuery` et `parseWith` (`src/lib/api-validation.ts`). Les schémas sont
regroupés dans `src/lib/schemas.ts`. En cas d'erreur, la réponse est un `400` (ou `413` si le corps
dépasse la taille autorisée) au format `{ "error": "premier message", "errors": [{ "field", "message" }] }`.

## Export et import

`GET /api/export` produit un fichier JSON de toutes les données de l'utilisateur ; `POST /api/import`
n'en réimporte que les recettes (2 Mo et 200 recettes maximum, en une seule transaction). Les ingrédients
sont rattachés au catalogue par nom exact ; ceux qui n'y figurent pas sont listés dans la réponse. Une
recette déjà possédée sous le même nom n'est pas recréée : réimporter le fichier après avoir ajouté les
ingrédients manquants au catalogue la complète (si tous ses ingrédients actuels figurent dans le fichier).

## Recettes de l'utilisateur

« Mes recettes » (profil, web et mobile) liste les recettes créées ou importées : modification
(`PUT /api/recipes/[id]`, réservée à leur créateur) et suppression. La modification remplace les
ingrédients et recalcule les valeurs nutritionnelles ; les repas déjà consommés gardent les valeurs
figées au moment du repas, les repas seulement prévus suivent la recette. Une recette publique utilisée
par d'autres ne peut pas redevenir privée.

## Garde-manger et liste de courses

- **Repas mangé** : marquer un repas planifié comme mangé (`PATCH /api/meal-plans`) retire du garde-manger
  les ingrédients de la recette, au prorata des portions (`src/lib/pantry-sync.ts`). Les unités sont converties
  quand c'est possible (g/kg, œufs en pièces ↔ grammes, ml ↔ g pour l'huile et le lait) ; sinon l'ingrédient
  n'est pas déduit et la réponse le signale. Le stock ne descend jamais sous zéro.
- **Écran du journal** : navigation par jour (jamais dans le futur), total et reste par rapport à l'objectif, ajout par
  recherche ou scanner, aliments récents en un appui (`GET /api/food-journal/recent`), saisies groupées par repas avec
  les repas planifiés mangés, fiche pour modifier ou supprimer une saisie.
- **Journal alimentaire** : une saisie peut être « prise dans le garde-manger » (case proposée quand l'aliment est
  en stock, cochée par défaut ; `from_pantry` dans `POST`/`PATCH /api/food-journal`). Les grammes sont retirés du
  stock (convertis dans son unité). Modifier la saisie recalcule le retrait, la supprimer le remet (migration 011).
  Sans `from_pantry`, comme avec les anciennes versions de l'application, rien n'est retiré.
- **Réversible** : la quantité réellement retirée est enregistrée sur le repas (`meal_plans.pantry_deducted`,
  migration 008) avec son unité (migration 012). Ajuster les portions ou annuler la consommation remet d'abord ce qui
  avait été retiré, converti dans l'unité actuelle du stock (100 g rendus à un stock racheté en kg = 0,1 kg) ; si la
  conversion est impossible, la réponse le signale (`not_restored`). Les quantités sont arrondies à 3 décimales.
- **Lieu et type de date** (migration 013) : chaque ligne est « frais » ou « congelateur » (un aliment peut avoir
  les deux) et sa date peut être une DLC (« à consommer jusqu'au » : ne plus consommer après) ou une DDM (« de
  préférence avant » : encore consommable après). `POST /api/pantry/move` congèle une partie (+6 mois par défaut,
  « de préférence avant ») ou la décongèle (au frais, à consommer sous 2 jours). Par sécurité, l'API refuse de
  congeler après une DLC dépassée, ou une date dépassée dont le type est inconnu. En cas de regroupement, la date
  la plus proche est conservée avec son propre type. Repas, journal et suggestions de dîner ne puisent que dans le
  frais ; la liste de courses compte aussi le congelé.
- **Scanner** : la taille de l'emballage fournie par Open Food Facts (« 500 g », « 75 cl », « 4 x 125 g ») est
  enregistrée en g ou ml dans le catalogue (`ingredients.package_quantity` / `package_unit`, migration 010). L'ajout au
  garde-manger se fait en nombre d'emballages (converti en g/ml), ou en poids/volume saisi si la taille est inconnue,
  avec une date de péremption facultative. Un seul écran sert les deux parcours : la bascule « Au garde-manger /
  Au journal » part de l'écran d'origine (`/scanner?from=journal&date=…`), et le bouton annonce ce qui sera
  enregistré (« Ajouter 800 g au garde-manger », « Ajouter 73 g au journal »). La caméra s'ouvre d'elle-même et le
  scan reprend après chaque ajout.
- **Unités** : un aliment n'a qu'une ligne et une unité dans le garde-manger. Ce qu'on ajoute est converti dans l'unité
  du stock existant (kg → g, œufs en grammes → pièces…) ; si c'est impossible, l'API répond `409` au lieu de mélanger
  les unités. Un stock épuisé repart de zéro avec la nouvelle unité.
- **Dates de péremption** : chaque aliment peut avoir une date (`expires_at`, type `DATE`, migration 009), saisie
  ou modifiée dans le garde-manger (`PATCH /api/pantry`, `null` pour l'effacer). Quand on ajoute un aliment déjà
  présent, la date la plus proche est conservée (sauf si le stock était épuisé). Les aliments périmés ou qui expirent
  dans les 3 jours apparaissent dans « À consommer en priorité », et les suggestions de recettes mettent en avant
  celles qui utilisent des aliments à consommer bientôt (pas ceux déjà périmés).
- **Liste de courses** : seules les portions restant à manger (prévues − consommées) sont comptées, et le stock
  d'un ingrédient n'est décompté qu'une fois, même s'il apparaît dans plusieurs recettes avec des unités différentes.

## Valeurs nutritionnelles des recettes

Les calories et macros d'une recette sont celles de la recette entière, calculées à partir de ses
ingrédients (`computeRecipeNutrition`, `src/lib/recipe-nutrition.ts`) : création de recette, données de
référence (`db:seed`) et migration 006 utilisent le même calcul. L'application divise par le nombre de
portions pour l'affichage, le planning et le journal.

## Design

Direction « frais, calme, tactile » (maquette de référence partagée séparément) :

- **Couleurs** (`tailwind.config.ts`) : `primary` = vert herbe (actions, progression), `accent` = abricot (péremption,
  manquants), `warm` = fond sauge et gris doux, `ink` / `muted` pour le texte. Les noms historiques sont conservés :
  toutes les pages ont adopté la palette.
- **Typographie** : Inter (texte) et Bricolage Grotesque (titres, `font-display`), servies par le site lui-même
  (`@fontsource-variable`, compatible avec la CSP) ; chiffres à chasse fixe avec `font-numeric`.
- **Navigation** : barre flottante à 5 onglets (Accueil, Planning, Scanner, Stock, Journal) ; les courses dépendent du
  planning, le profil s'ouvre depuis l'avatar de l'accueil.
- **Composants** : `ui/BottomSheet` (panneau qui remonte, Échap pour fermer), `RecipeSheet` (fiche recette),
  `home/TonightCard` (carte « Ce soir » à trois états), `home/CalorieRing`.
- **Fluidité** : mises à jour optimistes (« J'ai mangé » s'affiche avant la réponse du serveur et revient en arrière en
  cas d'échec), squelettes de chargement, animations courtes désactivées si `prefers-reduced-motion`.

## Structure

```
migrations/          schéma SQL versionné
scripts/db.ts        CLI migrate / seed
src/app/             pages Next.js et routes API
src/lib/             accès base, auth, nutrition, portions, recommandations…
src/__tests__/       tests Jest
mobile/              application Expo
```

## Installer TodoCook sur un téléphone

Déployer le site Next.js à la racine d’un domaine HTTPS. Vérifier que `/installer`,
`/manifest.json`, `/sw.js` et les icônes sont accessibles sans compte. Depuis la page
de connexion ou le profil, ouvrir le guide et copier le lien public `/installer`.
Ce lien ne donne aucun accès au foyer. Envoyer séparément une invitation personnelle.

- **iPhone ou iPad** — Dans Safari, choisir **Partager**, **Sur l’écran d’accueil**,
  puis **Ouvrir comme app web** si proposé et **Ajouter**.
- **Android** — Dans Chrome, utiliser **Installer sur Android** si disponible,
  ou ouvrir le menu ⋮ et choisir l’installation depuis le menu de l’écran d’accueil.
- **Première ouverture** — Lancer TodoCook depuis son icône, se connecter puis
  ouvrir la liste de courses en ligne. En mode avion, relancer depuis l’icône et
  vérifier que le lien vers la dernière liste enregistrée fonctionne.
- **Mises à jour** — Les pages sont chargées en ligne en priorité. Quand un nouveau
  service worker prend le relais, enregistrer les saisies avant de choisir **Recharger**.
  Le bouton **Plus tard** permet de poursuivre la saisie.

## Foyers sur le web et la PWA

La migration 027 crée un foyer individuel pour chaque compte existant. Les inscriptions ultérieures
obtiennent ce même espace à la création du compte, y compris depuis Expo. La gestion se fait dans
**Profil → Mon foyer**. Sauvegarder la base puis appliquer les migrations 027 et 028 avant de lancer cette version.

1. Renommer le foyer puis choisir **Créer un lien**. Copier le lien avant de quitter la page.
2. Transmettre ce lien en privé à une seule personne. Il expire après 48 heures. Son destinataire peut
   se connecter ou créer un compte. Le prénom sera visible dans le foyer après confirmation.
3. Vérifier le compte et le nom du foyer avant de choisir **Rejoindre le foyer**. L'ancien foyer
   individuel est archivé et ses invitations sont annulées. Les données personnelles restent liées au compte.
   Une personne ayant déjà des profils ou d'autres membres doit d'abord organiser son départ.
4. Les nouveaux membres apparaissent automatiquement dans le foyer. Le propriétaire peut déléguer le droit
   d'inviter et le retirer à tout moment. Les profils sans compte ne peuvent pas se connecter.

Le propriétaire peut retirer un membre, transférer son rôle ou dissoudre le foyer. Lors d'un transfert,
les invitations sont annulées. Lors d'une dissolution, les profils sans compte disparaissent et
chaque membre retrouve un foyer individuel. La suppression du compte propriétaire transfère le rôle
au membre restant le plus ancien, ou supprime le foyer s'il n'y a aucun autre membre.

Les liens sont à usage unique et ne sont pas liés à une adresse électronique. Toute personne disposant
du lien peut l'accepter avec son compte. En cas d'erreur, révoquer le lien ou retirer le membre.
Le secret figure après le caractère # dans le lien, seule son empreinte est enregistrée en base.

### Synchronisation entre appareils (web et PWA, migrations 031 et 032)

Après sauvegarde, exécuter `npm run db:migrate` avant de démarrer la nouvelle version.
La migration 032 actualise les courses après modification d’une recette privée déjà planifiée.
Chaque processus Next.js avec des abonnés utilise une connexion PostgreSQL dédiée à LISTEN.
Si DATABASE_URL utilise un pool par transaction, définir DATABASE_LISTEN_URL vers la même
base en connexion directe ou via un pool par session.

Pour `/api/household/events`, laisser passer le flux SSE sans mise en mémoire tampon
ni cache et prévoir un délai d’inactivité supérieur à 20 secondes.
Sur Vercel, la fonction du flux est limitée à 300 secondes (`maxDuration`). Le serveur
propose un relais après 240 secondes (`KITCHEN_STREAM_SECONDS` pour un autre délai, à garder
sous la limite de l’hébergeur) : l’appareil ouvre le flux suivant et ne ferme l’ancien qu’une
fois le nouveau prêt, sans rechargement des écrans. À l’ouverture, le serveur vérifie que
LISTEN reçoit bien un NOTIFY envoyé par DATABASE_URL. Sinon (pool par transaction, autre base),
il l’écrit dans les journaux et les appareils relisent les données toutes les minutes. Après validation
des écritures, le serveur signale les rubriques modifiées. Les écrans relisent les données
avec les droits du compte connecté. Au retour au premier plan ou après une coupure,
les écrans se resynchronisent. Si le flux échoue, l’application vérifie la session
et actualise les données entre les tentatives de reconnexion.

### Utiliser la cuisine commune (migration 028)

- Le stock initial est celui du propriétaire. Les membres voient et modifient le même garde-manger,
  le congélateur, les lots, les courses de la semaine, les ajouts, les coches et les pense-bêtes.
- Les repas personnels restent individuels. Les besoins des repas planifiés dans le foyer sont additionnés
  avant de déduire le stock commun. Même pour une recette privée, ses ingrédients peuvent donc apparaître
  dans les courses. Pour un repas pris ensemble, utiliser le planning familial ci-dessous.
- Dans **Mes recettes**, choisir **Partager avec le foyer** pour rendre une recette privée consultable.
  Les préparations issues des recettes publiques ou partagées sont accessibles aux membres.
  Le journal, le poids et les objectifs nutritionnels restent personnels.
- En rejoignant un foyer, les données de cuisine antérieures restent dans un espace séparé, y compris
  pour les invités déjà présents lors de la migration. Après un départ, le compte récupère son espace.
  Ses anciens repas restent au calendrier sans alimenter les courses du nouveau foyer.
  En cas de dissolution, le propriétaire conserve la cuisine commune.

### Planning familial (migrations 029 et 030)

- Dans **Planning → Ajouter un repas**, la rubrique **Pour qui ?** présélectionne tous les membres et les
  profils sans compte. Décocher une personne absente, ajuster une part (½ portion pour un enfant) et
  ajouter des invités. Le total des portions sert à la liste de courses commune, compté une seule fois.
  Si seul l'auteur mange, le repas reste personnel comme avant.
- Le repas apparaît chez tous les membres avec la mention **Foyer**, même chez ceux qui n'y mangent pas.
  Chaque membre qui mange le retrouve dans son propre planning ; ses calories ne comptent que sa part.
  Une recette privée doit d'abord être partagée avec le foyer (Mes recettes).
- **Repas servi** (le jour même ou après) retire les ingrédients du garde-manger une seule fois pour tout
  le repas et inscrit la portion de chaque membre dans son journal. On peut indiquer plus de portions
  cuisinées : le reste est gardé au frais ou au congélateur comme plat préparé. Le premier « J'ai mangé »
  d'un membre sert aussi le repas pour tout le monde, y compris depuis l'application Expo.
- Chacun corrige sa propre portion depuis le repas. **Annuler le service** remet les ingrédients en stock
  tant que le reste n'a été ni prévu ailleurs ni jeté. Les convives se modifient tant que le repas n'est
  pas servi. Un membre qui quitte le foyer est retiré des repas pas encore servis.
- La portion habituelle d'un profil sans compte se règle dans **Profil → Mon foyer** (propriétaire).
  L'écran dédié au planning familial n'existe pour l'instant que sur la PWA.
- Une même personne ou un même profil ne peut pas figurer dans deux repas familiaux avec la même
  recette au même créneau le même jour. Modifier les convives du premier repas pour ajuster les parts.
  Les invités anonymes sont comptés en portions. Le plat entier est limité à 100 portions.
- Si le chargement du foyer échoue, réessayer ou choisir explicitement **Prévoir pour moi seul**.
  Un repas non servi disparaît quand son dernier convive quitte le foyer, sauf s’il reste des invités.

### Prévoir un repas en français (web et PWA)

Dans **Planning → Ajouter un repas** ou dans la recherche de l’accueil, saisir une recette, un ingrédient
ou une phrase. Par exemple « Saumon demain midi pour quatre personnes », « Crêpes samedi matin pour
moi et Léo » ou « Pâtes le 12 janvier au dîner avec deux invités ».

1. Choisir une recette existante parmi les résultats. En son absence, utiliser **Créer une recette**.
2. Vérifier la date, le créneau et les convives. Un jour de semaine seul désigne sa prochaine occurrence,
   aujourd’hui compris. Sans jour ni créneau, la proposition est le dîner du jour sélectionné.
3. Vérifier les parts puis confirmer. Les courses de la semaine sont recalculées en tenant compte du stock.

Le décompte porte sur les personnes. Un profil à demi-portion compte pour une personne. Au-delà du foyer,
les personnes supplémentaires sont proposées comme invités. Si le nombre est inférieur ou si un prénom est
ambigu, sélectionner les convives manuellement. Les parts restent modifiables avant validation.

La phrase est analysée sur l’appareil avec des règles françaises, un repas à la fois. Les nombres de un à
douze peuvent être écrits en lettres. Le sélecteur charge les titres et ingrédients des recettes accessibles.
Aucun service d’IA, nouvelle clé ou migration supplémentaire n’est requis.

## V2.3 · Générer ma semaine

Dans le planning de la PWA, ouvrir la semaine souhaitée et toucher « Générer ma semaine ».
Choisir les dîners, les déjeuners ou les deux, puis ajuster si besoin les convives communs à tous les nouveaux repas.
Les créneaux passés et les repas déjà enregistrés sont préservés.
Dans l’aperçu, le cadenas protège une proposition pendant les relances. On peut aussi changer une seule idée ou passer un créneau.

L’algorithme local utilise les recettes publiques et partagées du foyer. Il écarte les produits frais identifiés hors saison,
réserve les stocks destinés aux repas existants et privilégie les lots proches de leur échéance.
Il varie les ingrédients et évite les doublons de noms. Si le catalogue ne suffit pas, certains créneaux restent libres.
Les propositions peuvent nécessiter des achats. Seule la validation crée des repas du foyer, en une transaction,
et les ingrédients manquants apparaissent dans les courses de la semaine. Aucun stock n’est consommé lors de la planification.

## V2.4 · Formats d’achat et restes dans la PWA

La liste cumule les ingrédients des repas et déduit le stock utilisable. Sous un article, ouvrir le format pour ajuster la taille du paquet et cocher la quantité achetée. Le format scanné est prioritaire. Les formats du catalogue générique sont indicatifs.
Pour le vrac, cocher directement la ligne. Le rangement reste une confirmation séparée, avec la quantité modifiable.

Le planning favorise les plats qui peuvent finir les paquets prévus pour la semaine.
Le surplus est une estimation, sans ajout automatique au stock. Le format saisi en magasin sert à cette coche et ne modifie pas le catalogue.

Dans « Générer ma semaine », sélectionner son propre compte seul pour proposer les restes du foyer au frais.
Les portions libres sont réparties jusqu’à leur date limite, avec une option pour désactiver la réutilisation.
Ces réservations individuelles ne demandent aucun nouvel achat. Les repas à plusieurs restent des recettes à cuisiner.
Les plats congelés sont disponibles après décongélation dans leur fiche.

### V2.6 — Des tickets au garde-manger

Appliquer la migration 035 après la 034. Pour un nouveau ticket, TodoCook reprend
la dernière association du même magasin et du même libellé parmi les 200 tickets
affichés du foyer, par date d’achat. Les chiffres sont conservés. Une ligne sans
association dans le dernier achat écarte les anciennes propositions. Le poids ou
le volume est prérempli si le format correspond à la quantité par article validée.
Pour le vrac, ouvrir la ligne pour vérifier la suggestion. Aucun service d’IA.

Enregistrer le ticket, puis ouvrir « Ranger au garde-manger » directement ou dans
« Budget du foyer ». Décocher les produits déjà ajoutés par un autre moyen, ajuster
les quantités, la destination et la date éventuelle, puis confirmer. Les lignes
décochées restent disponibles. La quantité confirmée clôture chaque ligne choisie.
Deux membres ne peuvent pas ranger deux fois la même ligne d’un ticket conservé.
Corriger le stock dans le garde-manger si nécessaire. Supprimer le ticket conserve
le stock mais efface sa trace de rangement, y compris en cas de réimport.

### V2.7 — Tickets et liste de courses

Appliquer la migration 036 après la 035. À la confirmation du rangement, choisir
la semaine des courses (la semaine en cours par défaut). Le ticket enregistré
seul ne change ni les quantités ni les coches.

- Les lots couvrent en priorité les repas, en tenant compte des dates. Le reste
  à acheter réapparaît décoché. Le surplus réduit les ajouts du catalogue de la
  semaine dans l’ordre d’ajout. Un ajout sans quantité absorbe le surplus restant.
  Les textes libres et les unités incompatibles ne sont pas rapprochés.
- Après un rangement via la liste, un nouvel import du même ingrédient pour
  la même semaine demande si c’est le même achat ou une quantité supplémentaire.
  Le premier choix clôture la ligne du ticket sans remettre le produit en stock.
  Pour un achat partiellement rangé, ajouter seulement la quantité manquante.
- Cette détection commence à la migration 036. Elle ne couvre pas les entrées
  directes dans le garde-manger ni les autres semaines. Après confirmation,
  ouvrir « Voir les courses restantes » pour retrouver la semaine choisie.

### V2.8 — Dates et gaspillage

Appliquer la migration 037. Sur les tickets, une proposition de date exige deux
jours d’achat antérieurs distincts pour le même produit, magasin et ingrédient.
Les cinq derniers relevés au frais avec type explicite doivent être cohérents.
Le calcul utilise la médiane basse des durées observées, à partir de la date
d’achat. Toujours vérifier l’étiquette. Sans validation, la proposition reste
hors du stock. Les dates de congélation sont exclues de ce calcul.

Le tableau de bord signale les lots à trois jours ou moins et les dates dépassées.
Les liens anti-gaspi privilégient les recettes de saison réalisables avec le stock.
Le planning hebdomadaire tient compte du délai et privilégie les DLC à délai égal.
Une suggestion de congélation est proposée pour le pain acheté le jour même.

Le bilan du foyer additionne les pertes chiffrées depuis la migration. Les prix
des tickets disponibles à la date du geste sont figés au moment du retrait.
Les plats sans prix complet sont comptés séparément. L’annulation retire le montant.
Les journaux personnels restent individuels.
