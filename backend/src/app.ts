import { timingSafeEqual } from 'node:crypto';
import cors from 'cors';
import helmet from 'helmet';
import express, { type Request, type Response, type ErrorRequestHandler } from 'express';
import { getLeaderboard, type Period } from './leaderboard.js';
import { ApiError } from './errors.js';
import { gameRoutes, parse } from './game-routes.js';
import type { GameService } from './games.js';
import { cookieToken, originsFromConfig, sessionBody, Sessions, validateTokens } from './security.js';
import { z } from 'zod';

const defaultPlayerToken = 'p_9';
const maxPageSize = 100;
const rateLimitWindowMs = 60_000;
const rateLimitMaxRequests = 100;

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

function errorResponse(
  response: Response,
  status: number,
  code: string,
  message: string,
  retryAfterSeconds?: number,
): void {
  response.status(status).json({
    code,
    message,
    ...(retryAfterSeconds === undefined ? {} : { retryAfterSeconds }),
    error: { code, message },
  });
}

function isValidToken(candidate: string, expected: string): boolean {
  const candidateBuffer = Buffer.from(candidate);
  const expectedBuffer = Buffer.from(expected);
  return candidateBuffer.length === expectedBuffer.length
    && timingSafeEqual(candidateBuffer, expectedBuffer);
}

function readPositiveInteger(value: unknown): number | undefined {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    return undefined;
  }

  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : undefined;
}

export interface AppOptions {
  games?: GameService;
  tokens?: Readonly<Record<string, string>>;
  log?: (event: Record<string, unknown>) => void;
  rateLimitMax?: number;
  verifySessionToken?: (token: string) => Promise<string | undefined>;
  secureCookies?: boolean;
  clock?: () => number;
}

export function createApp(playerToken = process.env.PLAYER_TOKEN || defaultPlayerToken, options: AppOptions = {}) {
  const app = express();
  const rateLimits = new Map<string, RateLimitBucket>();
  const allowedOrigins = originsFromConfig(process.env.CORS_ORIGIN || 'http://localhost:5173');
  let requestsSinceCleanup = 0;
  const tokens = validateTokens(options.tokens ?? { [playerToken]: 'p_9' }, process.env.NODE_ENV === 'production');
  const sessions = new Sessions(options.clock);
  const secureCookies = options.secureCookies ?? process.env.NODE_ENV === 'production';
  const cookieName = secureCookies ? '__Host-fsq_session' : 'fsq_session';
  const cookieOptions = { httpOnly: true, secure: secureCookies, sameSite: 'strict' as const, path: '/' };
  const playerForToken = (token: string) => Object.entries(tokens).find(([expected]) => isValidToken(token, expected))?.[1];
  const log = options.log ?? ((event: Record<string, unknown>) => console.info(JSON.stringify(event)));

  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    referrerPolicy: { policy: 'no-referrer' } }));
  app.use((_request, response, next) => { response.setHeader('Cache-Control', 'no-store'); next(); });
  app.use((request, response, next) => {
    const origin = request.header('origin');
    if (origin && !allowedOrigins.has(origin)) {
      errorResponse(response, 403, 'BAD_REQUEST', 'Origine non autorisée'); return;
    }
    next();
  });
  app.use(cors({ origin: [...allowedOrigins], credentials: true, methods: ['GET', 'HEAD', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'X-Requested-With'], exposedHeaders: ['Retry-After'] }));
  app.use((request, response, next) => {
    response.on('finish', () => log({ event: 'api_request',
      behavior: request.path === '/api/v1/leaderboard' ? 'legacy' : 'games',
      method: request.method, route: request.route?.path ?? 'unmatched', status: response.statusCode }));
    next();
  });
  app.use((request, response, next) => {
    const now = Date.now();
    const clientKey = request.ip ?? 'unknown';
    const bucket = rateLimits.get(clientKey);

    requestsSinceCleanup += 1;
    if (requestsSinceCleanup === 256) {
      for (const [key, value] of rateLimits) {
        if (value.resetAt <= now) {
          rateLimits.delete(key);
        }
      }
      requestsSinceCleanup = 0;
    }

    if (!bucket || bucket.resetAt <= now) {
      if (!bucket && rateLimits.size >= 10_000) {
        response.setHeader('Retry-After', '60');
        errorResponse(response, 429, 'RATE_LIMITED', 'Trop de requêtes', 60); return;
      }
      rateLimits.set(clientKey, { count: 1, resetAt: now + rateLimitWindowMs });
      next();
      return;
    }

    if (bucket.count >= (options.rateLimitMax ?? rateLimitMaxRequests)) {
      const retryAfterSeconds = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
      response.setHeader('Retry-After', retryAfterSeconds);
      errorResponse(response, 429, 'RATE_LIMITED', 'Trop de requêtes', retryAfterSeconds);
      return;
    }

    bucket.count += 1;
    next();
  });

  app.use(express.json({ limit: '64kb', strict: true, inflate: false }));
  app.use((request, response, next) => {
    if ('fsq_token' in request.query) { errorResponse(response, 400, 'BAD_REQUEST', 'Transmettre le jeton dans le corps de session'); return; }
    next();
  });
  const sessionFromRequest = (request: Request) => cookieToken(request.header('cookie'), cookieName);
  const csrfAllowed = (request: Request) => allowedOrigins.has(request.header('origin') ?? '')
    && request.header('x-requested-with') === 'fetch';
  app.post('/api/session', async (request, response) => {
    parse(z.strictObject({}), request.query);
    const { fsqToken } = parse(sessionBody, request.body);
    const playerId = options.verifySessionToken ? await options.verifySessionToken(fsqToken) : playerForToken(fsqToken);
    if (!playerId) throw new ApiError(401, 'INVALID_TOKEN', 'Jeton invalide ou expiré');
    if (typeof playerId !== 'string' || playerId.length > 128) throw new Error('Identité du fournisseur invalide');
    const session = sessions.create(playerId, sessionFromRequest(request));
    response.cookie(cookieName, session.token, { ...cookieOptions, maxAge: 2 * 60 * 60 * 1000 });
    response.json({ playerId, expiresAt: new Date(session.expiresAt).toISOString() });
  });
  app.delete('/api/session', (request, response) => {
    parse(z.strictObject({}), request.query);
    if (request.body !== undefined) throw new ApiError(400, 'BAD_REQUEST', 'Cette route n’accepte pas de corps');
    const token = sessionFromRequest(request);
    if (token && !csrfAllowed(request)) throw new ApiError(403, 'BAD_REQUEST', 'Protection CSRF : origine et header requis');
    if (token) sessions.remove(token);
    response.clearCookie(cookieName, cookieOptions).status(204).end();
  });
  app.use('/api/v1', (request, response, next) => {
    const authorization = request.header('authorization') ?? '';
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authorization);
    const bearerToken = bearerMatch?.[1];

    const session = authorization ? undefined : sessions.get(sessionFromRequest(request));
    const playerId = bearerToken ? playerForToken(bearerToken) : session?.playerId;
    if (!playerId) {
      errorResponse(response, 401, 'INVALID_TOKEN', 'Jeton invalide ou expiré');
      return;
    }
    if (session && !['GET', 'HEAD', 'OPTIONS'].includes(request.method) && !csrfAllowed(request)) {
      errorResponse(response, 403, 'BAD_REQUEST', 'Protection CSRF : origine et header requis'); return;
    }
    response.locals.playerId = playerId;
    next();
  });

  app.get('/api/v1/leaderboard', (request: Request, response: Response) => {
    if (request.body !== undefined || Object.keys(request.query).some(key => !['period', 'page', 'pageSize'].includes(key))) {
      errorResponse(response, 400, 'BAD_REQUEST', 'Corps ou paramètres invalides'); return;
    }

    const periodParam = request.query.period;
    const pageParam = request.query.page;
    const pageSizeParam = request.query.pageSize;
    const page = pageParam === undefined ? 1 : readPositiveInteger(pageParam);
    const pageSize = pageSizeParam === undefined ? 50 : readPositiveInteger(pageSizeParam);

    if (periodParam !== undefined && periodParam !== 'season' && periodParam !== 'today') {
      errorResponse(response, 400, 'BAD_REQUEST', 'period doit être season ou today');
      return;
    }

    const period: Period = periodParam ?? 'season';

    if (page === undefined) {
      errorResponse(response, 400, 'BAD_REQUEST', 'page doit être un entier supérieur ou égal à 1');
      return;
    }

    if (pageSize === undefined || pageSize > maxPageSize) {
      errorResponse(response, 400, 'BAD_REQUEST', 'pageSize doit être compris entre 1 et 100');
      return;
    }

    response.json(getLeaderboard(period, page, pageSize));
  });

  if (options.games) app.use('/api/v1', gameRoutes(options.games));
  app.use((request, response, next) => {
    let allow: string | undefined;
    if (request.path === '/api/v1/leaderboard') allow = 'GET, HEAD, OPTIONS';
    else if (request.path === '/api/session') allow = 'POST, DELETE, OPTIONS';
    else if (options.games) {
      if (request.path === '/api/v1/games') allow = 'GET, HEAD, POST, OPTIONS';
      else if (/^\/api\/v1\/(challenges\/today|games\/leaderboard|games\/[^/]+)$/.test(request.path)) allow = 'GET, HEAD, OPTIONS';
      else if (/^\/api\/v1\/games\/[^/]+\/(pause|resume|finish)$/.test(request.path)) allow = 'POST, OPTIONS';
    }
    if (allow) {
      response.setHeader('Allow', allow);
      errorResponse(response, 405, 'BAD_REQUEST', 'Méthode non autorisée');
      return;
    }
    next();
  });
  app.use((_request, response) => errorResponse(response, 404, 'NOT_FOUND', 'Route introuvable'));
  const handleError: ErrorRequestHandler = (error: unknown, _request, response, _next) => {
    if (error instanceof ApiError) {
      if (error.status === 429) response.setHeader('Retry-After', '60');
      errorResponse(response, error.status, error.code, error.message, error.status === 429 ? 60 : undefined); return;
    }
    const type = (error as { type?: string } | null)?.type;
    if (type === 'entity.too.large') { errorResponse(response, 413, 'PAYLOAD_TOO_LARGE', 'Corps trop volumineux'); return; }
    if (type === 'entity.parse.failed') { errorResponse(response, 400, 'BAD_REQUEST', 'JSON invalide'); return; }
    if (type === 'encoding.unsupported' || type === 'charset.unsupported') {
      errorResponse(response, 415, 'BAD_REQUEST', 'Encodage non supporté'); return;
    }
    log({ event: 'api_error', code: 'INTERNAL_ERROR' });
    errorResponse(response, 500, 'INTERNAL_ERROR', 'Erreur interne');
  };
  app.use(handleError);

  return app;
}
