# Tableau d'intégration — backend

Responsable : **Mouedrhiri** · point de revue : **8 décembre 2026** (Europe/Paris).

| Frontière / livrable | État vérifiable | Responsable | Date de revue | Action restante |
| --- | --- | --- | --- | --- |
| Contrat des trois fiches | Fusionné : PR #2 | Mouedrhiri / frontend | 08/12/2026 | Valider le format métier du jeu |
| Classement XP historique | Tests HTTP et métier locaux | Mouedrhiri | 08/12/2026 | Exécuter également la CI sur GitHub |
| Parties / défi / durée | Implémentation testée avec un moteur fixture | Mouedrhiri | 08/12/2026 | Fournir le moteur réel avant activation |
| Sauvegardes | SQLite, reprise testée après réouverture | Mouedrhiri | 08/12/2026 | Configurer un volume persistant au déploiement |
| CI backend OpenAPI | Job `contract-tests`, workflow à la racine | Mouedrhiri | 08/12/2026 | Vérifier les résultats Actions de la PR |
| Statut requis sur `main` | À configurer par un administrateur | Propriétaire du dépôt `lorisnve` | 08/12/2026 | Rendre `api` et `contract-tests` obligatoires |
| Hub simulé depuis son contrat | **Bloqué** : OpenAPI officiel absent | Mouedrhiri, avec l'intervenant | 08/12/2026 | Fournir le YAML v1 et valider l'adaptateur ; ne pas appeler un stub « contrat hub validé » |
| Vrai bac à sable | **Bloqué** : moteur, enregistrement et accès hub absents | Mouedrhiri, avec l'intervenant | 08/12/2026 | Obtenir un vrai 201, sans publier de clé/token |
| Écrans frontend et flag | Hors périmètre de ces PR backend | Collègue frontend, à nommer dans la revue | 08/12/2026 | Utiliser les types générés et le guide de la PR #2 |

Ces dates indiquent le point de revue du jour, pas des livraisons garanties. Aucun
état « intégré » n'est revendiqué pour le vrai bac à sable.

## Exécution locale de la même vérification que la CI

Depuis la racine :

```powershell
npm ci --prefix backend
npm test --prefix backend
npm run build --prefix backend
python -m pip install -r backend/requirements-contract.txt
python backend/scripts/contract-tests.py
```

Le script démarre le véritable Express sur le port 4000, avec un adaptateur moteur
de test explicite, valide un parcours réussi couvrant les huit opérations contre
l'OpenAPI puis lance Schemathesis sur le classement historique et le nouveau contrat.
Il arrête son serveur même en cas d'échec. Ne pas utiliser le port 4000 pour un autre
service pendant cette vérification. Les rapports JUnit sont dans `artifacts/contracts`.

Le moteur fixture et le serveur de contrat ne sont pas inclus dans `dist` et ne sont
pas le serveur de production. Les tests Node couvrent séparément les droits, états,
délais, reprises et retries que le fuzzing ne peut pas inventer seul.

## Protection de main

Un fichier YAML ne peut pas rendre son propre statut obligatoire. Un administrateur
doit configurer Settings → Rules → Rulesets / Branch protection, pour `main`, et
exiger `api` et `contract-tests` après leur première exécution. Le compte Mouedrhiri
a le droit de push mais pas le rôle administrateur au moment de la vérification.
Ne pas prétendre cette protection active tant que le réglage n'est pas confirmé.

## Contrat du hub

Le PDF de cours montre les headers Bearer et `X-Game-Key`, mais pas le schéma complet.
Le YAML officiel doit être fourni par la plateforme ; ne pas en fabriquer un qui
ferait artificiellement passer les tests. Le job backend `contract-tests` écrit ce
blocage explicitement dans `artifacts/contracts/hub-status.json`. Aucun job factice
ou test de contrat du hub n'est présenté comme réussi.

## Écarts trouvés par Schemathesis

Le premier passage a détecté une réponse 404 aux méthodes non supportées (corrigée
en 405 avec `Allow`), la borne entière JS déjà imposée mais absente du YAML (désormais
documentée), et l'obligation conditionnelle de `levelId` (encodée avec `oneOf`). Un
niveau syntaxiquement valide mais absent du catalogue renvoie maintenant 404.

`schemathesis.toml` conserve tous les checks. Il autorise explicitement les erreurs
métier documentées pour les seules opérations concernées : état opaque refusé par
le moteur, combinaison `scope/date`, sauvegarde expirée et corps dépassant 64 Kio.
OpenAPI 3.0 ne peut pas représenter complètement ces règles. Les parcours positifs
restent obligatoires via les scénarios validés du script et les tests Node, pour
éviter qu'une API renvoyant systématiquement des erreurs passe la vérification.
