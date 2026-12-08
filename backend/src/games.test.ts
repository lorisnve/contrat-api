import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { createApp } from './app.js';
import { ApiError } from './errors.js';
import { dateInParis, GameService, type Game, type HubIntegration } from './games.js';
import { engine } from '../test-support/engine.js';

const free = { kind: 'free', mode: 'normal', levelId: 'fixture-level' } as const;
const daily = { kind: 'daily', mode: 'normal' } as const;
const initial = Date.parse('2026-12-07T10:00:00Z');
function error(code: string) { return (e: unknown) => e instanceof ApiError && e.code === code; }
function address(server: Server) {
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  return `http://127.0.0.1:${addr.port}`;
}
async function close(server: Server) { await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }

test('défi commun et tentative unique persistante sur deux connexions, même après expiration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quest-games-'));
  let now = initial;
  const path = join(dir, 'games.sqlite');
  const first = new GameService(path, engine, () => now);
  const second = new GameService(path, engine, () => now);
  try {
    assert.deepEqual(first.today(), second.today());
    const game = first.start('p_1', daily);
    assert.throws(() => second.start('p_1', daily), error('DAILY_ATTEMPT_USED'));
    assert.equal(second.start('p_2', daily).seed, game.seed);
    first.transition('p_1', game.id, 'pause', { completed: false });
    now += 86_400_000;
    assert.throws(() => second.transition('p_1', game.id, 'resume'), error('SAVE_EXPIRED'));
    assert.deepEqual(first.list('p_1', 1, 50, 'paused').items, []);
    // Expired state was removed durably, even though resume failed.
    assert.equal(first.list('p_1', 1, 50).items[0]?.state, null);
    now = initial;
    assert.throws(() => first.start('p_1', daily), error('DAILY_ATTEMPT_USED'));
  } finally { first.close(); second.close(); rmSync(dir, { recursive: true }); }
});

test('pause/reprise après redémarrage, temps actif serveur et fin idempotente', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quest-resume-'));
  const path = join(dir, 'games.sqlite');
  let now = initial;
  let service = new GameService(path, engine, () => now);
  try {
    const game = service.start('p_1', free);
    now += 1_000;
    const paused = service.transition('p_1', game.id, 'pause', { completed: true });
    assert.equal(paused.durationMs, 1_000);
    assert.equal(Date.parse(paused.expiresAt!), now + 86_400_000);
    assert.throws(() => service.transition('p_1', game.id, 'finish', { completed: true }), error('INVALID_STATE'));
    service.close();
    service = new GameService(path, engine, () => now);
    now += 10_000;
    const resumed = service.transition('p_1', game.id, 'resume');
    assert.deepEqual(resumed.state, { completed: true });
    assert.equal(resumed.expiresAt, null);
    now += 2_000;
    const finished = service.transition('p_1', game.id, 'finish', { completed: true });
    assert.equal(finished.durationMs, 3_000);
    assert.equal(finished.score, 100);
    assert.equal(finished.hubDelivery, 'pending');
    now += 9_000;
    assert.deepEqual(service.transition('p_1', game.id, 'finish', {}), finished);
    assert.throws(() => service.transition('p_1', game.id, 'resume'), error('INVALID_STATE'));
    assert.throws(() => service.get('p_2', game.id), error('NOT_FOUND'));
  } finally { service.close(); rmSync(dir, { recursive: true }); }
});

test('frontière exacte des 24 h et contrôle de l’état métier', () => {
  let now = initial;
  const service = new GameService(':memory:', engine, () => now);
  try {
    const game = service.start('p_1', free);
    assert.throws(() => service.transition('p_1', game.id, 'pause', { cheat: true }), error('BAD_REQUEST'));
    assert.throws(() => service.transition('p_1', game.id, 'finish', {}), error('BAD_REQUEST'));
    service.transition('p_1', game.id, 'pause', {});
    now += 86_400_000 - 1;
    assert.equal(service.get('p_1', game.id).status, 'paused');
    now += 1;
    for (const action of ['pause', 'resume', 'finish'] as const) {
      assert.throws(() => service.transition('p_1', game.id, action, {}), error('SAVE_EXPIRED'));
    }
  } finally { service.close(); }
});

test('classements séparés, meilleur score du joueur, durée et pagination globale ; assisté hors classement', () => {
  let now = initial;
  const service = new GameService(':memory:', engine, () => now);
  const finish = (player: string, duration: number, input = free as { kind: Game['kind']; mode: Game['mode']; levelId?: string }) => {
    const game = service.start(player, input); now += duration;
    return service.transition(player, game.id, 'finish', { completed: true });
  };
  try {
    finish('p_1', 5_000);
    finish('p_2', 2_000);
    finish('p_1', 1_000);
    const assisted = finish('p_3', 0, { ...free, mode: 'assisted' });
    assert.equal(assisted.durationMs, null);
    assert.equal(assisted.hubDelivery, 'not_applicable');
    finish('p_3', 3_000, daily);
    const all = service.leaderboard('general', null, 1, 50);
    assert.equal(all.totalItems, 2);
    assert.deepEqual(all.items.map(i => [i.playerId, i.durationMs]), [['p_1', 1_000], ['p_2', 2_000]]);
    assert.equal(service.leaderboard('general', null, 2, 1).items[0]?.rank, 2);
    assert.deepEqual(service.leaderboard('general', null, 99, 1).items, []);
    assert.equal(service.leaderboard('daily', '2026-12-07', 1, 50).items[0]?.playerId, 'p_3');
    assert.equal(service.list('p_3', 1, 50).totalItems, 2);
    // Assisted daily runs did not consume the normal attempt.
    service.start('p_4', { ...daily, mode: 'assisted' });
    assert.equal(service.start('p_4', daily).mode, 'normal');
  } finally { service.close(); }
});

test('date Europe/Paris : minuit, heure été et heure hiver', () => {
  assert.equal(dateInParis(Date.parse('2026-12-07T23:00:00Z')), '2026-12-08');
  assert.equal(dateInParis(Date.parse('2026-03-29T22:00:00Z')), '2026-03-30');
  assert.equal(dateInParis(Date.parse('2026-10-25T23:00:00Z')), '2026-10-26');
});

test('hub : pas d’envoi à la pause, retry durable après panne et redémarrage, fin sans doublon', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'quest-hub-'));
  const path = join(dir, 'games.sqlite');
  let now = initial;
  let service = new GameService(path, engine, () => now);
  let status = 503;
  const requests: { body: unknown; key: string | undefined }[] = [];
  const hubServer = createServer((req, res) => {
    let data = ''; req.setEncoding('utf8'); req.on('data', chunk => { data += chunk; });
    req.on('end', () => { requests.push({ body: JSON.parse(data), key: req.headers['idempotency-key'] as string });
      res.writeHead(status, { 'Content-Type': 'application/json' }); res.end('{}'); });
  }).listen(0, '127.0.0.1');
  await once(hubServer, 'listening');
  const hub: HubIntegration = { url: address(hubServer) + '/api/v1/scores', gameKey: 'fixture-key',
    tokenForPlayer: player => { assert.equal(player, 'p_1'); return 'fixture-player-token'; },
    payload: game => ({ gameId: 'fixture-game', level: 1, score: game.score }) };
  try {
    const game = service.start('p_1', free);
    service.transition('p_1', game.id, 'pause', {});
    assert.equal(await service.deliverHub(hub), 0);
    assert.equal(requests.length, 0);
    service.transition('p_1', game.id, 'resume'); now += 123;
    service.transition('p_1', game.id, 'finish', { completed: true });
    assert.equal(await service.deliverHub(hub), 0);
    assert.equal(service.get('p_1', game.id).status, 'finished');
    service.close(); service = new GameService(path, engine, () => now);
    status = 201; now += 1_000;
    assert.equal(await service.deliverHub(hub), 1);
    assert.equal(service.get('p_1', game.id).hubDelivery, 'sent');
    service.transition('p_1', game.id, 'finish', {});
    assert.equal(await service.deliverHub(hub), 0);
    assert.equal(requests.length, 2);
    assert.equal(requests[0]?.key, game.id);
    assert.equal(requests[1]?.key, game.id);
    assert.deepEqual(requests[1]?.body, { gameId: 'fixture-game', level: 1, score: 100, durationMs: 123 });
  } finally { service.close(); await close(hubServer); rmSync(dir, { recursive: true }); }
});

test('HTTP : anciens et nouveaux comportements, propriétaire et validation stricte', async () => {
  const games = new GameService(':memory:', engine);
  const events: Record<string, unknown>[] = [];
  const server = createApp('unused', { games, tokens: { 'alice-token': 'p_1', 'bob-token': 'p_2' },
    log: event => { events.push(event); } }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = address(server) + '/api/v1';
  async function call(path: string, method = 'GET', body?: unknown, token = 'alice-token') {
    return fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  }
  try {
    assert.equal((await call('/leaderboard')).status, 200);
    assert.equal((await call('/challenges/today')).status, 200);
    for (const body of [{ ...free, durationMs: 1 }, { ...free, score: 100 }, { ...daily, levelId: 'fixture-level' }, {}]) {
      assert.equal((await call('/games', 'POST', body)).status, 400);
    }
    const started = await call('/games', 'POST', free);
    assert.equal(started.status, 201);
    const game = await started.json() as Game;
    assert.equal((await call(`/games/${game.id}`, 'GET', undefined, 'bob-token')).status, 404);
    for (const action of ['pause', 'resume', 'finish']) {
      assert.equal((await call(`/games/${game.id}/${action}`, 'POST', action === 'resume' ? undefined : { state: {} }, 'bob-token')).status, 404);
    }
    assert.equal((await call(`/games/${game.id}/pause`, 'POST', { state: {}, score: 100 })).status, 400);
    assert.equal((await call('/games?status=unknown')).status, 400);
    assert.equal((await call('/games?pageSize=101')).status, 400);
    assert.equal((await call('/games?page=1&page=2')).status, 400);
    assert.equal((await call('/games/leaderboard?date=2026-12-07')).status, 400);
    assert.equal((await call('/games/leaderboard?scope=daily&date=2026-02-30')).status, 400);
    assert.equal((await call('/games/not-a-uuid')).status, 400);
    assert.equal((await call(`/games/${game.id}/finish`, 'POST', { state: { completed: true } })).status, 200);
    assert.ok(events.some(e => e.behavior === 'legacy'));
    assert.ok(events.some(e => e.behavior === 'games'));
    assert.ok(!JSON.stringify(events).includes('alice-token'));
  } finally { await close(server); games.close(); }
});
