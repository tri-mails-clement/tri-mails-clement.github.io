# Tri des mails

Web app iPhone (installable sur l'écran d'accueil) pour trier sa boîte Gmail. L'écran d'accueil montre les trains MAX JEUNE à confirmer, les mails à traiter et 11 catégories. On lit les mails dans l'appli, on cherche, on tire vers le bas pour actualiser, et on glisse un mail vers la gauche pour le marquer traité ou mettre une pub à la corbeille (avec « Annuler »). Les suppressions groupées demandent toujours une confirmation. Dans Réglages, un bouton archive les mails de plus d'un an (ils quittent la boîte de réception, rien n'est supprimé, et on peut annuler).

Le classement est fait 3 fois par jour par une tâche planifiée Claude, qui pose des libellés dans Gmail (Administratif, Banque, Billets, Pubs…). Cette appli lit ces étiquettes et agit directement sur Gmail depuis le téléphone, sans serveur.

Détails sécurité : [SECURITY.md](SECURITY.md).

## Mise en route

### 0. Hébergement sur une origine dédiée (sécurité)

Sur GitHub Pages, tous les sites d'un même compte partagent la même origine (`pseudo.github.io`). Pour que rien d'autre ne puisse toucher à l'appli :
1. Crée une organisation GitHub gratuite qui ne servira qu'à ça (github.com/organizations/plan → Free), par exemple `tri-mails-clement`.
2. Dans cette organisation, crée un dépôt **public** nommé exactement `tri-mails-clement.github.io` (le nom de l'organisation suivi de `.github.io`).
3. L'appli sera en ligne sur `https://tri-mails-clement.github.io/`.
4. N'active **jamais** GitHub Pages sur un autre dépôt de cette organisation : il partagerait l'origine de l'appli.

### 1. Autoriser l'appli côté Google (une seule fois, environ 10 min)

1. Va sur https://console.cloud.google.com et crée un projet « Tri mails ».
2. **API et services → Bibliothèque** : cherche « Gmail API » → **Activer**.
3. **Google Auth Platform** (écran de consentement OAuth) :
   - Type d'utilisateur : **Externe**. Nom de l'appli : « Tri des mails ». Adresse d'assistance : ton Gmail.
   - **Audience** : laisse l'état de publication sur **Test** et ajoute ton adresse Gmail dans **Utilisateurs test**.
   - **Accès aux données** : ajoute le champ d'application `https://www.googleapis.com/auth/gmail.modify`.
4. **Clients → Créer un client** → type **Application Web** :
   - Origines JavaScript autorisées : `https://NOM-ORGA.github.io`
   - URI de redirection autorisés : `https://NOM-ORGA.github.io/` (avec la barre finale)
5. Copie l'**ID client** (il finit par `.apps.googleusercontent.com`) et mets-le dans `config.js`. Ce n'est pas un secret. Ne mets jamais de « code secret du client » dans l'appli.

### 2. Installer sur l'iPhone

1. Ouvre `https://NOM-ORGA.github.io/` dans **Safari**.
2. Appuie sur **Se connecter avec Google**. Google affiche « Google n'a pas validé cette application » : c'est normal pour une appli perso en mode test. Choisis **Continuer**, puis coche l'accès Gmail.
3. Bouton **Partager** → **Sur l'écran d'accueil**.
