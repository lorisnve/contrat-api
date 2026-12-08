export interface paths {
    "/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Échanger un jeton vérifié contre un cookie de session */
        post: operations["createSession"];
        /**
         * Invalider sa session et effacer le cookie
         * @description Sans session, reste idempotent (204). Avec cookie, protection CSRF requise.
         */
        delete: operations["deleteSession"];
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: never;
    responses: {
        /**
         * @description 400 BAD_REQUEST, 401 INVALID_TOKEN, 403 BAD_REQUEST (origine/CSRF),
         *     405 BAD_REQUEST avec Allow, 413 PAYLOAD_TOO_LARGE, 415 BAD_REQUEST,
         *     429 RATE_LIMITED avec Retry-After, 500 INTERNAL_ERROR sans détail interne.
         */
        Error: {
            headers: {
                [name: string]: unknown;
            };
            content: {
                "application/json": {
                    /** @enum {string} */
                    code: "BAD_REQUEST" | "INVALID_TOKEN" | "PAYLOAD_TOO_LARGE" | "RATE_LIMITED" | "INTERNAL_ERROR";
                    message: string;
                    error: {
                        code: string;
                        message: string;
                    };
                    retryAfterSeconds?: number;
                };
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
    createSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": {
                    fsqToken: string;
                };
            };
        };
        responses: {
            /** @description Identité vérifiée ; cookie opaque envoyé dans Set-Cookie */
            200: {
                headers: {
                    "Set-Cookie"?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        playerId: string;
                        /** Format: date-time */
                        expiresAt: string;
                    };
                };
            };
            default: components["responses"]["Error"];
        };
    };
    deleteSession: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Session invalidée, aucun corps de réponse */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            default: components["responses"]["Error"];
        };
    };
}
