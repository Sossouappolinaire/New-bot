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

## Nouveau panneau : Surveillance des canaux

Le panneau du bot intelligent reste inchangé. La surveillance possède son propre token, ses canaux source et son canal d’envoi. Les deux panneaux peuvent être activés ou suspendus séparément.

1. Créez de préférence un bot dédié avec BotFather. Ne partagez pas son token dans les messages, le dépôt GitHub ou les captures d’écran.
2. Ajoutez ce bot comme administrateur de tous les canaux source et du canal d’envoi. Dans le canal d’envoi, accordez le droit de publier.
3. Dans **Surveillance des canaux**, saisissez le token, un ou plusieurs IDs source (un par ligne) et l’ID du canal d’envoi. Jusqu’à 20 canaux source peuvent être configurés. Le canal d’envoi doit être distinct des sources. Les IDs `-100…` et les noms publics `@nomducanal` sont acceptés.
4. Cliquez sur **Enregistrer la surveillance**, puis **Tester la surveillance**, puis **Activer la surveillance**.

### Règle de transmission

Chaque canal est suivi indépendamment :

- En attente : un message de prédiction avec `❌`, `✅3️⃣` ou `✅4️⃣` prépare l’envoi de la prochaine prédiction de ce canal.
- Prochaine prédiction : le prochain nouveau message `⚜️ #NUMÉRO | COSTUME | ⏳` (ou sans résultat) est retransmis une seule fois dans le canal d’envoi.
- Vérification : aucun autre message de prédiction de ce canal n’est retransmis avant le résultat de la prédiction envoyée. Les modifications du message source mettent à jour le même message dans le canal d’envoi.
- Après vérification : retour à l’attente. Si ce nouveau résultat est lui-même une perte ou R+3/R+4, il prépare la prochaine prédiction. Un succès R+0/R+1/R+2 ne déclenche rien.

Exemple : `⚜️ #1108 | ♦️ | ❌` → transmission de `⚜️ #1109 | ❤️ | ⏳` → vérification de #1109. Si #1109 affiche `✅1️⃣`, attente d’une autre perte ou R+3/R+4. Si son résultat est `✅3️⃣` ou `✅4️⃣`, transmission de la prochaine nouvelle prédiction, puis vérification de celle-ci.

Le résultat doit être une modification du message de prédiction original, avec le même identifiant Telegram. Les résultats publiés dans un autre message ne sont pas rapprochés automatiquement. Les autres messages et les prédictions déjà terminées ne sont pas retransmis comme de nouvelles prédictions. Un résultat présent dans le même lot de mises à jour empêche l’envoi d’une prédiction déjà terminée.

### Précautions de déploiement

- La surveillance utilise `getUpdates` pour lire les nouveaux messages et `edited_channel_post` pour leurs modifications. Un webhook sur le même token empêche ce mode ; l’application signale le problème sans supprimer le webhook. N’utilisez qu’une instance de lecture par token. Voir la [documentation Telegram](https://core.telegram.org/bots/api/methods/getupdates.md).
- Au premier démarrage ou après modification de la configuration, les messages déjà en file d’attente sont ignorés afin de ne pas rejouer d’anciennes prédictions. La lecture reprend ensuite avec un identifiant de mise à jour sauvegardé.
- La surveillance ne lit pas tout l’historique d’un canal. Elle dépend des mises à jour livrées par Telegram ; une interruption ou des droits insuffisants peuvent faire manquer des messages.
- La pause arrête les nouvelles transmissions, mais conserve la lecture et les modifications des prédictions déjà envoyées. Les déclenchements reçus pendant la pause ne préparent pas de nouveaux envois. Une prédiction suivante reçue pendant la pause ne sera pas rejouée à la reprise.
- Le token reste dans le fichier privé du serveur, jamais dans les réponses au navigateur. Le formulaire l’efface après enregistrement. Les réservations d’envoi, les identifiants Telegram et les cycles de suivi sont sauvegardés sur le disque persistant.
- Un envoi non confirmé est marqué « Envoi à vérifier » : aucun nouvel essai automatique. Une modification de résultat échouée est réessayée sur le même message.
- Le second ZIP annoncé n’était pas nécessaire pour créer ce panneau dans le projet fourni ; aucun contenu d’un second projet n’a été intégré.

### Vérifications de cette version

34 tests automatisés couvrent notamment le bot d’origine, les exemples de messages, les déclenchements perte/R+3/R+4, l’envoi unique avant vérification, les cycles indépendants, les modifications de résultat, les pauses, les reprises sans doublon et le masquage du token. Le formulaire, le test de connexion, l’activation, la conservation après rechargement et la pause indépendante ont été vérifiés dans un navigateur de 390 px de large avec Telegram et le flux Baccara simulés. Les simulations ne contactent pas Telegram et n’utilisent aucun token réel. Les envois Telegram réels et le déploiement Render restent à vérifier sur votre compte.


## Configuration préremplie (config.cjs)

Le fichier `config.cjs` contient la section `MONITOR` (token du bot, canal source, canal d'envoi). Au premier démarrage, ces valeurs sont copiées dans la surveillance si le panneau n'a encore rien enregistré, puis la surveillance est vérifiée et activée automatiquement (`AUTO_START:true`). Si la vérification échoue (bot non administrateur, par exemple), l'erreur s'affiche dans le panneau et un nouvel essai a lieu toutes les 30 secondes.

- Ce fichier contient le token : **dépôt GitHub privé uniquement**, ne le publiez jamais.
- Les réglages faits ensuite dans le panneau ont priorité ; une pause manuelle n'est pas annulée par un redémarrage.


## Annonce « Soyez prêt » (surveillance)

- Pour chaque canal source, la surveillance mesure l'écart entre deux nouvelles prédictions (heure Telegram des messages) et garde l'**écart maximal observé** (les 200 derniers écarts ; un écart de plus de 3 h est ignoré).
- Dès qu'une perte ou un R+3/R+4 arme la prochaine prédiction, le bot envoie dans le canal d'envoi : « Une nouvelle prédiction arrive dans moins de X min … tenez compte de 5 mises ». Tant que moins de 3 écarts ont été observés, la version sans durée est utilisée.
- Dès que la prédiction est envoyée dans le canal d'envoi, l'annonce est supprimée. Le bot doit avoir le droit **Supprimer les messages** dans le canal d'envoi ; sinon la suppression est réessayée et une erreur s'affiche dans le panneau.
- Pas d'annonce quand la surveillance est en pause. Les textes (et le nombre de mises) se modifient dans `config.cjs`, section `MONITOR.MESSAGES`, avec les variables `{duree}` et `{mises}`.
- Les écarts se construisent à partir du démarrage : les premières annonces n'ont pas de durée.

- La dernière ligne de l'annonce (conseil sur la banque et les 5 mises max) change à chaque annonce : 12 phrases sont fournies dans `config.cjs` (`MESSAGES.CONSEILS`), jamais deux fois la même de suite. Vous pouvez en ajouter ou en modifier ; `{mises}` y est remplacé par `STAKES`.
