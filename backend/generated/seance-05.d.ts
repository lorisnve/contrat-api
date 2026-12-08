export interface paths {
    "/challenges/today": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Défi du jour fixé par le serveur */
        get: operations["getDailyChallenge"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/games": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Historique du joueur authentifié, y compris les parties assistées */
        get: operations["listMyGames"];
        put?: never;
        /** Démarrer une partie et réserver sa tentative classée éventuelle */
        post: operations["startGame"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/games/{gameId}": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                gameId: components["parameters"]["GameId"];
            };
            cookie?: never;
        };
        /** Consulter sa partie et la durée serveur courante */
        get: operations["getMyGame"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/games/{gameId}/pause": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                gameId: components["parameters"]["GameId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sauvegarder une partie in_progress pour 24 heures */
        post: operations["pauseGame"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/games/{gameId}/resume": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                gameId: components["parameters"]["GameId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Reprendre une partie paused non expirée avec son état sauvegardé */
        post: operations["resumeGame"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/games/{gameId}/finish": {
        parameters: {
            query?: never;
            header?: never;
            path: {
                gameId: components["parameters"]["GameId"];
            };
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Terminer une partie in_progress après validation du moteur serveur
         * @description Répéter sur finished retourne le même résultat sans nouvel envoi hub.
         */
        post: operations["finishGame"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/games/leaderboard": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Classement des scores distinct du classement XP existant */
        get: operations["getGameLeaderboard"];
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
        Challenge: {
            /** Format: date */
            date: string;
            levelId: string;
            seed: string;
            conditions: {
                [key: string]: unknown;
            };
        };
        Game: {
            /** Format: uuid */
            id: string;
            playerId: string;
            /** @enum {string} */
            kind: "free" | "daily";
            /** @enum {string} */
            mode: "normal" | "assisted";
            /** @enum {string} */
            status: "in_progress" | "paused" | "finished";
            levelId: string;
            seed: string;
            conditions: {
                [key: string]: unknown;
            };
            /** Format: date */
            challengeDate: string | null;
            /** Format: date-time */
            createdAt: string;
            /**
             * Format: int64
             * @description Temps actif serveur courant ; null pour assisted.
             */
            durationMs: number | null;
            /** @description Null avant fin ; résultat validé par le serveur ensuite. */
            score: number | null;
            state: {
                [key: string]: unknown;
            } | null;
            /**
             * Format: date-time
             * @description Échéance de la sauvegarde ; null hors pause.
             */
            expiresAt: string | null;
            /** Format: date-time */
            finishedAt: string | null;
            /** @enum {string} */
            hubDelivery: "not_applicable" | "pending" | "sent";
        };
        Pagination: {
            page: number;
            pageSize: number;
            totalItems: number;
            /** @description Zéro si vide ; items vide au-delà de la dernière page. */
            totalPages: number;
        };
        Error: {
            /** @enum {string} */
            code: "BAD_REQUEST" | "INVALID_TOKEN" | "NOT_FOUND" | "INVALID_STATE" | "DAILY_ATTEMPT_USED" | "SAVE_EXPIRED" | "PAYLOAD_TOO_LARGE" | "RATE_LIMITED" | "INTERNAL_ERROR";
            message: string;
            error: {
                code: string;
                message: string;
            };
            retryAfterSeconds?: number;
        };
    };
    responses: {
        /** @description État serveur de la partie appartenant au joueur authentifié */
        Game: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Game"];
            };
        };
        /**
         * @description 400 BAD_REQUEST (JSON, paramètres, champs interdits ou état métier invalide),
         *     401 INVALID_TOKEN, 404 NOT_FOUND (absent ou autre propriétaire),
         *     409 INVALID_STATE ou DAILY_ATTEMPT_USED, 410 SAVE_EXPIRED,
         *     413 PAYLOAD_TOO_LARGE, 429 RATE_LIMITED avec Retry-After,
         *     500 INTERNAL_ERROR sans détail interne. Même code/message dans error.
         */
        Error: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": components["schemas"]["Error"];
            };
        };
    };
    parameters: {
        GameId: string;
        Page: number;
        PageSize: number;
    };
    requestBodies: {
        State: {
            content: {
                "application/json": {
                    /** @description Format métier à valider avec le moteur de jeu dans cette PR. */
                    state: {
                        [key: string]: unknown;
                    };
                };
            };
        };
    };
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    getDailyChallenge: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Configuration commune à tous les joueurs */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Challenge"];
                };
            };
            default: components["responses"]["Error"];
        };
    };
    listMyGames: {
        parameters: {
            query?: {
                /** @description Les sauvegardes expirées sont exclues de paused. */
                status?: "in_progress" | "paused" | "finished";
                page?: components["parameters"]["Page"];
                pageSize?: components["parameters"]["PageSize"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Historique trié par createdAt décroissant puis id croissant */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Pagination"] & {
                        items: components["schemas"]["Game"][];
                    };
                };
            };
            default: components["responses"]["Error"];
        };
    };
    startGame: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    /**
                     * @default free
                     * @enum {string}
                     */
                    kind?: "free" | "daily";
                    /**
                     * @default normal
                     * @enum {string}
                     */
                    mode?: "normal" | "assisted";
                    /** @description Obligatoire pour free ; interdit pour daily. */
                    levelId?: string;
                } & ({
                    /** @enum {unknown} */
                    kind?: "free";
                } | {
                    /** @enum {unknown} */
                    kind: "daily";
                });
            };
        };
        responses: {
            201: components["responses"]["Game"];
            default: components["responses"]["Error"];
        };
    };
    getMyGame: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                gameId: components["parameters"]["GameId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["Game"];
            default: components["responses"]["Error"];
        };
    };
    pauseGame: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                gameId: components["parameters"]["GameId"];
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["State"];
        responses: {
            200: components["responses"]["Game"];
            default: components["responses"]["Error"];
        };
    };
    resumeGame: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                gameId: components["parameters"]["GameId"];
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            200: components["responses"]["Game"];
            default: components["responses"]["Error"];
        };
    };
    finishGame: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                gameId: components["parameters"]["GameId"];
            };
            cookie?: never;
        };
        requestBody: components["requestBodies"]["State"];
        responses: {
            200: components["responses"]["Game"];
            default: components["responses"]["Error"];
        };
    };
    getGameLeaderboard: {
        parameters: {
            query?: {
                scope?: "general" | "daily";
                /** @description YYYY-MM-DD Europe/Paris, seulement pour daily ; aujourd'hui par défaut. */
                date?: string;
                page?: components["parameters"]["Page"];
                pageSize?: components["parameters"]["PageSize"];
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Résultats classés, durée calculée côté serveur */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Pagination"] & {
                        /** @enum {string} */
                        scope: "general" | "daily";
                        /** Format: date */
                        date: string | null;
                        items: {
                            rank: number;
                            gameId: string;
                            playerId: string;
                            score: number;
                            /** Format: int64 */
                            durationMs: number;
                        }[];
                    };
                };
            };
            default: components["responses"]["Error"];
        };
    };
}
