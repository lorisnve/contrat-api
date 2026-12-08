import 'dotenv/config';
import { createApp } from './app.js';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { GameService, type GameEngine, type HubIntegration } from './games.js';

if (process.env.NODE_ENV === 'production' && !process.env.PLAYER_TOKEN && !process.env.PLAYER_TOKENS) {
  throw new Error('PLAYER_TOKEN doit être configuré en production');
}

const port = Number(process.env.PORT || 3001);

if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error('PORT doit être un entier compris entre 1 et 65535');
}

let games: GameService | undefined;
let hub: HubIntegration | undefined;
if (process.env.GAMES_ENABLED === 'true') {
  if (!process.env.GAME_ENGINE_MODULE) throw new Error('GAME_ENGINE_MODULE requis pour activer les parties');
  const module = await import(pathToFileURL(resolve(process.env.GAME_ENGINE_MODULE)).href) as
    { engine?: GameEngine; hub?: HubIntegration };
  if (!module.engine || typeof module.engine.validateState !== 'function' || typeof module.engine.finalScore !== 'function') {
    throw new Error('Le module doit exporter engine (levels, validateState, finalScore)');
  }
  const dbPath = resolve(process.env.DATABASE_PATH ?? 'data/games.sqlite');
  mkdirSync(dirname(dbPath), { recursive: true });
  games = new GameService(dbPath, module.engine);
  hub = module.hub;
}
const tokens = process.env.PLAYER_TOKENS ? JSON.parse(process.env.PLAYER_TOKENS) as Record<string, string> : undefined;
const app = createApp(process.env.PLAYER_TOKEN, { ...(games ? { games } : {}), ...(tokens ? { tokens } : {}) });
const server = app.listen(port, () => {
  console.log(`API classement disponible sur http://localhost:${port}/api/v1/leaderboard`);
  console.info(JSON.stringify({ event: 'features', games: !!games, hub: !!hub }));
});
let delivery: Promise<number> | undefined;
const worker = games && hub ? setInterval(() => {
  if (!delivery) delivery = games!.deliverHub(hub!).catch(() => {
    console.error(JSON.stringify({ event: 'hub_worker_error' }));
    return 0;
  }).finally(() => { delivery = undefined; });
}, 5_000) : undefined;
worker?.unref();
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
  if (worker) clearInterval(worker);
  server.close(() => {
    void (delivery ?? Promise.resolve()).finally(() => { games?.close(); });
  });
});
