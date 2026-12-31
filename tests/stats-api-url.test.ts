import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';
import { createStatsRouter } from '../server/routes/statsRoutes.ts';
import {
  buildStatsApiUrl,
  ensurePlayerIdentity,
  fetchCareerProfile,
  fetchLeaderboard,
  resolveStatsApiBaseUrl,
  syncPlayerLoadout,
} from '../src/network/statsApi.ts';

const loadout = {
  callsign: 'Guest',
  preferredCharacter: 'assault',
  preferredTactical: 'smoke_grenade',
} as const;
const token = 'a'.repeat(64);

test('stats URLs have exactly one API prefix for local, proxied and absolute bases', () => {
  assert.equal(resolveStatsApiBaseUrl(), '/api');
  for (const [base, expected] of [
    [undefined, '/api'], ['', '/api'], ['   ', '/api'], ['/', '/api'],
    ['/api', '/api'], ['/api/', '/api'], [' /api/ ', '/api'],
    ['/strike-force//api/', '/strike-force/api'],
    ['https://game.example.com', 'https://game.example.com/api'],
    ['https://game.example.com/', 'https://game.example.com/api'],
    ['https://game.example.com/api', 'https://game.example.com/api'],
    [' https://game.example.com/api/ ', 'https://game.example.com/api'],
    ['https://game.example.com/strike-force/api/', 'https://game.example.com/strike-force/api'],
    ['http://localhost:3000//proxy//api/api/', 'http://localhost:3000/proxy/api'],
    ['ws://localhost:3000/', 'http://localhost:3000/api'],
    ['wss://game.example.com/proxy/api', 'https://game.example.com/proxy/api'],
  ] as const) {
    for (const endpoint of ['players', '/players', 'api/players', '/api/players', '/api//players/']) {
      assert.equal(buildStatsApiUrl(base, endpoint), expected + '/players');
    }
    assert.equal(buildStatsApiUrl(base, '/api/me//loadout'), expected + '/me/loadout');
  }
});

test('invalid, credential-bearing or unsafe bases revert to same origin', () => {
  for (const base of ['javascript:alert(1)', 'data:text/html,hello', '//example.com', 'ftp://example.com',
    'https://', 'https:///host', 'https://bad host', 'https://example.com:bad',
    'https://user@example.com', 'https://example.com?query', 'https://example.com/#fragment']) {
    assert.equal(buildStatsApiUrl(base, 'me'), '/api/me');
  }
});

test('reserved characters and navigation-only IDs cannot escape a path segment', () => {
  const url = buildStatsApiUrl('/api', 'players', '../a/b?c#d');
  assert.equal(url, '/api/players/..%2Fa%2Fb%3Fc%23d');
  for (const id of ['.', '..', '../name', '%2E%2E', 'a/b', '?#', 'a b']) {
    const parsed = new URL(buildStatsApiUrl(undefined, 'players', id), 'https://game.example.com');
    assert.match(parsed.pathname, /^\/api\/players\/[^/]+$/);
    assert.equal(parsed.search + parsed.hash, '');
  }
});

async function checkFallbacks() {
  assert.equal(await ensurePlayerIdentity(loadout), null);
  assert.equal(await fetchCareerProfile(token), null);
  assert.equal(await syncPlayerLoadout(token, loadout), false);
  assert.equal(await fetchLeaderboard(125), null);
}

test('all four requests reach the mounted Express router and retain their disabled-DB fallbacks', async t => {
  const app = express();
  app.use(express.json());
  app.use('/api', createStatsRouter(() => null));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const origin = 'http://127.0.0.1:' + address.port;
  const originalFetch = globalThis.fetch;
  const calls: Array<[string, string, number]> = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const response = await originalFetch(origin + url, init);
    calls.push([init.method ?? 'GET', url, response.status]);
    return response;
  });
  await checkFallbacks();
  assert.deepEqual(calls, [
    ['POST', '/api/players', 503],
    ['GET', '/api/me', 503],
    ['PUT', '/api/me/loadout', 503],
    ['GET', '/api/leaderboard?limit=100', 503],
  ]);
});

test('offline fetch failures preserve guest play for every stats request', async t => {
  const offline = t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  await checkFallbacks();
  assert.equal(offline.mock.callCount(), 4);
});
