# Backend du classement

API Express/TypeScript consommée par le frontend sur `http://localhost:3001/api/v1/leaderboard`.

## Démarrage

Depuis ce dossier :

```powershell
npm install
npm run dev
```

Le token de développement par défaut est `p_9`, identique à la valeur de repli du frontend. Pour utiliser un autre token, définir `PLAYER_TOKEN` dans l’environnement et configurer le frontend avec la même valeur. `CORS_ORIGIN` accepte par défaut `http://localhost:5173`.

En production, `PLAYER_TOKEN` doit être fourni explicitement. Les paramètres `PORT`, `PLAYER_TOKEN` et `CORS_ORIGIN` peuvent être déclarés dans un fichier `.env` local à partir de `.env.example`.

## Endpoint

`GET /api/v1/leaderboard?period=season&page=1&pageSize=50`

L’endpoint exige une authentification Bearer. `period` accepte `season` ou `today`; `page` commence à 1 et `pageSize` est compris entre 1 et 100.

Le contrat de référence est `classement-v1.yaml` : la réponse contient `totalItems` et `totalPages`, l’équipe est un objet ou `null`, et les codes d’erreur sont `BAD_REQUEST`, `INVALID_TOKEN` et `RATE_LIMITED`. `total` et l’enveloppe `error` sont ajoutés pour le frontend existant, qui attend ces propriétés. Les joueurs sans équipe ont `team: null`, ce qui est compatible avec les deux contrats.

Les joueurs sont actuellement fournis par un jeu de données en mémoire aligné sur les données de démonstration existantes du frontend. Ce backend n’enregistre pas les joueurs ni leurs XP : une source de données persistante et les événements de gain d’XP devront être reliés quand le modèle métier sera disponible.

## Vérification et production

```powershell
npm test
npm run build
npm start
```

## Parties — séance 5

Node **24** est requis pour le stockage SQLite natif. Le contrat fusionné est
[`contracts/seance-05.openapi.yaml`](contracts/seance-05.openapi.yaml), complété par
[`docs/adr/0001-evolution-backend.md`](../docs/adr/0001-evolution-backend.md).

Le classement historique fonctionne sans configuration supplémentaire. Les routes de
parties sont activées avec `GAMES_ENABLED=true` et un `GAME_ENGINE_MODULE` pointant sur
un module JavaScript serveur exportant `engine`. Sans ce module, le serveur refuse
l'activation plutôt que de calculer des scores fictifs. Le module doit fournir :

- `levels: [{ levelId, conditions }]` : catalogue serveur des niveaux ;
- `validateState(game, state): boolean` : validation métier de la sauvegarde ;
- `finalScore(game, state): number` : score entier positif ou nul, calculé et vérifié
  côté serveur ; lever une erreur métier ou renvoyer `NaN` pour une fin illégale.

L'interface exacte est `GameEngine` dans `src/games.ts`. Le module `test-support/engine.ts`
sert exclusivement aux tests et ne doit pas être activé comme jeu de production. Le
moteur réel et les règles de score restent à fournir par l'équipe.

Le module peut aussi exporter `hub: { url, gameKey, tokenForPlayer(playerId), payload(game) }`. `payload` adapte le
résultat au véritable contrat d'intégration v1, qui reste à fournir. Le worker ajoute
`durationMs`, envoie un `Idempotency-Key` égal à l'identifiant de partie et conserve les
échecs en SQLite avec un délai de reprise. Sans adaptateur hub, les scores normaux
terminés restent `pending`. Aucun envoi réel au bac à sable n'a été validé.

`PLAYER_TOKENS` accepte un objet JSON `{ "token-prive": "p_1" }` pour distinguer les
propriétaires. `PLAYER_TOKEN` reste compatible avec l'identité de démonstration `p_9`.
Le client ne choisit jamais son `playerId`. `DATABASE_PATH` vaut `./data/games.sqlite`
par défaut, résolu depuis le dossier de lancement : lancer depuis `backend` et
sauvegarder ce fichier avec son volume persistant.

### Routes nouvelles

Toutes utilisent le préfixe `/api/v1` et la même authentification Bearer :

| Route | Usage |
| --- | --- |
| `GET /challenges/today` | Défi commun du jour Europe/Paris |
| `POST /games` | `{kind, mode, levelId?}` ; `levelId` requis pour libre, interdit pour défi |
| `GET /games?status=paused&page=1&pageSize=50` | Sauvegardes non expirées du joueur |
| `GET /games/{id}` | État serveur de sa partie |
| `POST /games/{id}/pause` | `{state: {...}}`, sauvegarde valable 24 h |
| `POST /games/{id}/resume` | Sans corps, retourne l'état sauvegardé |
| `POST /games/{id}/finish` | `{state: {...}}`, valide la fin et calcule le score |
| `GET /games/leaderboard?scope=general` | Meilleur score libre normal de chaque joueur |
| `GET /games/leaderboard?scope=daily&date=2026-12-08` | Classement du défi de la date |

Les erreurs conservent `{code, message, error: {code, message}}`. Une tentative du jour
déjà utilisée donne `409 DAILY_ATTEMPT_USED`, une transition illégale `409 INVALID_STATE`,
une sauvegarde expirée `410 SAVE_EXPIRED`, une partie absente ou d'un autre propriétaire
`404 NOT_FOUND`. Le détail des paramètres et des modèles figure dans l'OpenAPI.

Le frontend conserve son écran XP existant. Les nouveaux écrans peuvent utiliser les
types et fixtures dans `generated/` : `npm run generate:contracts` les régénère depuis
les OpenAPI. Les fichiers `*.mocks.json` sont des **exemples de forme**, indexés par
`operationId`, pas un serveur de mocks avec transitions ou une preuve de score correct.
Le développeur frontend doit compléter les scénarios métier et son propre flag ; aucun
fichier frontend n'est modifié ici.

## Sécurité et sessions

Voir [`docs/securite.md`](../docs/securite.md) pour la surface complète et les limites.
`POST /api/session` reçoit `{fsqToken}` et retourne un cookie HttpOnly après vérification.
Le module moteur peut exporter `verifySessionToken(token)` pour valider l'identité
auprès du véritable fournisseur ; sans cet adaptateur, seuls les tokens locaux
configurés sont acceptés. `DELETE /api/session` révoque la session.

Le frontend peut utiliser `credentials: 'include'` et, pour les écritures avec cookie,
`Origin` autorisée et `X-Requested-With: fetch`. Il reste responsable de retirer
`fsq_token` de son URL. Les appels Bearer actuels continuent de fonctionner.

En production, fournir explicitement `CORS_ORIGIN`, et des tokens privés d'au moins
32 caractères. Les sessions expirent après 2 h et sont invalidées au redémarrage du
processus ; la persistance des parties n'est pas affectée. La gameKey du hub doit
rester dans la configuration privée de l'adaptateur serveur.
