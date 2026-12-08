export interface paths {
    "/leaderboard": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Récupérer le classement des joueurs */
        get: operations["getLeaderboard"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        Leaderboard: {
            /** @enum {string} */
            period: "season" | "today";
            page: number;
            pageSize: number;
            totalItems: number;
            /** @description 0 si le classement est vide. */
            totalPages: number;
            /** @description Page demandée, vide si page > totalPages. */
            items: components["schemas"]["LeaderboardEntry"][];
        };
        LeaderboardEntry: {
            /** @description Rang global, unique et contigu. */
            rank: number;
            playerId: string;
            pseudo: string;
            team: components["schemas"]["Team"] | null;
            level: number;
            /** @description XP sur la période demandée. */
            xp: number;
        };
        Team: {
            teamId: string;
            name: string;
        };
        Error: {
            /** @enum {string} */
            code: "BAD_REQUEST" | "INVALID_TOKEN" | "RATE_LIMITED";
            message: string;
            /** @description Présent uniquement pour RATE_LIMITED. */
            retryAfterSeconds?: number;
        };
    };
    responses: {
        /** @description Paramètre invalide (period inconnue, page < 1, pageSize hors bornes). */
        BadRequest: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "code": "BAD_REQUEST",
                 *       "message": "pageSize doit être compris entre 1 et 100"
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Jeton Bearer absent, invalide ou expiré. */
        InvalidToken: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "code": "INVALID_TOKEN",
                 *       "message": "Jeton invalide ou expiré"
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
        /** @description Trop de requêtes. */
        RateLimited: {
            headers: {
                "Retry-After"?: number;
                [name: string]: unknown;
            };
            content: {
                /**
                 * @example {
                 *       "code": "RATE_LIMITED",
                 *       "message": "Trop de requêtes",
                 *       "retryAfterSeconds": 30
                 *     }
                 */
                "application/json": components["schemas"]["Error"];
            };
        };
    };
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    getLeaderboard: {
        parameters: {
            query?: {
                /** @description Période du classement (onglets "Saison" / "Aujourd'hui"). */
                period?: "season" | "today";
                page?: number;
                pageSize?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Classement de la période demandée (peut être vide). */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    /**
                     * @example {
                     *       "period": "season",
                     *       "page": 1,
                     *       "pageSize": 50,
                     *       "totalItems": 11,
                     *       "totalPages": 1,
                     *       "items": [
                     *         {
                     *           "rank": 1,
                     *           "playerId": "p_101",
                     *           "pseudo": "Ishak MESSAOUDI",
                     *           "team": null,
                     *           "level": 3,
                     *           "xp": 533
                     *         },
                     *         {
                     *           "rank": 2,
                     *           "playerId": "p_102",
                     *           "pseudo": "Jérémy",
                     *           "team": null,
                     *           "level": 3,
                     *           "xp": 496
                     *         }
                     *       ]
                     *     }
                     */
                    "application/json": components["schemas"]["Leaderboard"];
                };
            };
            400: components["responses"]["BadRequest"];
            401: components["responses"]["InvalidToken"];
            429: components["responses"]["RateLimited"];
        };
    };
}
