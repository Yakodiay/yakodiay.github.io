# Mise à jour du 4 décembre : à faire dans cet ordre

## Étape 1 : la base de données (2 minutes)
1. Supabase → votre projet → **SQL Editor** → **New query**.
2. Ouvrez le fichier `supabase/mise-a-jour-4-decembre.sql`, copiez tout, collez, cliquez **Run**.
3. Vous devez voir « Success ». (On peut le relancer sans risque.)

## Étape 2 : le site
1. Copiez tous les fichiers de ce zip dans votre dossier `yakodiay.github.io` (remplacer les fichiers existants).
   Le fichier `src/config.js` n'est pas dans le zip : votre clé reste en place.
2. GitHub Desktop → écrivez « Mise à jour 4 décembre » → **Commit to main** → **Push origin**.
3. Attendez 2 minutes, ouvrez https://yakodiay.github.io et rechargez la page.

## Espace Admin
- Il apparaît en bas (onglet **Admin**) uniquement quand vous êtes connecté avec maremouhamed77@gmail.com.
- Vous y voyez toutes les boutiques inscrites (activité, nombre de ventes, chiffre d'affaires) et votre prospection.
- Pour changer l'adresse admin (SQL Editor) :
  ```sql
  insert into public.admins(email) values ('nouvelle@adresse.com');
  delete from public.admins where email = 'maremouhamed77@gmail.com';
  ```

## Sécurité : 4 réglages à faire vous-même
1. Supabase → **Authentication** → **Sign In / Providers** → Email : mot de passe minimum **8**, cochez « lettres et chiffres ».
2. Activez la **double authentification** sur GitHub et sur Supabase (Profil → Security).
3. Ne donnez jamais la clé « secret » / « service_role » de Supabase à personne.
4. Quand vous aurez des clientes payantes : passez Supabase en **Pro (25 $/mois)** pour avoir les sauvegardes automatiques.

## Pour que je puisse publier directement à votre place
github.com/settings/installations → l'application Claude → **Configure** → ajoutez l'organisation **Yakodiay** avec accès en écriture.
