import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.js';
import { GameService } from './games.js';
import { engine } from '../test-support/engine.js';
import { originsFromConfig, Sessions, validateTokens } from './security.js';

const origin = 'http://localhost:5173';
async function fixture(secureCookies = false) {
  const games = new GameService(':memory:', engine);
  const events: Record<string, unknown>[] = [];
  const server = createApp('private-test-token', { games, secureCookies,
    log: event => { events.push(event); } }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return { games, events, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: async () => { await new Promise<void>(resolve => server.close(() => resolve())); games.close(); } };
}
test('CORS exact, credentials, CSP, Referrer-Policy et aucun cache', async () => {
  const f = await fixture();
  try {
    const response = await fetch(f.url + '/api/v1/leaderboard', { headers: { Origin: origin, Authorization: 'Bearer private-test-token' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.equal(response.headers.get('access-control-allow-credentials'), 'true');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
    assert.ok(response.headers.get('content-security-policy')?.includes("default-src 'none'"));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.headers.get('x-powered-by'), null);
    for (const bad of [origin + '.evil.example', 'null', 'https://evil.example']) {
      const denied = await fetch(f.url + '/api/v1/leaderboard', { headers: { Origin: bad } });
      assert.equal(denied.status, 403);
      assert.equal(denied.headers.get('access-control-allow-origin'), null);
    }
  } finally { await f.close(); }
});

test('session HttpOnly : échange, identité cookie, CSRF, invalidation et rotation', async () => {
  const f = await fixture();
  const sessionHeaders = { 'Content-Type': 'application/json', Origin: origin };
  try {
    const login = await fetch(f.url + '/api/session', { method: 'POST', headers: sessionHeaders,
      body: JSON.stringify({ fsqToken: 'private-test-token' }) });
    assert.equal(login.status, 200);
    const setCookie = login.headers.get('set-cookie')!;
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('SameSite=Strict'));
    assert.ok(!setCookie.includes('private-test-token'));
    const cookie = setCookie.split(';')[0]!;
    const body = await login.json();
    assert.equal(body.playerId, 'p_9');
    assert.deepEqual(Object.keys(body).sort(), ['expiresAt', 'playerId']);
    assert.equal((await fetch(f.url + '/api/v1/games', { headers: { Cookie: cookie } })).status, 200);
    const request = { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ levelId: 'fixture-level' }) };
    assert.equal((await fetch(f.url + '/api/v1/games', request)).status, 403);
    assert.equal((await fetch(f.url + '/api/v1/games', { ...request,
      headers: { ...request.headers, Origin: origin, 'X-Requested-With': 'fetch' } })).status, 201);
    const rotated = await fetch(f.url + '/api/session', { method: 'POST',
      headers: { ...sessionHeaders, Cookie: cookie }, body: JSON.stringify({ fsqToken: 'private-test-token' }) });
    const newCookie = rotated.headers.get('set-cookie')!.split(';')[0]!;
    assert.notEqual(newCookie, cookie);
    assert.equal((await fetch(f.url + '/api/v1/games', { headers: { Cookie: cookie } })).status, 401);
    assert.equal((await fetch(f.url + '/api/session', { method: 'DELETE',
      headers: { Cookie: newCookie, Origin: origin, 'X-Requested-With': 'fetch' } })).status, 204);
    assert.equal((await fetch(f.url + '/api/v1/games', { headers: { Cookie: newCookie } })).status, 401);
    assert.ok(!JSON.stringify(f.events).includes('private-test-token'));
    assert.ok(!JSON.stringify(f.events).includes(cookie));
  } finally { await f.close(); }
});

test('cookies production préfixés __Host et Secure ; expiration des sessions', async () => {
  const f = await fixture(true);
  try {
    const login = await fetch(f.url + '/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fsqToken: 'private-test-token' }) });
    const cookie = login.headers.get('set-cookie')!;
    assert.ok(cookie.startsWith('__Host-fsq_session='));
    assert.ok(cookie.includes('Secure'));
    assert.ok(cookie.includes('Path=/'));
    assert.ok(!cookie.includes('Domain='));
  } finally { await f.close(); }
  let now = 0;
  const sessions = new Sessions(() => now);
  const created = sessions.create('p_1', undefined);
  now = created.expiresAt - 1;
  assert.equal(sessions.get(created.token)?.playerId, 'p_1');
  now++;
  assert.equal(sessions.get(created.token), undefined);
  assert.equal(sessions.get('forged'), undefined);
});

test('validation des corps, JSON, compression, taille et jeton URL ; erreurs sans pile', async () => {
  const f = await fixture();
  const headers = { 'Content-Type': 'application/json', Authorization: 'Bearer private-test-token' };
  try {
    for (const body of ['{', JSON.stringify({ fsqToken: 'private-test-token', playerId: 'p_1' }), JSON.stringify({ fsqToken: 1 })]) {
      const response = await fetch(f.url + '/api/session', { method: 'POST', headers, body });
      assert.equal(response.status, 400);
      const data = await response.json();
      assert.equal(data.stack, undefined);
      assert.equal(data.code, 'BAD_REQUEST');
    }
    const tooBig = await fetch(f.url + '/api/session', { method: 'POST', headers,
      body: JSON.stringify({ fsqToken: 'a'.repeat(65_536) }) });
    assert.equal(tooBig.status, 413);
    const encoded = await fetch(f.url + '/api/session', { method: 'POST',
      headers: { ...headers, 'Content-Encoding': 'gzip' }, body: '{}' });
    assert.equal(encoded.status, 415);
    const badToken = await fetch(f.url + '/api/session', { method: 'POST', headers,
      body: JSON.stringify({ fsqToken: 'wrong-token' }) });
    assert.equal(badToken.status, 401);
    assert.equal((await fetch(f.url + '/api/v1/leaderboard?fsq_token=do-not-log', { headers })).status, 400);
    assert.equal((await fetch(f.url + '/api/v1/leaderboard?unknown=1', { headers })).status, 400);
    assert.ok(!JSON.stringify(f.events).includes('do-not-log'));
    const method = await fetch(f.url + '/api/v1/leaderboard', { method: 'DELETE', headers });
    assert.equal(method.status, 405);
    assert.ok(method.headers.get('allow')?.includes('GET'));
  } finally { await f.close(); }
});

test('configuration fermée : pas de wildcard CORS ni token faible en production', () => {
  for (const value of ['*', '', 'https://example.com/path', 'https://example.com/']) {
    assert.throws(() => originsFromConfig(value));
  }
  assert.equal(originsFromConfig('https://one.example,https://two.example').size, 2);
  assert.throws(() => validateTokens({ p_9: 'p_9' }, true));
  assert.throws(() => validateTokens([]));
  assert.throws(() => validateTokens({}));
  assert.deepEqual(validateTokens({ ['a'.repeat(32)]: 'p_1' }, true), { ['a'.repeat(32)]: 'p_1' });
});

test('échec interne du fournisseur : réponse et journaux sans détail sensible', async () => {
  const events: Record<string, unknown>[] = [];
  const server = createApp('private-test-token', {
    verifySessionToken: async () => { throw new Error('sensitive-upstream-detail'); },
    log: event => { events.push(event); },
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/session`;
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fsqToken: 'private-test-token' }) });
    assert.equal(response.status, 500);
    const body = await response.text();
    assert.ok(!body.includes('sensitive-upstream-detail'));
    assert.ok(!body.includes('stack'));
    assert.ok(!JSON.stringify(events).includes('sensitive-upstream-detail'));
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
});
