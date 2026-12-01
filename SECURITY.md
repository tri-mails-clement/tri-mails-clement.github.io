# Sécurité — Tri des mails

Appli web personnelle, installée sur l'écran d'accueil d'un iPhone, qui lit et range une boîte Gmail.

## Ce qu'on protège

L'accès à la boîte Gmail. C'est la clé de tous les autres comptes (réinitialisation de mots de passe), donc c'est la cible principale.

## Architecture

- **Aucun serveur.** Des fichiers statiques (HTML, CSS, JS) hébergés sur GitHub Pages. Le téléphone parle directement à l'API Gmail de Google.
- **Aucun secret dans le code.** Le seul identifiant est l'ID client OAuth, public par conception (pas de « client secret »).
- **Aucun script tiers.** Pas de CDN, de police externe, de statistiques, de publicité ni de traceur.

## Mesures

| Risque | Mesure |
|---|---|
| Vol de l'accès Gmail | Jeton gardé **en mémoire uniquement**, jamais dans localStorage, sessionStorage, cookie ou fichier. Il expire seul en moins d'une heure. Il est retiré de l'URL dès l'arrivée (`history.replaceState`). |
| Injection de code (XSS) via un mail piégé | **Aucun `innerHTML`** : tout le contenu des mails est inséré avec `textContent`. Politique CSP stricte : `script-src 'self'`, sans `unsafe-inline` ni `unsafe-eval`. |
| Fuite vers un site tiers | CSP `connect-src` limité à `gmail.googleapis.com` et `oauth2.googleapis.com`. `default-src 'none'`, `img-src 'self'`, `Referrer-Policy: no-referrer`. |
| Liens piégés (`javascript:`, `data:`…) | Seuls les liens `https://` sont rendus cliquables, toujours en `rel="noopener noreferrer"`. |
| Détournement de la connexion (CSRF / injection de jeton) | Paramètre `state` aléatoire (128 bits) vérifié au retour de Google. Le jeton est contrôlé auprès de Google (`tokeninfo`) : il doit avoir été émis pour CET identifiant client, avec le bon droit d'accès. |
| Appli affichée dans un cadre (clickjacking) | L'appli refuse de démarrer si elle est dans une iframe. |
| Injection d'en-têtes dans les mails de désabonnement | Adresse validée par une expression stricte. Retours à la ligne supprimés de l'objet et du corps, longueur limitée. |
| Suppression par erreur | Aucune suppression automatique. Chaque suppression vient d'un geste explicite : glissement sur un mail (avec « Annuler » pendant 4 secondes, rien ne part vers Gmail avant), ou confirmation pour une sélection ou un nettoyage groupé. Tout passe par la corbeille (30 jours), jamais de suppression définitive. Un filet de sécurité exclut toujours les billets, réservations, commandes, colis, factures, paiements, mails avec pièce jointe, étoile ou marqués « importants » par Gmail, et toutes les catégories non publicitaires. |
| Conversation mixte (un billet et une pub dans le même fil) | La suppression se fait **mail par mail**, jamais par conversation entière. Juste avant la corbeille, l'appli relit l'état réel de Gmail : le mail doit être **toujours** dans la catégorie visée (un mail reclassé entre-temps, par exemple de Pubs vers Commandes, est gardé), et ne porter aucune étiquette protégée, contrôlée par **identifiant d'étiquette** et pas par recherche texte : étoile, important, principale, notifications, envoyés, brouillons, toutes les catégories non publicitaires **et toutes tes étiquettes perso**. Pour 3 mails ou moins, chaque mail est relu un par un. Si une liste est trop longue pour être complète, rien n'est supprimé. |
| Archivage des vieux mails | Bouton dans Réglages, jamais automatique : l'appli compte d'abord les mails de plus d'un an et demande confirmation. Elle retire seulement l'étiquette « Boîte de réception » (rien n'est supprimé, les libellés restent). Les mails étoilés, « À traiter » ou « Train à confirmer » sont exclus par identifiant d'étiquette. Les identifiants archivés restent en mémoire pendant la session pour « Annuler » / « Remettre » exactement ces mails-là. |
| Étiquettes posées par l'IA de tri (qui lit des mails potentiellement piégés) | Elles sont traitées comme non fiables : une étiquette « Pubs » ne suffit jamais à supprimer un mail. Le filet de sécurité ci-dessus s'applique toujours. |
| Désabonnement détourné (faire envoyer un mail arbitraire depuis ton Gmail) | Le mail part seulement vers une adresse du même domaine que l'expéditeur, avec un texte fixe (« unsubscribe »). Les adresses de destination sont affichées avant l'envoi. Sinon, un lien s'affiche avec le nom du site visible. |
| Mail piégé qui bloque l'appli (ReDoS) | La lecture des mails de train est limitée à 20 000 caractères, avec des expressions bornées. Testé : moins de 20 ms sur des mails piégés de plus de 1 Mo. |
| Lecture d'un mail dans l'appli | Le HTML du mail est analysé dans un document inerte (`DOMParser`) : aucun script exécuté, aucune image ni ressource chargée (les balises d'image et les attributs d'événement sont neutralisés avant l'analyse). Seuls le texte et les liens `https://` sont repris, réaffichés avec `textContent`, avec le nom du site à côté de chaque lien. Lecture bornée (600 Ko analysés, 60 000 caractères affichés, parcours sans récursion ; au-delà de 12 000 balises, lecture en texte simple). Pire cas mesuré sur des mails piégés : moins de 0,3 s. |
| Limite de requêtes Gmail (6 000 unités par minute) | L'appli compte le coût de chaque appel et se limite à environ 5 400 unités par minute. En cas de refus de Google, elle ralentit et réessaie (sauf l'envoi d'un mail, jamais renvoyé). |
| Autre site sur la même origine | L'appli est hébergée sur une organisation GitHub dédiée, qui ne contient rien d'autre. Aucune autre page ne partage son origine, donc aucune ne peut lire son stockage ni intercepter la connexion Google. |
| Droits excessifs | Un seul droit : `gmail.modify` (lire, ranger, mettre à la corbeille, envoyer). Pas de suppression définitive possible. |
| Données laissées sur le téléphone | Seuls l'adresse mail (pour pré-remplir la connexion), la liste des expéditeurs « gardés », l'état des désabonnements (sans les liens, souvent personnels), les compteurs affichés à l'accueil et l'état du limiteur de requêtes sont stockés. Le contenu des mails ne l'est jamais. Tout est effacé à la déconnexion. |
| Déconnexion | Le jeton est révoqué auprès de Google, et toute opération en cours est stoppée (aucune requête ni reconnexion après la déconnexion). L'accès peut aussi être retiré à tout moment sur myaccount.google.com/connections. |

## Notifications (relais Cloudflare)

Les notifications passent par un petit relais (Cloudflare Worker, code dans `relay/worker.js`) hébergé sur le compte Cloudflare de Clément.

| Point | Mesure |
|---|---|
| Accès à Gmail | **Aucun.** Le relais ne voit jamais l'accès Gmail : il reçoit seulement le texte des notifications et la liste des trains à confirmer. Un problème sur le compte Cloudflare ne donne donc pas accès aux mails. |
| Qui peut envoyer une notification | Seule la tâche planifiée Claude, avec une clé d'envoi secrète. Le relais ne connaît que l'empreinte SHA-256 de cette clé. La clé de l'iPhone ne permet pas d'envoyer. |
| Qui peut recevoir les notifications | Un seul appareil. **Toute** inscription d'un nouvel appareil, y compris la toute première, exige le code d'activation choisi par Clément. Ce code est enregistré comme secret chiffré chez Cloudflare (`ENROLL_CODE`, 10 caractères minimum). Il n'est ni dans le code public, ni dans la conversation avec Claude. La tâche planifiée ne le connaît pas : un mail piégé ne peut donc pas faire inscrire un autre téléphone. Désactiver ou un abonnement expiré ne libère jamais la place : seul le même iPhone (avec sa clé) peut se réinscrire sans code. |
| Détournement du relais (SSRF) | Il ne contacte que les vrais services de notification (Apple, Google, Mozilla, Microsoft), sur le port standard. |
| Robustesse | Lecture des requêtes plafonnée à 16 Ko, clés de chiffrement vérifiées à l'inscription, échéances refusées si le fuseau horaire manque, rappels marqués avant l'envoi (pas de rafale de doublons), rappel inutile après l'échéance (durée de vie limitée). |
| Chiffrement | Contenu chiffré de bout en bout jusqu'à l'iPhone (RFC 8291), envoi signé (VAPID). Clés VAPID générées par le relais lui-même et gardées dans son stockage Cloudflare : aucune clé ne passe par la conversation ni par le code. |
| Contenu | Mêmes règles que les notifications Claude : jamais de code, montant, numéro de compte ni détail de santé. Le service worker affiche uniquement du texte et n'ouvre que l'appli elle-même. Il n'a ni cache ni interception des requêtes. |
| Données gardées par le relais | L'abonnement de l'iPhone, les trains à confirmer (trajet, échéance, identifiants des conversations), les trains déjà confirmés pendant 7 jours, et les 10 derniers résultats d'envoi. Les références de réservation SNCF ne sont jamais stockées en clair (empreinte seulement). Rien d'autre. |
| Déconnexion | Se déconnecter de l'appli désinscrit aussi l'iPhone du relais. |

## Limites connues

- GitHub Pages ne permet pas d'envoyer des en-têtes HTTP personnalisés : la CSP est posée par balise `<meta>`, et la protection anti-cadre est faite en JavaScript.
- En mode « test » Google, il faut réautoriser l'appli régulièrement (environ chaque semaine).
- Le classement automatique (catégories, trains, notifications) est fait par une tâche planifiée Claude, qui a son propre accès Gmail via le connecteur Claude.

## Vérifications faites avant mise en ligne

- Tests automatisés dans un navigateur réel, avec un Gmail simulé contenant des mails piégés (balises `<script>`, `onerror`, `<iframe>`, redirection `meta refresh`, image de pistage, liens `javascript:` et relatifs, texte caché, injection d'en-têtes `Bcc`) : aucune exécution, aucune violation CSP, aucune requête vers un domaine non autorisé.
- v2 : mails protégés glissés dans les pubs (étoile, important, notifications, billet, commande) alors que la recherche simulée ignore les exclusions : tous gardés. Erreur de quota simulée : l'appli attend et réessaie. Repli testé si Google refuse la mise à la corbeille groupée.
- Aucune trace du jeton dans l'URL ni dans le stockage du navigateur après connexion, et stockage vide après déconnexion.
- Relecture complète du code par un relecteur indépendant. Les 6 points relevés (2 élevés, 1 moyen, 3 faibles) ont tous été corrigés puis retestés :
  - suppression par mail au lieu de par conversation ;
  - désabonnement limité au domaine de l'expéditeur, avec un texte fixe ;
  - origine dédiée ;
  - lecture bornée des mails ;
  - onglets Réseaux sociaux et Forums retirés du nettoyage ;
  - nom du site affiché sur les liens.

### Relecture indépendante de la v2 (déc. 2026)

Nouvelle relecture complète par un relecteur indépendant après la refonte (lecture des mails dans l'appli, glisser pour supprimer, limiteur de requêtes). Points relevés, tous corrigés puis retestés :

- **Élevé** : un mail reclassé hors de Pubs (par exemple vers Commandes) entre l'affichage de la liste et la suppression aurait pu partir à la corbeille. Désormais chaque mail doit être encore dans la catégorie au moment de la suppression. Test ajouté.
- **Moyen** : un mail piégé avec des liens imbriqués pouvait figer la lecture plusieurs secondes. Lecture désormais bornée (test : moins de 0,3 s).
- **Faibles** : déconnexion qui stoppe tout, étiquettes reconnues quelle que soit leur écriture (accents, majuscules), étiquettes perso protectrices, guillemets retirés de la recherche, liens de désabonnement non enregistrés, liste des messageries grand public complétée.
- Points vérifiés sans problème : injection de code (XSS), politique CSP, connexion Google, désabonnement, limiteur de requêtes, liens.

### Relecture indépendante du relais de notifications (déc. 2026)

Points relevés, tous corrigés puis retestés (tests du relais dans le vrai moteur Cloudflare, contenu déchiffré par une bibliothèque de référence) :

- **Élevé** : l'inscription était « premier arrivé, premier servi » quand aucun appareil n'était inscrit. Désormais le code d'activation personnel est toujours exigé.
- **Moyens** : code d'appairage à 6 chiffres trop court face au stockage Cloudflare, supprimé ; doublons de rappels possibles, corrigé ; échéances sans fuseau, désormais refusées ; clé d'envoi capable d'inscrire un appareil, ce n'est plus le cas.
- **Faibles** : références SNCF stockées en clair, lecture des requêtes sans plafond, clés invalides acceptées, clé de l'iPhone perdue si la réponse se perd, train confirmé qui pouvait revenir, rappel livré après l'échéance. Tous corrigés.
