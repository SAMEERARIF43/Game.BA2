export const PLAYER_IDENTITY_STORAGE_KEY = 'strike_force_neon_identity_v1';

export interface PersistentPlayerIdentity {
  playerId: string;
  token: string;
}

function getLocalStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadPlayerIdentity(): PersistentPlayerIdentity | null {
  const storage = getLocalStorage();
  if (!storage) return null;
  try {
    const raw = JSON.parse(storage.getItem(PLAYER_IDENTITY_STORAGE_KEY) ?? 'null') as unknown;
    if (!raw || typeof raw !== 'object') return null;
    const value = raw as Record<string, unknown>;
    if (
      typeof value.playerId !== 'string' ||
      typeof value.token !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(value.token)
    ) {
      return null;
    }
    return { playerId: value.playerId, token: value.token };
  } catch {
    return null;
  }
}

export function savePlayerIdentity(identity: PersistentPlayerIdentity): PersistentPlayerIdentity {
  const storage = getLocalStorage();
  if (storage) {
    try {
      storage.setItem(PLAYER_IDENTITY_STORAGE_KEY, JSON.stringify(identity));
    } catch {
      // Identity persistence is optional; guest play must remain available.
    }
  }
  return identity;
}

export function clearPlayerIdentity(): void {
  const storage = getLocalStorage();
  if (!storage) return;
  try {
    storage.removeItem(PLAYER_IDENTITY_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions in private browsing or SSR/test environments.
  }
}
