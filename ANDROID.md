# Mettre Yakodiay sur le Play Store (application Android)

L'application est déjà prête à être installée (icônes, manifeste, mode hors ligne).
On la transforme en application Android avec **PWABuilder** (gratuit, fait par Microsoft).

## 0. Ce qu'il faut avant
- Le site à jour sur https://yakodiay.github.io (fichiers copiés + Commit + Push).
- Un compte **Google Play Console** : https://play.google.com/console (25 $ une seule fois, pièce d'identité demandée).
- Les liens à donner à Google :
  - Politique de confidentialité : https://yakodiay.github.io/confidentialite.html
  - Suppression de compte : https://yakodiay.github.io/supprimer-compte.html

## 1. Fabriquer l'application (10 minutes)
1. Ouvrez https://www.pwabuilder.com
2. Collez `https://yakodiay.github.io` puis cliquez **Start**.
3. Cliquez **Package For Stores** puis **Android** → **Generate Package**.
   - Package ID : `io.github.yakodiay.twa`
   - App name : `Yakodiay`
   - Laissez le reste par défaut → **Download**.
4. Vous recevez un fichier zip qui contient :
   - un fichier `.aab` (c'est l'application à envoyer à Google) ;
   - un fichier `signing.keystore` + `signing-key-info.txt` : **gardez-les précieusement** (clé USB + Google Drive). Sans eux, impossible de mettre à jour l'application.
   - un fichier `assetlinks.json`.

## 2. Supprimer la barre d'adresse dans l'application
1. Dans votre dossier GitHub `yakodiay.github.io`, créez le dossier `public/.well-known/`.
2. Mettez-y le fichier `assetlinks.json` reçu de PWABuilder.
3. Après l'envoi sur Google Play : Play Console → votre application → **Intégrité de l'application** → copiez l'empreinte **SHA-256** de la « clé de signature d'application » et ajoutez-la dans `assetlinks.json` (dans la liste `sha256_cert_fingerprints`, à côté de celle déjà présente).
4. Commit + Push.

## 3. Publier sur Google Play
1. Play Console → **Créer une application** (nom Yakodiay, gratuite, français).
2. Remplissez la fiche : description, icône (`public/icon-512.png`), captures (`public/screenshot-vente.png`, `public/screenshot-synthese.png`).
3. **Contenu de l'application** : confidentialité (lien ci-dessus), sécurité des données (email, nom/numéro des clientes, chiffré en transit, suppression sur demande), public cible 18 ans et plus.
4. **Test fermé** (obligatoire pour un compte personnel récent) : ajoutez **12 testeurs** (leurs adresses Gmail), envoyez le `.aab`, ils doivent garder l'application **14 jours**.
5. Ensuite : **Demander l'accès à la production** → Google vérifie (quelques jours) → l'application est sur le Play Store.

## Bon à savoir
- Les mises à jour du site arrivent **automatiquement** dans l'application : pas besoin de renvoyer un fichier à Google à chaque changement.
- iPhone : les clientes peuvent déjà l'installer depuis Safari → Partager → « Sur l'écran d'accueil ».
