# Fusion2 — version autonome Render

Cette application ne dépend pas de Lovable Cloud. Le moteur du fichier predictions.html est conservé ; seule l’API Baccara est reprise de l’archive du site.

## Déployer sur Render
1. Décompressez l’archive et ajoutez son contenu dans un nouveau dépôt GitHub privé, sans ajouter de token.
2. Dans Render, choisissez **New → Blueprint**, connectez ce dépôt puis validez le service défini par `render.yaml`.
3. Le fichier configure un service Node et un disque persistant. **Le service et le disque sont payants** ; vérifiez le prix affiché par Render avant de valider. Un service gratuit peut s’endormir et perdre ses réglages à un redéploiement : il ne convient pas à un bot continu.
4. Ouvrez immédiatement l’URL Render et créez le mot de passe administrateur. Ne partagez pas cette URL avant la création du compte : la première personne à terminer cette étape devient l’administrateur.
5. Dans Telegram, ouvrez BotFather pour créer le bot ou retrouver son token. Ajoutez le bot à votre canal comme administrateur, avec le droit de publier.
6. Dans le site, saisissez le token et l’ID du canal (`-100…` ou `@nomducanal`), puis **Enregistrer → Tester le canal → Activer le bot**.

**Aucune variable d’environnement à saisir.** Le port est 10000. Les données sont enregistrées dans `/var/data` sur Render ; en local, dans le dossier `data`.

## Fonctionnement
- La zone « Jeux terminés · collage automatique » reçoit les jeux terminés du flux et relance le moteur sans cliquer sur Ajouter. Elle est en lecture seule.
- La collecte commence au démarrage du serveur et continue même quand les envois Telegram sont en pause. Seuls les envois sont arrêtés par Mettre en pause.
- Les règles de déclenchement et d’esquive du moteur fourni sont conservées : aucune nouvelle combinaison n’est inventée.
- Contrôle du flux environ toutes les 5 secondes, sans page ouverte. La durée des requêtes peut allonger cet intervalle.
- Les deux mains doivent contenir au moins deux cartes et le jeu doit être terminé avant d’alimenter le moteur.
- La prédiction conserve le numéro original `dernier jeu terminé + 1`. Un numéro égal ou inférieur au live est bloqué ; le signal n’est jamais déplacé artificiellement.
- Le live est relu juste avant l’envoi ; aucun système ne peut garantir l’absence d’évolution du jeu pendant le trajet réseau vers Telegram.
- Un message réservé puis non confirmé n’est jamais renvoyé automatiquement, pour éviter les doublons.
- Le message initial est `⚜️ #1108 | ♦️ | ⏳` (numéro et costume variables). Le **même message Telegram** est modifié, jamais remplacé par un second message de résultat.
- La couleur favorite est vérifiée dans la main du joueur, au jeu prédit puis jusqu’à **N+3 inclus**. Un succès affiche `✅0️⃣`, `✅1️⃣`, `✅2️⃣` ou `✅3️⃣` selon le décalage. Après quatre jeux complets sans succès, le résultat est `❌`. L’esquive du moteur est respectée.
- Une partie absente ou incomplète reste en attente : elle n’est jamais assimilée à une perte. Le bot conserve les résultats observés entre les contrôles et les redémarrages.
- Les modifications Telegram non confirmées sont réessayées sur le même identifiant de message ; aucun nouvel envoi de résultat n’est effectué. Le suivi des messages déjà envoyés continue quand les nouveaux envois sont en pause.
- Après l’enregistrement de nouveaux réglages, le bot passe en pause : testez et activez à nouveau.
- Le token n’est jamais renvoyé au navigateur, affiché, enregistré dans les logs, ni inclus dans cette archive. Il est conservé côté serveur dans un fichier privé sur le disque. Les administrateurs de l’hébergement peuvent accéder au disque : limitez cet accès.
- Les résultats statistiques ne garantissent pas de gain. Le flux externe peut être indisponible et certains jeux peuvent être manqués.

## En local
Pour les tests isolés, `FUSION2_DATA_DIR` peut désigner un dossier temporaire et `PORT` un autre port ; ces options ne sont pas nécessaires sur Render.

Node 22 ou plus récent : `npm start`, puis ouvrir `http://localhost:10000`.
Tests : `npm test`. Aucun paquet externe nécessaire.

## Vérifications et limites
Les tests couvrent le moteur, les limites de numéro, le filtrage des jeux et l’alimentation automatique. Le parcours navigateur est vérifié avec un flux simulé, sans envoi Telegram réel. Le déploiement sur votre compte Render et l’envoi réel Telegram nécessitent votre compte, votre token et votre canal : ils ne sont pas encore vérifiés.

Le mot de passe n’est stocké que sous forme de dérivé scrypt salé. Les sessions expirent après 12 heures et sont supprimées au redémarrage. Faites une sauvegarde privée du disque pour conserver les réglages ; ne publiez jamais `data/state.json`.
