# Activité IP Box — hébergement GitHub Pages + données dans Google Drive

L'outil est une page statique (`index.html`). Les données sont stockées dans **un fichier JSON de ton Google Drive**, partagé avec tes collègues ; une **copie de sauvegarde datée** est créée automatiquement chaque jour dans le même dossier. Les personnes qui ont accès au fichier voient et modifient les mêmes données (rafraîchissement automatique toutes les 20 s).

## Fichiers
- `index.html` : l'outil complet
- `drive-store.js` : connexion Google + lecture/écriture du fichier Drive
- `config.js` : les deux seuls réglages à renseigner (`clientId`, `fileId`)
- `.nojekyll` : évite le traitement Jekyll de GitHub Pages

## Mise en place (environ 15 minutes, une seule fois)

### 1. Publier sur GitHub Pages
1. Crée un dépôt GitHub et dépose-y ces 4 fichiers à la racine.
2. Settings → Pages → *Deploy from a branch* → branche `main`, dossier `/ (root)`.
3. L'adresse sera `https://TON-COMPTE.github.io/NOM-DU-DEPOT/`.

### 2. Autoriser la connexion Google
1. Va sur https://console.cloud.google.com et crée un projet (ex. « Activité IP Box »).
2. *API et services → Bibliothèque* : active **Google Drive API**.
3. *API et services → Écran de consentement OAuth* :
   - Compte Google Workspace : choisis **Interne** (aucune vérification Google requise, réservé aux comptes de ton organisation).
   - Sinon : **Externe**, état « Test », et ajoute chaque collègue dans *Utilisateurs test*.
4. *Identifiants → Créer des identifiants → ID client OAuth → Application Web*.
   - **Origines JavaScript autorisées** : `https://TON-COMPTE.github.io` (sans chemin, sans `/` final).
5. Copie l'ID client (`xxxx.apps.googleusercontent.com`) dans `config.js` (`clientId`), puis valide la modification sur GitHub.

### 3. Créer le fichier de données
1. Ouvre le site, clique sur « Se connecter avec Google » et accepte.
2. Le fichier `activite-ip-box-donnees.json` est créé dans ton Drive et son identifiant s'affiche : recopie-le dans `config.js` (`fileId`) et publie.
3. Dans Drive, **partage ce fichier en « Éditeur »** avec tes collègues. Un collègue en simple lecteur voit les données mais ne peut pas les modifier.

### 4. Récupérer les données de la version actuelle
1. Dans l'ancienne version (artifact) : Réglages → **Sauvegarde JSON** (téléchargement).
2. Dans la nouvelle : Réglages → **Restaurer une sauvegarde** → choisis le fichier → vérifie le résumé → confirme.
   (Les auteurs des anciennes saisies apparaîtront comme « Un collègue » ; les nouvelles saisies portent le nom Google.)

## Bon à savoir
- **Page publique, données privées** : n'importe qui peut ouvrir la page, mais sans compte Google autorisé sur le fichier, rien ne s'affiche.
- **Permission demandée** : l'accès à Google Drive (portée `drive`), nécessaire pour ouvrir un fichier créé par quelqu'un d'autre. L'outil ne lit et n'écrit que le fichier de données et ses sauvegardes.
- **Modifications simultanées** : chaque écriture relit d'abord la version la plus récente du fichier ; deux personnes qui modifient la *même* cellule au même moment, c'est la dernière qui gagne.
- **Sauvegardes** : une copie par jour (`…-sauvegarde-AAAA-MM-JJ.json`), créée par le premier utilisateur de la journée ayant les droits d'édition. Elles s'accumulent : supprime les anciennes quand tu veux. Pour revenir en arrière : télécharge une copie depuis Drive, puis Réglages → Restaurer une sauvegarde  (la copie Drive est directement lisible par la restauration).
- **Session** : la connexion Google dure 1 h ; elle se renouvelle seule, sinon un écran « Session expirée » propose de se reconnecter sans perdre les modifications en attente.
