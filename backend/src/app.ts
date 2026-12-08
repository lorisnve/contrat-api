import { timingSafeEqual } from 'node:crypto';
import cors from 'cors';
import express, { type Request, type Response, type ErrorRequestHandler } from 'express';
import { getLeaderboard, type Period } from './leaderboard.js';
import { ApiError } from './errors.js';
import { gameRoutes } from './game-routes.js';
import type { GameService } from './games.js';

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
}

export function createApp(playerToken = process.env.PLAYER_TOKEN || defaultPlayerToken, options: AppOptions = {}) {
  const app = express();
  const rateLimits = new Map<string, RateLimitBucket>();
  const allowedOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173';
  let requestsSinceCleanup = 0;
  const tokens = options.tokens ?? { [playerToken]: 'p_9' };
  const log = options.log ?? ((event: Record<string, unknown>) => console.info(JSON.stringify(event)));

  app.disable('x-powered-by');
  app.use(cors({ origin: allowedOrigin }));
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

  app.use('/api/v1', (request, response, next) => {
    const authorization = request.header('authorization') ?? '';
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authorization);
    const bearerToken = bearerMatch?.[1];

    const entry = bearerToken && Object.entries(tokens).find(([token]) => isValidToken(bearerToken, token));
    if (!entry) {
      errorResponse(response, 401, 'INVALID_TOKEN', 'Jeton invalide ou expiré');
      return;
    }
    response.locals.playerId = entry[1];
    next();
  });
  app.use(express.json({ limit: '64kb', strict: true }));

  app.get('/api/v1/leaderboard', (request: Request, response: Response) => {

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
    if (error instanceof ApiError) { errorResponse(response, error.status, error.code, error.message); return; }
    const type = (error as { type?: string } | null)?.type;
    if (type === 'entity.too.large') { errorResponse(response, 413, 'PAYLOAD_TOO_LARGE', 'Corps trop volumineux'); return; }
    if (type === 'entity.parse.failed') { errorResponse(response, 400, 'BAD_REQUEST', 'JSON invalide'); return; }
    log({ event: 'api_error', code: 'INTERNAL_ERROR' });
    errorResponse(response, 500, 'INTERNAL_ERROR', 'Erreur interne');
  };
  app.use(handleError);

  return app;
}
