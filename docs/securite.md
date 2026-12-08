# Surface backend et durcissement

Auteur / responsable : **Mouedrhiri** · vérification du 8 décembre 2026.

## Routes

| Surface | Identité / propriétaire | Validation |
| --- | --- | --- |
| `GET /api/v1/leaderboard` | Bearer ou session, classement commun | period/page/pageSize seulement, pas de corps |
| `GET /api/v1/challenges/today` | Identité vérifiée, défi commun | Aucun corps/query |
| `POST /api/v1/games` | Propriétaire dérivé de l'identité | Objet strict kind/mode/levelId, catalogue serveur |
| `GET /api/v1/games` | Filtré par propriétaire côté SQL | Statut autorisé, pagination bornée |
| `GET /api/v1/games/{id}` | UUID et propriétaire vérifiés, sinon 404 | Aucun corps/query |
| `POST /api/v1/games/{id}/pause` | Propriétaire, statut, expiration | Objet strict `{state}`, validation métier moteur |
| `POST /api/v1/games/{id}/resume` | Propriétaire, paused non expiré | Aucun corps/query |
| `POST /api/v1/games/{id}/finish` | Propriétaire, statut, fin idempotente | Objet strict `{state}`, score calculé serveur |
| `GET /api/v1/games/leaderboard` | Identité vérifiée, résultats communs | scope/date/pagination, pas de corps |
| `POST /api/session` | Vérification fournisseur ou mapping local | Objet strict `{fsqToken}`, 1–8192 caractères |
| `DELETE /api/session` | Révocation de son cookie | Aucun corps/query, CSRF si cookie présent |

Les routes de parties exigent le flag et le moteur réel. **Aucun WebSocket applicatif
n'existe dans le dépôt.** Les contrats sont dans `backend/contracts`.

## Contrôles

- Zod refuse les champs inconnus ; le moteur valide le contenu métier de `state`.
  SQL utilise des paramètres liés. Pagination : pageSize 1–100.
- JSON limité à 64 Kio, compression refusée, erreurs 400/413/415 normalisées.
  Méthodes non supportées : 405 avec Allow. Délais HTTP et nombre de headers limités.
- 100 requêtes/minute/IP, 429/Retry-After, mémoire des IP bornée. Express ne fait pas
  confiance aux headers proxy : configurer seulement un vrai proxy de confiance.
- CORS avec origines exactes, aucun wildcard ; origine inconnue/null refusée.
- Helmet : CSP, anti-framing, nosniff, HSTS et Referrer-Policy no-referrer. API no-store.
- Erreurs sans pile ni détail interne. Journaux : méthode, modèle de route, statut,
  legacy/games ; aucun token, cookie, query complète, gameKey ou état sauvegardé.

## Session et travail frontend restant

Le module serveur peut exporter `verifySessionToken(token)` retournant une identité
après vérification fiable du fournisseur, jamais par simple décodage JWT. **Cet
adaptateur réel n'est pas fourni** ; par défaut seuls les tokens configurés localement
sont reconnus. Ce mode de démonstration ne valide pas les JWT du vrai hub.

Cookie opaque aléatoire 256 bits, HttpOnly, SameSite=Strict, Path=/, durée absolue 2 h.
En production : Secure et préfixe __Host-, sans Domain. Le serveur stocke seulement
son hash et l'identité/échéance en mémoire. Reconnexion : rotation ; DELETE : révocation.
Redémarrer déconnecte les sessions mais conserve les parties SQLite. Sessions et
limites de débit doivent être partagées avant plusieurs réplicas.

Avec cookie, les écritures exigent Origin autorisée et `X-Requested-With: fetch` ;
le frontend utilise `credentials: 'include'`. Les Bearer historiques restent valides.
SameSite=Strict nécessite un déploiement sous le même site, éventuellement via proxy.

Le collègue frontend doit encore lire `fsq_token`, l'effacer aussitôt avec
`history.replaceState`, l'envoyer dans le corps de session et éviter localStorage.
Le backend refuse ce paramètre en query mais ne peut pas effacer la barre d'adresse.
CSP/Referrer-Policy du **document HTML frontend** doivent être configurées sur son
hébergement ; les headers API ne protègent pas à eux seuls ce document. Aucun fichier
frontend n'est modifié par ces PR.

## Hub, secrets et historique

La gameKey reste au serveur, jamais dans VITE_*, un manifeste public ou Git.
L'adaptateur fournit `gameKey`, `tokenForPlayer(playerId)` et `payload(game)` ; le
token appartient au joueur concerné. Le worker envoie Bearer et X-Game-Key, ajoute
la durée serveur et refuse les redirections. HTTPS requis en production sur
`/api/v1/scores`, sans identifiants/query dans l'URL configurée.

Le contrat officiel complet du hub reste à fournir. Les tests de retry contre un
stub ne valident pas ce contrat ni le vrai bac à sable.

Le job `security` à la racine construit le frontend existant, puis scanne le bundle,
les fichiers suivis et tous les commits accessibles. Checkout fetch-depth: 0 ; le
scanner refuse un historique superficiel ou un bundle absent. Seuls les noms de
fichiers/commits sont imprimés. Ce contrôle par motif ne couvre pas tous les secrets
possibles ni les forks/reflogs distants.

Le bundle est produit directement par Vite pour cette inspection. La commande
frontend complète échoue déjà sur deux variables inutilisées (`page`, `pageSize`
dans App.tsx). Le typage frontend n'est donc pas déclaré validé et les sources
frontend restent intactes ; ce point est à transmettre au collègue frontend.

Si une clé est trouvée : **la révoquer/régénérer d'abord sur la plateforme**, puis
coordonner une purge d'historique avec les autres clones. Supprimer une ligne ou
réécrire Git ne sécurise pas une clé déjà exposée. Aucune clé réelle n'a été fournie
pour pouvoir faire une rotation dans cette session.

## Configuration et stockage

| Variable / ressource | Rôle | Sensible |
| --- | --- | --- |
| NODE_ENV | Exigences de production | Non |
| PORT | Entier 1–65535 | Non |
| CORS_ORIGIN | Liste blanche, obligatoire en production | Non |
| PLAYER_TOKEN | Token backend, min. 32 caractères en production | Oui |
| PLAYER_TOKENS | Mapping JSON token privé → identité | Oui |
| GAMES_ENABLED | Flag strict true/false | Non |
| GAME_ENGINE_MODULE | Module local de confiance : moteur, hub, vérificateur optionnel | Code de confiance |
| DATABASE_PATH | SQLite : sauvegardes et file d'envoi | Données privées |
| Secrets de l'adaptateur hub | Clé et tokens joueurs, hors Git/bundle | Oui |

Les .env et SQLite sont ignorés par Git. Restreindre les droits du volume et de ses
sauvegardes à l'utilisateur système du backend. Le module moteur est du code de
confiance, jamais un fichier choisi par une requête utilisateur.

Les tests couvrent les défenses ci-dessus. Moteur réel, hub, protections de l'hébergement
HTML et statut CI obligatoire sur main restent à valider avant la production.
