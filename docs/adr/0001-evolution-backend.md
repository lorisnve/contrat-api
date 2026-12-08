# 0001 — Étendre le backend sans casser le classement existant

Auteur : Mouedrhiri · 8 décembre 2026.

Statut : implémentation proposée, après fusion du contrat dans la PR #2.

## Contexte

Les trois fiches ajoutent un défi quotidien, la reprise des parties et le temps de jeu avec un mode assisté. Le frontend actuellement livré ne consomme que le classement XP. Aucun moteur de jeu, catalogue de niveaux ou contrat complet du hub n'est présent dans le dépôt.

## Décision

Conserver `GET /api/v1/leaderboard` et ajouter les opérations du contrat `backend/contracts/seance-05.openapi.yaml`. Les requêtes sont distinguées dans les journaux par `behavior=legacy|games`, sans token ni contenu de sauvegarde. Les types et exemples de réponses sont régénérés depuis les deux OpenAPI dans `backend/generated`, à destination des consommateurs ; aucun fichier frontend n'est modifié.

Les parties utilisent SQLite (Node 24), des transactions `BEGIN IMMEDIATE`, une contrainte unique pour la tentative quotidienne et une file durable d'envoi au hub. Le temps actif est mesuré au serveur, hors pause. Une sauvegarde expirée est effacée, sans libérer la tentative. Les classements des parties terminées normales sont séparés du classement XP. Les parties assistées restent dans l'historique.

Le moteur métier est un adaptateur serveur explicite : catalogue, validation de l'état et calcul final du score. Les nouvelles routes sont activées par `GAMES_ENABLED=true` avec `GAME_ENGINE_MODULE`. Sans adaptateur réel, le serveur conserve le classement historique et n'annonce pas les fonctionnalités de parties comme prêtes. Le moteur dans `test-support` est uniquement une fixture de test. L'adaptateur hub construit les champs de son contrat v1 ; le backend ajoute la durée et une clé de déduplication.

## Conséquences et limites

- L'ancien frontend reste utilisable pendant la préparation des nouveaux écrans ; le passage du frontend derrière son flag reste au collègue frontend.
- Le stockage partagé permet plusieurs processus sur le même fichier, pas des réplicas sur des machines sans volume partagé. SQLite synchrone convient à la démonstration ; une charge importante demandera un autre stockage.
- Le catalogue/règles et le contrat officiel du hub restent à fournir : aucune preuve de score accepté dans le vrai bac à sable ne peut être annoncée.
- L'envoi est au moins une fois : une panne après acceptation distante peut répéter l'appel. Le hub doit honorer la clé de déduplication pour éviter un doublon.
- Le chrono ne prouve pas à lui seul la légalité des actions. Cette responsabilité appartient à l'adaptateur du moteur, jamais à un score calculé par le navigateur.
- Le stockage SQLite natif est encore signalé expérimental par la version locale de Node 24 ; la version majeure est fixée en CI.
- Le flag appartient à Mouedrhiri ; revue de suppression au prochain point d'intégration après validation du moteur et du frontend, sans date de suppression fictive.

## Retour arrière

Désactiver `GAMES_ENABLED` puis redémarrer : le classement XP reste servi. Conserver le fichier SQLite et la file d'envoi. Ne supprimer aucune table lors du retour arrière ; reprendre les envois après réactivation.

## Preuves

Tests de compatibilité historique et tests de persistance après réouverture, expiration à 24 h, propriété, transitions, tentative unique, classement/durée, mode assisté et retry hub simulé. Le contrôle CI du schéma fait l'objet de la PR suivante.
