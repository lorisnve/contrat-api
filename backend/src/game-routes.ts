import { Router } from 'express';
import { z } from 'zod';
import { ApiError } from './errors.js';
import { dateInParis, type GameService } from './games.js';

const positiveInt = z.string().regex(/^[0-9]+$/).transform(Number)
  .pipe(z.number().int().min(1).max(Number.MAX_SAFE_INTEGER));
const pagination = {
  page: positiveInt.optional().default(1),
  pageSize: positiveInt.pipe(z.number().max(100)).optional().default(50),
};
const startBody = z.strictObject({
  kind: z.enum(['free', 'daily']).default('free'),
  mode: z.enum(['normal', 'assisted']).default('normal'),
  levelId: z.string().min(1).optional(),
}).refine(value => value.kind === 'daily' ? value.levelId === undefined : value.levelId !== undefined);
const stateBody = z.strictObject({ state: z.record(z.string(), z.unknown()) });
const historyQuery = z.strictObject({ ...pagination, status: z.enum(['in_progress', 'paused', 'finished']).optional() });
const rankingQuery = z.strictObject({ ...pagination, scope: z.enum(['general', 'daily']).default('general'),
  date: z.iso.date().optional(),
}).refine(value => value.scope === 'daily' || value.date === undefined);
const gameId = z.uuid();
export function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new ApiError(400, 'BAD_REQUEST', 'Corps ou paramètres invalides');
  return result.data;
}
function noQuery(input: unknown): void { parse(z.strictObject({}), input); }
function noBody(input: unknown): void {
  if (input !== undefined) throw new ApiError(400, 'BAD_REQUEST', 'Cette route n’accepte pas de corps');
}
export function gameRoutes(games: GameService): Router {
  const router = Router();
  router.get('/challenges/today', (req, res) => {
    noQuery(req.query); noBody(req.body); res.json(games.today());
  });
  // Static route comes before /games/:gameId.
  router.get('/games/leaderboard', (req, res) => {
    noBody(req.body);
    const query = parse(rankingQuery, req.query);
    res.json(games.leaderboard(query.scope, query.scope === 'daily' ? query.date ?? dateInParis(Date.now()) : null,
      query.page, query.pageSize));
  });
  router.post('/games', (req, res) => {
    noQuery(req.query);
    const game = games.start(res.locals.playerId as string, parse(startBody, req.body));
    res.location(`/api/v1/games/${game.id}`).status(201).json(game);
  });
  router.get('/games', (req, res) => {
    noBody(req.body);
    const query = parse(historyQuery, req.query);
    res.json(games.list(res.locals.playerId as string, query.page, query.pageSize, query.status));
  });
  router.get('/games/:gameId', (req, res) => {
    noQuery(req.query); noBody(req.body);
    res.json(games.get(res.locals.playerId as string, parse(gameId, req.params.gameId)));
  });
  for (const action of ['pause', 'resume', 'finish'] as const) {
    router.post(`/games/:gameId/${action}`, (req, res) => {
      noQuery(req.query);
      const id = parse(gameId, req.params.gameId);
      const state = action === 'resume' ? (noBody(req.body), undefined) : parse(stateBody, req.body).state;
      res.json(games.transition(res.locals.playerId as string, id, action, state));
    });
  }
  return router;
}
