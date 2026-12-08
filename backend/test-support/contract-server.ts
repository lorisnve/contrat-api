import { createApp } from '../src/app.js';
import { GameService } from '../src/games.js';
import { engine } from './engine.js';

const games = new GameService(':memory:', engine);
const app = createApp('contract-test-token', { games,
  // Fuzzing must reach the handlers; real rate limiting has its own integration test.
  rateLimitMax: 1_000_000,
});
const server = app.listen(Number(process.env.PORT ?? 4000), '127.0.0.1');
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
  server.close(() => { games.close(); });
});
