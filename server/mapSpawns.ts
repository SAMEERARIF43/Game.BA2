import { WEAPON_IDS, WEAPON_REGISTRY, type WeaponId } from '../src/shared/loadoutRegistry';

export type ServerMapId = 'urban' | 'desert' | 'industrial' | 'forest';

export interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface ServerBombSite {
  id: 'A' | 'B';
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface ServerMapLayout {
  blueSpawns: Vec3Tuple[];
  redSpawns: Vec3Tuple[];
  waypoints: Vec3Tuple[];
  bombSites: ServerBombSite[];
}

export const SERVER_MAP_LAYOUTS: Record<ServerMapId, ServerMapLayout> = {
  urban: {
    blueSpawns: [
      { x: -22, y: 0, z: -20 },
      { x: -14, y: 0, z: -23 },
      { x: 0, y: 0, z: -23 },
      { x: 14, y: 0, z: -22 },
      { x: 22, y: 0, z: -19 },
    ],
    redSpawns: [
      { x: -22, y: 0, z: 20 },
      { x: -14, y: 0, z: 23 },
      { x: 0, y: 0, z: 23 },
      { x: 14, y: 0, z: 22 },
      { x: 22, y: 0, z: 19 },
    ],
    waypoints: [
      { x: -18, y: 0, z: -16 },
      { x: 0, y: 0, z: -17 },
      { x: 18, y: 0, z: -16 },
      { x: -21, y: 0, z: -6 },
      { x: -8, y: 0, z: -8 },
      { x: 7, y: 0, z: -8 },
      { x: 21, y: 0, z: -6 },
      { x: -15, y: 0, z: 0 },
      { x: 0, y: 0, z: -2 },
      { x: 15, y: 0, z: 0 },
      { x: -21, y: 0, z: 6 },
      { x: -8, y: 0, z: 8 },
      { x: 7, y: 0, z: 8 },
      { x: 21, y: 0, z: 6 },
      { x: -18, y: 0, z: 16 },
      { x: 0, y: 0, z: 17 },
      { x: 18, y: 0, z: 16 },
    ],
    bombSites: [
      { id: 'A', x: -8, y: 0, z: 8, radius: 4.5 },
      { id: 'B', x: 20.5, y: 0, z: 6, radius: 4.5 },
    ],
  },
  desert: {
    blueSpawns: [
      { x: -22, y: 0, z: -21 },
      { x: -12, y: 0, z: -23 },
      { x: 0, y: 0, z: -23 },
      { x: 12, y: 0, z: -23 },
      { x: 22, y: 0, z: -20 },
    ],
    redSpawns: [
      { x: -22, y: 0, z: 21 },
      { x: -12, y: 0, z: 23 },
      { x: 0, y: 0, z: 23 },
      { x: 12, y: 0, z: 23 },
      { x: 22, y: 0, z: 20 },
    ],
    waypoints: [
      { x: -18, y: 0, z: -16 },
      { x: 0, y: 0, z: -17 },
      { x: 18, y: 0, z: -16 },
      { x: -20, y: 0, z: -4 },
      { x: -8, y: 0, z: -7 },
      { x: 8, y: 0, z: -7 },
      { x: 20, y: 0, z: -4 },
      { x: -11, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 11, y: 0, z: 0 },
      { x: -20, y: 0, z: 5 },
      { x: -8, y: 0, z: 7 },
      { x: 8, y: 0, z: 7 },
      { x: 20, y: 0, z: 5 },
      { x: -18, y: 0, z: 16 },
      { x: 0, y: 0, z: 17 },
      { x: 18, y: 0, z: 16 },
    ],
    bombSites: [
      { id: 'A', x: -8, y: 0, z: 7, radius: 4.5 },
      { id: 'B', x: 8, y: 0, z: 7, radius: 4.5 },
    ],
  },
  industrial: {
    blueSpawns: [
      { x: -21, y: 0, z: -21 },
      { x: -11, y: 0, z: -23 },
      { x: 0, y: 0, z: -23 },
      { x: 11, y: 0, z: -23 },
      { x: 21, y: 0, z: -21 },
    ],
    redSpawns: [
      { x: -21, y: 0, z: 21 },
      { x: -11, y: 0, z: 23 },
      { x: 0, y: 0, z: 23 },
      { x: 11, y: 0, z: 23 },
      { x: 21, y: 0, z: 21 },
    ],
    waypoints: [
      { x: -18, y: 0, z: -16 },
      { x: 0, y: 0, z: -16 },
      { x: 18, y: 0, z: -16 },
      { x: -19, y: 0, z: -6 },
      { x: -7, y: 0, z: -7 },
      { x: 7, y: 0, z: -7 },
      { x: 19, y: 0, z: -6 },
      { x: -12, y: 0, z: 0 },
      { x: 0, y: 0, z: 0 },
      { x: 12, y: 0, z: 0 },
      { x: -19, y: 0, z: 6 },
      { x: -7, y: 0, z: 7 },
      { x: 7, y: 0, z: 7 },
      { x: 19, y: 0, z: 6 },
      { x: -18, y: 0, z: 16 },
      { x: 0, y: 0, z: 16 },
      { x: 18, y: 0, z: 16 },
    ],
    bombSites: [
      { id: 'A', x: -7, y: 0, z: 7, radius: 4.5 },
      { id: 'B', x: 19, y: 0, z: 6, radius: 4.5 },
    ],
  },
  forest: {
    blueSpawns: [
      { x: -21, y: 0, z: -21 },
      { x: -11, y: 0, z: -23 },
      { x: 0, y: 0, z: -23 },
      { x: 11, y: 0, z: -23 },
      { x: 21, y: 0, z: -21 },
    ],
    redSpawns: [
      { x: -21, y: 0, z: 21 },
      { x: -11, y: 0, z: 23 },
      { x: 0, y: 0, z: 23 },
      { x: 11, y: 0, z: 23 },
      { x: 21, y: 0, z: 21 },
    ],
    waypoints: [
      { x: -18, y: 0, z: -16 },
      { x: 0, y: 0, z: -17 },
      { x: 18, y: 0, z: -16 },
      { x: -21, y: 0, z: -5 },
      { x: -8, y: 0, z: -8 },
      { x: 8, y: 0, z: -8 },
      { x: 21, y: 0, z: -5 },
      { x: -13, y: 0, z: 0 },
      { x: 0, y: 0, z: -4 },
      { x: 13, y: 0, z: 0 },
      { x: -21, y: 0, z: 5 },
      { x: -8, y: 0, z: 8 },
      { x: 8, y: 0, z: 8 },
      { x: 21, y: 0, z: 5 },
      { x: -18, y: 0, z: 16 },
      { x: 0, y: 0, z: 17 },
      { x: 18, y: 0, z: 16 },
    ],
    bombSites: [
      { id: 'A', x: -15, y: 0, z: 7.5, radius: 4.5 },
      { id: 'B', x: 8, y: 0, z: 8, radius: 4.5 },
    ],
  },
};

export interface ServerWeaponSpec {
  id: WeaponId;
  name: string;
  damage: number;
  headshotMultiplier: number;
  minFireIntervalMs: number;
  range: number;
  magSize: number;
  rpm: number;
  pellets?: number;
  isMelee?: boolean;
}

export const SERVER_WEAPONS: Record<string, ServerWeaponSpec> = Object.fromEntries(
  WEAPON_IDS.map((id) => {
    const entry = WEAPON_REGISTRY[id];
    return [id, {
      id,
      name: entry.name,
      damage: entry.damage,
      headshotMultiplier: entry.headshotMultiplier,
      minFireIntervalMs: entry.minFireIntervalMs,
      range: entry.range,
      magSize: entry.magSize,
      rpm: entry.rpm,
      pellets: entry.pellets,
      isMelee: entry.isMelee,
    }];
  })
) as Record<string, ServerWeaponSpec>;

export function isValidMapId(value: string): value is ServerMapId {
  return value === 'urban' || value === 'desert' || value === 'industrial' || value === 'forest';
}
