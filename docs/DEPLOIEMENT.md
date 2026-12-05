# Déploiement (Vercel + Neon)

TodoCook a besoin d'un serveur Node (routes `/api`, session, `src/proxy.ts`) et d'une base Postgres :
GitHub Pages, qui ne sert que des fichiers statiques, ne convient pas.

- **Application** : Vercel, région `fra1` (Francfort).
- **Base** : Neon, région AWS Europe (Frankfurt) `aws-eu-central-1`, Postgres 16.
- **Pipeline** : `.github/workflows/deploy.yml`. Après une CI verte sur `main`, il applique les
  migrations puis déploie sur Vercel. Le déploiement automatique de Vercel est coupé dans
  `vercel.json`, pour que l'application ne soit jamais déployée avant ses migrations.

## 1. Base Neon

1. Créer un projet sur neon.tech : Postgres 16, région **AWS Europe Central 1 (Frankfurt)**.
2. Dans *Connect*, relever deux chaînes de connexion :
   - **pooled** (hôte en `-pooler`) : utilisée par l'application ;
   - **direct** (case *Connection pooling* décochée) : utilisée pour les migrations, car leur
     verrou (`pg_advisory_lock`) doit tenir toute la session.

   Garder `?sslmode=require` à la fin des deux.

## 2. Projet Vercel

1. Sur vercel.com : *Add New… → Project*, importer `ClementJonckheere/Todocook-project`
   (framework détecté : Next.js). Le premier déploiement lancé par l'import peut échouer faute de
   variables : c'est normal.
2. *Settings → Environment Variables*, environnement **Production** :

   | Variable | Valeur |
   | --- | --- |
   | `DATABASE_URL` | chaîne Neon **pooled** |
   | `DB_AUTO_MIGRATE` | `false` (les migrations passent par le workflow) |
   | `APP_URL` | l'adresse publique, ex. `https://todocook.vercel.app` |
   | `APP_TIMEZONE` | `Europe/Paris` (facultatif, c'est la valeur par défaut) |
   | `BREVO_API_KEY`, `MAIL_FROM_EMAIL`, `MAIL_FROM_NAME` | pour l'e-mail « mot de passe oublié » (facultatif au début) |

   Ne pas définir `NEXT_PUBLIC_API_URL` : le site et l'API sont sur la même adresse.
3. *Settings → General* : relever le **Project ID** ; *Team Settings → General* : le **Team ID**
   (ou l'ID du compte personnel).
4. *Account Settings → Tokens* : créer un jeton (portée : ce compte ou cette équipe).

## 3. Secrets GitHub

Dans le dépôt : *Settings → Secrets and variables → Actions → New repository secret* :

| Secret | Valeur |
| --- | --- |
| `VERCEL_TOKEN` | le jeton Vercel |
| `VERCEL_ORG_ID` | le Team ID (ou l'ID du compte) |
| `VERCEL_PROJECT_ID` | le Project ID |
| `DATABASE_URL_UNPOOLED` | chaîne Neon **directe** |

Le job utilise l'environnement GitHub `production` (créé automatiquement au premier passage).
On peut y exiger une validation manuelle avant chaque déploiement (*Settings → Environments*).

## 4. Premier déploiement

*Actions → Déploiement → Run workflow*, case **seed** cochée : migrations, données de référence
(ingrédients et recettes), puis mise en ligne. L'adresse s'affiche dans le résumé du job.

Ensuite, chaque fusion sur `main` déploie automatiquement après la CI.

Pour un compte de démo, depuis un poste qui a la chaîne directe :

```bash
DATABASE_URL="<chaîne directe>" SEED_DEMO_EMAIL=demo@todocook.local SEED_DEMO_PASSWORD="<mot de passe>" npm run db:seed -- --demo
```

## 5. Application mobile

Construire l'app avec `EXPO_PUBLIC_API_URL` égal à l'adresse Vercel (ex. `https://todocook.vercel.app`).
