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

export function resolveStatsApiBaseUrl(): string {
  const custom = getMetaEnv()?.VITE_COLYSEUS_URL?.trim();
  if (custom) {
    if (custom.startsWith('wss://')) {
      return `https://${custom.slice(6).replace(/\/+$/, '')}`;
    }
    if (custom.startsWith('ws://')) {
      return `http://${custom.slice(5).replace(/\/+$/, '')}`;
    }
    if (custom.startsWith('https://') || custom.startsWith('http://')) {
      return custom.replace(/\/+$/, '');
    }
  }
  if (typeof window === 'undefined') return '/api';
  return '/api';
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

  const baseUrl = resolveStatsApiBaseUrl();
  const result = await requestJson(`${baseUrl}/api/players`, {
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
  const baseUrl = resolveStatsApiBaseUrl();
  const result = await requestJson(`${baseUrl}/api/me`, {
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
  const baseUrl = resolveStatsApiBaseUrl();
  const result = await requestJson(`${baseUrl}/api/me/loadout`, {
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
  const baseUrl = resolveStatsApiBaseUrl();
  const result = await requestJson(
    `${baseUrl}/api/leaderboard?limit=${encodeURIComponent(String(boundedLimit))}`
  );
  if (!result.ok || !Array.isArray(result.body)) return null;
  return result.body as LeaderboardEntry[];
}
