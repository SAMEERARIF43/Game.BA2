import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  ensurePlayerIdentity,
  fetchCareerProfile,
  fetchLeaderboard,
  syncPlayerLoadout,
  type CareerProfile,
  type LeaderboardEntry,
} from '../src/network/statsApi.ts';
import { buildPrivateRoomJoinOptions } from '../src/multiplayer/NetworkManager.ts';
import {
  clearPlayerIdentity,
  loadPlayerIdentity,
  PLAYER_IDENTITY_STORAGE_KEY,
  savePlayerIdentity,
} from '../src/storage/playerIdentityStorage.ts';
import { CareerPanel } from '../src/ui/CareerPanel.tsx';
import { MainMenu } from '../src/ui/MainMenu.tsx';
import { DEFAULT_SETTINGS } from '../src/settings/settingsStorage.ts';

function createMemoryWindow() {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem(key: string): string | null {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      store.set(key, String(value));
    },
    removeItem(key: string): void {
      store.clear();
    },
  };
  return { windowObj: { localStorage: mockLocalStorage }, store };
}

function profileFixture(): CareerProfile {
  return {
    playerId: '11111111-1111-4111-8111-111111111111',
    callsign: 'Ghost',
    preferredCharacter: 'assault',
    preferredTactical: 'smoke_grenade',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    stats: {
      kills: 24,
      deaths: 8,
      wins: 6,
      matchesPlayed: 10,
      bombPlants: 3,
      bombDefuses: 2,
    },
    recentMatches: [{
      matchId: '22222222-2222-4222-8222-222222222222',
      mode: 'bomb',
      mapId: 'urban',
      winner: 'blue',
      playedAt: '2026-12-12T12:00:00.000Z',
      kills: 5,
      deaths: 2,
      won: true,
      bombPlants: 1,
      bombDefuses: 1,
    }],
  };
}

test('Neon stats API provisions identities, clears stale tokens, and falls back offline', async () => {
  const previousWindow = (globalThis as { window?: unknown }).window;
  const previousFetch = (globalThis as { fetch?: typeof fetch }).fetch;
  const { windowObj, store } = createMemoryWindow();
  (globalThis as { window?: unknown }).window = windowObj;

  try {
    clearPlayerIdentity();
    const token = 'a'.repeat(64);
    let provisionPayload: unknown = null;
    (globalThis as { fetch?: typeof fetch }).fetch = (async (_url, init) => {
      provisionPayload = JSON.parse(String(init?.body));
      return new Response(JSON.stringify({
        playerId: '11111111-1111-4111-8111-111111111111',
        token,
      }), { status: 201, headers: { 'Content-Type': 'application/json' } });
    }) as typeof fetch;

    const identity = await ensurePlayerIdentity({
      callsign: 'Ghost',
      preferredCharacter: 'assault',
      preferredTactical: 'smoke_grenade',
    });
    assert.equal(identity?.token, token);
    assert.deepEqual(provisionPayload, {
      callsign: 'Ghost',
      preferredCharacter: 'assault',
      preferredTactical: 'smoke_grenade',
    });
    assert.equal(loadPlayerIdentity()?.playerId, '11111111-1111-4111-8111-111111111111');

    const sameIdentity = await ensurePlayerIdentity({
      callsign: 'Changed locally',
      preferredCharacter: 'vanguard',
      preferredTactical: 'flashbang',
    });
    assert.equal(sameIdentity?.token, token);

    (globalThis as { fetch?: typeof fetch }).fetch = (async () =>
      new Response(JSON.stringify({ error: 'unauthorized' }), { status: 401 })
    ) as typeof fetch;
    assert.equal(await fetchCareerProfile(token), null);
    assert.equal(store.has(PLAYER_IDENTITY_STORAGE_KEY), false);
    assert.equal(loadPlayerIdentity(), null);

    (globalThis as { fetch?: typeof fetch }).fetch = (async () =>
      new Response(JSON.stringify({ error: 'unavailable' }), { status: 503 })
    ) as typeof fetch;
    assert.equal(await ensurePlayerIdentity({
      callsign: 'Ghost',
      preferredCharacter: 'assault',
      preferredTactical: 'smoke_grenade',
    }), null);
    assert.equal(await fetchLeaderboard(25), null);

    (globalThis as { fetch?: typeof fetch }).fetch = (async () =>
      Promise.reject(new Error('offline'))
    ) as typeof fetch;
    assert.equal(await ensurePlayerIdentity({
      callsign: 'Ghost',
      preferredCharacter: 'assault',
      preferredTactical: 'smoke_grenade',
    }), null);

    savePlayerIdentity({
      playerId: '11111111-1111-4111-8111-111111111111',
      token,
    });
    let syncPayload: unknown = null;
    (globalThis as { fetch?: typeof fetch }).fetch = (async (_url, init) => {
      syncPayload = JSON.parse(String(init?.body));
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    assert.equal(await syncPlayerLoadout(token, {
      callsign: 'Ghost Two',
      preferredCharacter: 'vanguard',
      preferredTactical: 'flashbang',
    }), true);
    assert.deepEqual(syncPayload, {
      callsign: 'Ghost Two',
      preferredCharacter: 'vanguard',
      preferredTactical: 'flashbang',
    });
  } finally {
    if (previousFetch === undefined) {
      delete (globalThis as { fetch?: typeof fetch }).fetch;
    } else {
      (globalThis as { fetch?: typeof fetch }).fetch = previousFetch;
    }
    if (previousWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = previousWindow;
    }
  }
});

test('Network room join options include playerToken only when available', () => {
  const withToken = buildPrivateRoomJoinOptions(
    'Ghost',
    '',
    'assault',
    'ak47',
    'a'.repeat(64)
  );
  assert.equal(withToken.playerToken, 'a'.repeat(64));
  assert.equal(withToken.playerName, 'Ghost');
  assert.equal(withToken.characterId, 'assault');

  const guest = buildPrivateRoomJoinOptions(
    'Ghost',
    undefined,
    undefined,
    undefined,
    undefined
  );
  assert.equal(Object.hasOwn(guest, 'playerToken'), false);
  assert.equal(Object.hasOwn(guest, 'characterId'), false);
  assert.equal(Object.hasOwn(guest, 'weaponId'), false);
});

test('Career UI renders online data and local fallback without horizontal overflow', () => {
  const profile = profileFixture();
  const leaderboard: LeaderboardEntry[] = [
    {
      playerId: profile.playerId,
      callsign: 'Ghost',
      kills: 24,
      deaths: 8,
      wins: 6,
      matchesPlayed: 10,
    },
  ];

  const online = renderToStaticMarkup(
    React.createElement(CareerPanel, {
      callsign: 'Ghost',
      profile,
      leaderboard,
      localKills: 24,
      localWins: 6,
      localMatches: 10,
      loading: false,
      fallbackMode: false,
      onRefresh: () => {},
      currentPlayerId: profile.playerId,
    })
  );
  assert.ok(online.includes('SYNCED'));
  assert.ok(online.includes('Recent Online Matches'));
  assert.ok(online.includes('Global Leaderboard'));
  assert.ok(online.includes('BOMB PLANTS'));
  assert.ok(online.includes('Ghost'));
  assert.match(online, /border-l-amber-400/);

  const offline = renderToStaticMarkup(
    React.createElement(CareerPanel, {
      callsign: 'Operator-101',
      profile: null,
      leaderboard: [],
      localKills: 12,
      localWins: 2,
      localMatches: 4,
      loading: false,
      fallbackMode: true,
      notice: 'Career service unavailable or offline. Showing local progression fallback.',
      onRefresh: () => {},
      currentPlayerId: null,
    })
  );
  assert.ok(offline.includes('LOCAL FALLBACK'));
  assert.ok(offline.includes('No online matches played yet.'));
  assert.ok(offline.includes('Leaderboard unavailable.'));
  assert.ok(!offline.includes('overflow-x-auto'));

  const menu = renderToStaticMarkup(
    React.createElement(MainMenu, {
      selectedMapId: 'urban',
      selectedCharacterId: 'assault',
      selectedGunId: 'ak47',
      knifeCharmId: 'tactical_tag',
      tacticalEquipmentId: 'smoke_grenade',
      settings: DEFAULT_SETTINGS,
      xp: 0,
      onSelectCharacter: () => {},
      onSelectGun: () => {},
      onSelectKnifeCharm: () => {},
      onSelectTacticalEquipment: () => {},
      onPlayOfflineTdm: () => {},
      onOpenCustomMatch: () => {},
      onOpenMapSelect: () => {},
      onUpdateSettings: () => {},
    })
  );
  const nav = menu.match(/<nav class="([^"]*)" aria-label="Main Menu Navigation">/);
  assert.ok(nav);
  assert.match(nav[1], /\bflex-wrap\b/);
  assert.match(nav[1], /\bsm:flex-nowrap\b/);
  assert.equal((menu.match(/<span>(PLAY|LOADOUT|CAREER|MAPS|SETTINGS|CONTROLS)<\/span>/g) ?? []).length, 6);
  assert.ok(menu.includes('<span>CAREER</span>'));
});
