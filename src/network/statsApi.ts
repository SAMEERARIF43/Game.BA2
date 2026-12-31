import {
  clearPlayerIdentity,
  loadPlayerIdentity,
  savePlayerIdentity,
  type PersistentPlayerIdentity,
} from '../storage/playerIdentityStorage';

export interface CareerStats {
  kills: number;
  deaths: number;
  wins: number;
  matchesPlayed: number;
  bombPlants: number;
  bombDefuses: number;
}

export interface RecentMatch {
  matchId: string;
  mode: 'tdm' | 'ffa' | 'bomb';
  mapId: string;
  winner: string | null;
  playedAt: string;
  kills: number;
  deaths: number;
  won: boolean;
  bombPlants: number;
  bombDefuses: number;
}

export interface CareerProfile {
  playerId: string;
  callsign: string;
  preferredCharacter: 'assault' | 'vanguard' | 'breacher' | 'marksman';
  preferredTactical:
    | 'smoke_grenade'
    | 'flashbang'
    | 'frag_grenade'
    | 'stun_grenade';
  createdAt: string;
  updatedAt: string;
  stats: CareerStats;
  recentMatches: RecentMatch[];
}

export interface LeaderboardEntry {
  playerId: string;
  callsign: string;
  kills: number;
  deaths: number;
  wins: number;
  matchesPlayed: number;
}

export interface PlayerLoadoutInput {
  callsign: string;
  preferredCharacter: 'assault' | 'vanguard' | 'breacher' | 'marksman';
  preferredTactical:
    | 'smoke_grenade'
    | 'flashbang'
    | 'frag_grenade'
    | 'stun_grenade';
}

function getMetaEnv(): Record<string, string | undefined> | undefined {
  return (import.meta as { env?: Record<string, string | undefined> }).env;
}

// Endpoints are fixed route names. Pass any dynamic IDs separately as path segments.
export function buildStatsApiUrl(base: string | undefined, endpoint: string, ...ids: string[]): string {
  const raw = base?.trim() ?? '';
  let origin = '';
  let prefix = '';
  if (!/[\\?#\s]/.test(raw)) {
    if (/^\/(?!\/)/.test(raw)) {
      prefix = raw;
    } else if (/^(https?|wss?):\/\/[^/]/i.test(raw)) {
      try {
        const url = new URL(raw);
        if (!url.username && !url.password) {
          origin = url.origin.replace(/^ws/, 'http');
          prefix = url.pathname;
        }
      } catch {
        // Invalid configuration uses the same-origin API.
      }
    }
  }

  const parts = [prefix, 'api', endpoint].join('/').split('/').filter(Boolean);
  const path = parts.filter((part, i) => part !== 'api' || parts[i - 1] !== 'api');
  for (const id of ids) {
    // Browsers collapse both literal dots and %2E in standalone navigation segments.
    path.push(id === '.' || id === '..' ? '%252E'.repeat(id.length) : encodeURIComponent(id));
  }
  return origin + '/' + path.join('/');
}

export function resolveStatsApiBaseUrl(endpoint = ''): string {
  return buildStatsApiUrl(getMetaEnv()?.VITE_COLYSEUS_URL, endpoint);
}

async function requestJson(
  url: string,
  init: RequestInit = {},
  timeoutMs = 4000
): Promise<{ ok: boolean; status: number; body: unknown }> {
  if (typeof fetch === 'undefined') return { ok: false, status: 0, body: null };
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeout = controller
    ? setTimeout(() => controller.abort(), timeoutMs)
    : null;
  try {
    const response = await fetch(url, {
      ...init,
      signal: controller?.signal,
    });
    let body: unknown = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }
    return { ok: response.ok, status: response.status, body };
  } catch {
    return { ok: false, status: 0, body: null };
  } finally {
    if (timeout !== null) clearTimeout(timeout);
  }
}

export async function ensurePlayerIdentity(
  loadout: PlayerLoadoutInput
): Promise<PersistentPlayerIdentity | null> {
  const stored = loadPlayerIdentity();
  if (stored) return stored;

  const result = await requestJson(resolveStatsApiBaseUrl('players'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      callsign: loadout.callsign,
      preferredCharacter: loadout.preferredCharacter,
      preferredTactical: loadout.preferredTactical,
    }),
  });
  if (!result.ok || !result.body || typeof result.body !== 'object') return null;
  const body = result.body as Record<string, unknown>;
  if (
    typeof body.playerId !== 'string' ||
    typeof body.token !== 'string' ||
    !/^[0-9a-f]{64}$/i.test(body.token)
  ) {
    return null;
  }
  return savePlayerIdentity({ playerId: body.playerId, token: body.token });
}

export async function fetchCareerProfile(token: string): Promise<CareerProfile | null> {
  if (!/^[0-9a-f]{64}$/i.test(token)) return null;
  const result = await requestJson(resolveStatsApiBaseUrl('me'), {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (result.status === 401) {
    clearPlayerIdentity();
    return null;
  }
  if (!result.ok || !result.body || typeof result.body !== 'object') return null;
  return result.body as CareerProfile;
}

export async function syncPlayerLoadout(
  token: string,
  loadout: PlayerLoadoutInput
): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/i.test(token)) return false;
  const result = await requestJson(resolveStatsApiBaseUrl('me/loadout'), {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(loadout),
  });
  if (result.status === 401) clearPlayerIdentity();
  return result.ok;
}

export async function fetchLeaderboard(limit = 25): Promise<LeaderboardEntry[] | null> {
  const boundedLimit = Math.max(1, Math.min(100, Math.floor(limit)));
  const result = await requestJson(
    `${resolveStatsApiBaseUrl('leaderboard')}?limit=${encodeURIComponent(String(boundedLimit))}`
  );
  if (!result.ok || !Array.isArray(result.body)) return null;
  return result.body as LeaderboardEntry[];
}
