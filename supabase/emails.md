# Emails automatiques en français (Supabase)

À coller dans **Supabase > Authentication > Emails > Templates**.
Ne supprimez pas les `{{ ... }}` : Supabase les remplace automatiquement.

---

## Confirm sign up (confirmation d'inscription)

**Subject :**

```
Confirmez votre compte Yakodiay
```

**Message body :**

```html
<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#1d1a20">
  <h2 style="color:#A7103C;margin-bottom:4px">Bienvenue sur Yakodiay</h2>
  <p>Merci d'avoir créé le compte de votre boutique.</p>
  <p>Pour activer votre compte, touchez le bouton ci-dessous :</p>
  <p style="text-align:center;margin:28px 0">
    <a href="{{ .ConfirmationURL }}" style="background:#A7103C;color:#fff;padding:14px 24px;border-radius:12px;text-decoration:none;font-weight:bold">Confirmer mon compte</a>
  </p>
  <p style="color:#6e6676;font-size:13px">Si vous n'avez pas créé de compte Yakodiay, ignorez simplement cet email.</p>
</div>
```

---

## Reset password (mot de passe oublié)

**Subject :**

```
Changer votre mot de passe Yakodiay
```

**Message body :**

```html
<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#1d1a20">
  <h2 style="color:#A7103C;margin-bottom:4px">Mot de passe oublié ?</h2>
  <p>Vous avez demandé à changer le mot de passe de votre compte Yakodiay.</p>
  <p style="text-align:center;margin:28px 0">
    <a href="{{ .ConfirmationURL }}" style="background:#A7103C;color:#fff;padding:14px 24px;border-radius:12px;text-decoration:none;font-weight:bold">Choisir un nouveau mot de passe</a>
  </p>
  <p style="color:#6e6676;font-size:13px">Si vous n'êtes pas à l'origine de cette demande, ignorez cet email : votre mot de passe ne change pas.</p>
</div>
```

---

## Change email address (changement d'adresse email)

**Subject :**

```
Confirmez votre nouvelle adresse email
```

**Message body :**

```html
<div style="font-family:Arial,sans-serif;max-width:480px;margin:auto;color:#1d1a20">
  <h2 style="color:#A7103C">Nouvelle adresse email</h2>
  <p>Confirmez le passage de {{ .Email }} à {{ .NewEmail }} pour votre compte Yakodiay :</p>
  <p style="text-align:center;margin:28px 0">
    <a href="{{ .ConfirmationURL }}" style="background:#A7103C;color:#fff;padding:14px 24px;border-radius:12px;text-decoration:none;font-weight:bold">Confirmer</a>
  </p>
</div>
```

---

# Envoyer beaucoup d'emails : brancher Brevo (gratuit)

Le service d'emails intégré à Supabase n'envoie que **très peu d'emails par heure**.
Dès que plusieurs boutiques s'inscrivent, branchez un vrai service d'envoi :

1. Créez un compte gratuit sur **brevo.com** (300 emails par jour offerts).
2. Dans Brevo : **Senders, Domains & Dedicated IPs** > ajoutez et validez votre adresse d'envoi
   (idéalement une adresse de votre domaine, ex. `contact@yakodiay.sn`).
3. Dans Brevo : **SMTP & API** > onglet **SMTP** > notez le serveur, le port, l'identifiant
   et générez une **clé SMTP**.
4. Dans Supabase : **Authentication > Emails > SMTP Settings** > activez **Enable Custom SMTP** et remplissez :
   - Sender email : l'adresse validée à l'étape 2
   - Sender name : `Yakodiay`
   - Host : `smtp-relay.brevo.com`
   - Port : `587`
   - Username : l'identifiant SMTP Brevo
   - Password : la clé SMTP Brevo
5. Enregistrez. Supabase vous laisse ensuite augmenter la limite d'envoi dans
   **Authentication > Rate Limits**.
