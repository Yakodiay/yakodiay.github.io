# Yakodiay v2

Caisse, stock et suivi des clientes pour les boutiques, utilisable sur téléphone et ordinateur.

- **Vente** : panier, scan de code-barres, vendeuse avec code PIN, paiement (Espèces, Wave, Orange Money, Free Money, Carte, À crédit), reçu PDF partageable sur WhatsApp, annulation.
- **Synthèse** : chiffre d'affaires par période, par moyen de paiement, par vendeuse, produits les plus vendus, ventes par jour, gestion de l'équipe.
- **Clients** : fiches clientes (achats, notes, relance WhatsApp) et prospects.
- **Produits** : catalogue avec photo, code-barres, stock, réassort, historique des mouvements.
- **Réglages** : informations du reçu, messages WhatsApp modifiables, export Excel, déconnexion.
- Plusieurs téléphones peuvent vendre en même temps : chaque vente est enregistrée d'un seul bloc par la base de données, les numéros de reçu ne se répètent jamais et le stock ne peut pas passer sous zéro.
- Sans réseau, la vente est gardée sur le téléphone et envoyée automatiquement au retour de la connexion.

## Organisation du projet

```
index.html               page d'entrée
src/config.js            ← URL et clé Supabase à renseigner
src/App.jsx              connexion / déconnexion
src/screens/             les écrans (Vente, Synthèse, Clients, Produits, Réglages)
src/components/          éléments réutilisables (boutons, fenêtres, scanner, reçu)
src/lib/                 données (store.jsx), reçu PDF, exports Excel, formats
supabase/schema.sql      base de données à exécuter dans Supabase
supabase/emails.md       emails en français + branchement Brevo
.github/workflows/       publication automatique sur GitHub Pages
```

## Mise en ligne

1. **Base de données** : Supabase > SQL Editor > collez `supabase/schema.sql` > Run.
2. **Clé** : dans `src/config.js`, collez votre clé « publishable » à la place de `COLLEZ_ICI_VOTRE_CLE_PUBLISHABLE`.
3. **GitHub** : remplacez le contenu du dépôt par ce dossier, puis Commit et Push.
4. **GitHub > Settings > Pages > Source** : choisissez **GitHub Actions**.
5. Chaque Push publie automatiquement le site (onglet **Actions** pour suivre).

## Travailler sur l'app sur son ordinateur (facultatif)

Avec Node.js installé : `npm install` puis `npm run dev`.
