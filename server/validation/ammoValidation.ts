import { SERVER_WEAPONS } from '../mapSpawns.ts';
import type { AmmoUpdate } from '../../src/multiplayer/types.ts';
import { WEAPON_IDS, WEAPON_REGISTRY, type GunId } from '../../src/shared/loadoutRegistry.ts';

export interface PlayerValidationState {
  ammo: Record<string, number>;
  lastShotAt: Record<string, number>;
  lastMoveTime: number;
  lastX: number;
  lastY: number;
  lastZ: number;
  suspiciousCount: number;
}

const DEFAULT_MAG_SIZES: Record<string, number> = Object.fromEntries(
  WEAPON_IDS.map((weaponId) => [
    weaponId,
    WEAPON_REGISTRY[weaponId].magSize,
  ])
) as Record<string, number>;

export function getInitialMagSize(weaponId: string): number {
  return DEFAULT_MAG_SIZES[weaponId] ?? 30;
}

export function newMagazine(weaponId: GunId): AmmoUpdate {
  const gun = WEAPON_REGISTRY[weaponId];
  return {
    weaponId, ammoInMag: gun.magSize, reserveAmmo: gun.reserveMax,
    reloadRemainingMs: 0, sequence: 0,
  };
}

export function beginReload(state: AmmoUpdate): boolean {
  const gun = WEAPON_REGISTRY[state.weaponId];
  if (state.reloadRemainingMs > 0 || state.ammoInMag >= gun.magSize || state.reserveAmmo < 1) {
    return false;
  }
  state.reloadRemainingMs = gun.reloadTimeMs;
  return true;
}

// Only the simulation clock can complete a transfer. Returns true once per reload.
export function stepReload(state: AmmoUpdate, dt: number): boolean {
  if (!Number.isFinite(dt) || dt <= 0 || state.reloadRemainingMs <= 0) return false;
  state.reloadRemainingMs = Math.max(0, state.reloadRemainingMs - dt * 1000);
  if (state.reloadRemainingMs > 1e-6) return false;
  state.reloadRemainingMs = 0;
  const count = Math.min(WEAPON_REGISTRY[state.weaponId].magSize - state.ammoInMag, state.reserveAmmo);
  state.ammoInMag += count;
  state.reserveAmmo -= count;
  return true;
}

// Share the same cadence calculation between the standalone validator and the
// room. Charge early frames against the original deadline, never per interval.
export function validateRound(
  weaponId: string, ammo: number, previous: number | undefined, now: number
) {
  const weapon = SERVER_WEAPONS[weaponId];
  if (!Object.hasOwn(SERVER_WEAPONS, weaponId) || !Number.isFinite(now)) {
    return { valid: false, reason: 'Invalid shot' } as const;
  }
  const interval = 60_000 / weapon.rpm;
  const deadline = previous === undefined ? now : previous + interval;
  if (now < deadline - Math.min(50, interval * 0.8)) {
    return { valid: false, reason: `Fire rate exceeded for ${weaponId}` } as const;
  }
  if (ammo <= 0 && !weapon.isMelee) {
    return { valid: false, reason: `Empty magazine for ${weaponId}` } as const;
  }
  return {
    valid: true, shotAt: Math.max(now, deadline),
    currentAmmo: weapon.isMelee ? ammo : ammo - 1,
  } as const;
}

export function validatePlayerShot(
  state: PlayerValidationState,
  weaponId: string,
  now: number = Date.now()
): { valid: boolean; reason?: string; currentAmmo: number } {
  const ammo = state.ammo[weaponId] ?? getInitialMagSize(weaponId);
  const result = validateRound(weaponId, ammo, state.lastShotAt[weaponId], now);
  if (!result.valid) {
    state.suspiciousCount++;
    return { ...result, currentAmmo: ammo };
  }
  state.ammo[weaponId] = result.currentAmmo;
  state.lastShotAt[weaponId] = result.shotAt;
  return { valid: true, currentAmmo: result.currentAmmo };
}

export function reloadPlayerWeapon(state: PlayerValidationState, weaponId: string): number {
  const maxMag = getInitialMagSize(weaponId);
  state.ammo[weaponId] = maxMag;
  return maxMag;
}

export function validatePlayerMovement(
  state: PlayerValidationState,
  x: number,
  y: number,
  z: number,
  now: number = Date.now()
): { valid: boolean; reason?: string } {
  const dt = (now - state.lastMoveTime) / 1000;
  if (dt <= 0 || state.lastMoveTime === 0) {
    state.lastMoveTime = now;
    state.lastX = x;
    state.lastY = y;
    state.lastZ = z;
    return { valid: true };
  }

  const dx = x - state.lastX;
  const dy = y - state.lastY;
  const dz = z - state.lastZ;
  const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
  const maxSpeed = 18; // units per second (accounting for sprint / slide)
  const allowedDist = maxSpeed * dt + 5.0; // generous tolerance for lag / latency

  state.lastMoveTime = now;
  state.lastX = x;
  state.lastY = y;
  state.lastZ = z;

  if (dist > allowedDist && dt < 2.0) {
    state.suspiciousCount++;
    return {
      valid: false,
      reason: `Excessive movement delta (${dist.toFixed(1)}m in ${(dt * 1000).toFixed(0)}ms)`,
    };
  }

  return { valid: true };
}
