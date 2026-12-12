export type CharacterId = 'assault' | 'vanguard' | 'breacher' | 'marksman';

export type GunId = 'shotgun' | 'ak47' | 'smg' | 'sniper' | 'pistol';
export type WeaponId = GunId | 'knife';

export interface CharacterRegistryEntry {
  id: CharacterId;
  callsign: string;
  classLabel: 'Brick' | 'Specter' | 'Razor' | 'Viper';
  role: string;
  signatureWeaponId: GunId;
  mobility: 'balanced' | 'high' | 'heavy' | 'recon';
  visualPreset: {
    silhouette: string;
    armor: string;
    accentHex: string;
  };
}

export const CHARACTER_IDS: readonly CharacterId[] = [
  'assault',
  'vanguard',
  'breacher',
  'marksman',
];

export const CHARACTER_REGISTRY: Record<CharacterId, CharacterRegistryEntry> = {
  assault: {
    id: 'assault',
    callsign: 'Kodiak',
    classLabel: 'Brick',
    role: 'Assault',
    signatureWeaponId: 'ak47',
    mobility: 'balanced',
    visualPreset: {
      silhouette: 'Male · Tactical Rifleman',
      armor: 'medium-rifleman-rig',
      accentHex: '#f59e0b',
    },
  },
  vanguard: {
    id: 'vanguard',
    callsign: 'Valkyrie',
    classLabel: 'Specter',
    role: 'Vanguard',
    signatureWeaponId: 'smg',
    mobility: 'high',
    visualPreset: {
      silhouette: 'Female · Agile Skirmisher',
      armor: 'light-agility-rig',
      accentHex: '#38bdf8',
    },
  },
  breacher: {
    id: 'breacher',
    callsign: 'Titan',
    classLabel: 'Razor',
    role: 'Breacher',
    signatureWeaponId: 'shotgun',
    mobility: 'heavy',
    visualPreset: {
      silhouette: 'Male · Heavy Enforcer',
      armor: 'heavy-ballistic-armor',
      accentHex: '#ef4444',
    },
  },
  marksman: {
    id: 'marksman',
    callsign: 'Spectre',
    classLabel: 'Viper',
    role: 'Recon',
    signatureWeaponId: 'sniper',
    mobility: 'recon',
    visualPreset: {
      silhouette: 'Recon · Hooded Sniper',
      armor: 'full-ghillie-suit',
      accentHex: '#10b981',
    },
  },
};

export interface WeaponFeelRegistryEntry {
  kickBack: number;
  kickRotX: number;
  kickYaw: number;
  kickRoll: number;
  fovKickRad: number;
  adsAttenuation: number;
  muzzleScale: number;
  tracerThickness: number;
  tracerDuration: number;
  casingKind: 'none' | 'brassRifle' | 'brassPistol' | 'brassHeavy' | 'shotgunHull';
  casingDelaySec: number;
  boltCyclePulseAtSec: number;
}

export interface WeaponRegistryEntry {
  id: WeaponId;
  slot: 1 | 2;
  name: string;
  shortName: string;
  aliases: readonly string[];
  category: string;
  fireMode: 'semi' | 'auto';
  rpm: number;
  minFireIntervalMs: number;
  damage: number;
  headshotMultiplier: number;
  magSize: number;
  reserveMax: number;
  reloadTimeMs: number;
  reloadSeconds: number;
  hipSpread: number;
  adsSpread: number;
  recoilPitch: number;
  recoilYaw: number;
  adsZoomRatio: number;
  scopeZoomSteps?: readonly (4 | 6 | 8)[];
  scopeZoomRatios?: Readonly<Record<4 | 6 | 8, number>>;
  range: number;
  pellets?: number;
  suppressed: boolean;
  isMelee?: boolean;
  moveSpeedMultiplier?: number;
  feel: WeaponFeelRegistryEntry;
}

const derivedFireInterval = (rpm: number): number => Math.round(60_000 / rpm);

export const GUN_IDS: readonly GunId[] = ['shotgun', 'ak47', 'smg', 'sniper', 'pistol'];
export const WEAPON_IDS: readonly WeaponId[] = [
  'shotgun',
  'ak47',
  'smg',
  'sniper',
  'pistol',
  'knife',
];

export const WEAPON_REGISTRY: Record<WeaponId, WeaponRegistryEntry> = {
  shotgun: {
    id: 'shotgun',
    slot: 1,
    name: 'M870 Combat Shotgun',
    shortName: 'Shotgun',
    aliases: ['shotgun', 'm870', 'pump shotgun'],
    category: 'Pump Shotgun',
    fireMode: 'semi',
    rpm: 78,
    minFireIntervalMs: derivedFireInterval(78),
    damage: 16,
    headshotMultiplier: 1.5,
    magSize: 8,
    reserveMax: 40,
    reloadTimeMs: 2000,
    reloadSeconds: 2.0,
    hipSpread: 0.056,
    adsSpread: 0.036,
    recoilPitch: 0.068,
    recoilYaw: 0.016,
    adsZoomRatio: 0.84,
    range: 45,
    pellets: 8,
    suppressed: false,
    moveSpeedMultiplier: 1.0,
    feel: {
      kickBack: 0.092,
      kickRotX: 0.138,
      kickYaw: 0.012,
      kickRoll: 0.052,
      fovKickRad: 0.022,
      adsAttenuation: 0.42,
      muzzleScale: 1.28,
      tracerThickness: 0.016,
      tracerDuration: 0.055,
      casingKind: 'shotgunHull',
      casingDelaySec: 0,
      boltCyclePulseAtSec: 0.24,
    },
  },
  ak47: {
    id: 'ak47',
    slot: 1,
    name: 'AK-47 Heavy Rifle',
    shortName: 'AK-47',
    aliases: ['ak47', 'ak-47', 'ak 47'],
    category: 'Assault Rifle',
    fireMode: 'auto',
    rpm: 600,
    minFireIntervalMs: derivedFireInterval(600),
    damage: 34,
    headshotMultiplier: 2.0,
    magSize: 30,
    reserveMax: 120,
    reloadTimeMs: 1850,
    reloadSeconds: 1.85,
    hipSpread: 0.024,
    adsSpread: 0.0024,
    recoilPitch: 0.032,
    recoilYaw: 0.013,
    adsZoomRatio: 0.74,
    range: 185,
    suppressed: false,
    moveSpeedMultiplier: 1.0,
    feel: {
      kickBack: 0.064,
      kickRotX: 0.104,
      kickYaw: 0.014,
      kickRoll: 0.026,
      fovKickRad: 0.011,
      adsAttenuation: 0.36,
      muzzleScale: 1.05,
      tracerThickness: 0.022,
      tracerDuration: 0.062,
      casingKind: 'brassRifle',
      casingDelaySec: 0,
      boltCyclePulseAtSec: 0,
    },
  },
  smg: {
    id: 'smg',
    slot: 1,
    name: 'Vector-9 SMG',
    shortName: 'SMG',
    aliases: ['smg', 'vector', 'vector-9', 'vector 9'],
    category: 'Submachine Gun',
    fireMode: 'auto',
    rpm: 960,
    minFireIntervalMs: derivedFireInterval(960),
    damage: 21,
    headshotMultiplier: 1.85,
    magSize: 36,
    reserveMax: 144,
    reloadTimeMs: 1350,
    reloadSeconds: 1.35,
    hipSpread: 0.013,
    adsSpread: 0.0032,
    recoilPitch: 0.013,
    recoilYaw: 0.006,
    adsZoomRatio: 0.82,
    range: 125,
    suppressed: false,
    moveSpeedMultiplier: 1.08,
    feel: {
      kickBack: 0.036,
      kickRotX: 0.048,
      kickYaw: 0.024,
      kickRoll: 0.034,
      fovKickRad: 0.0055,
      adsAttenuation: 0.44,
      muzzleScale: 0.78,
      tracerThickness: 0.016,
      tracerDuration: 0.052,
      casingKind: 'brassPistol',
      casingDelaySec: 0,
      boltCyclePulseAtSec: 0,
    },
  },
  sniper: {
    id: 'sniper',
    slot: 1,
    name: 'AWP-50 Sniper',
    shortName: 'Sniper',
    aliases: ['sniper', 'awp', 'awp-50', 'awp 50'],
    category: 'Precision Rifle',
    fireMode: 'semi',
    rpm: 60,
    minFireIntervalMs: derivedFireInterval(60),
    damage: 115,
    headshotMultiplier: 2.5,
    magSize: 6,
    reserveMax: 30,
    reloadTimeMs: 2400,
    reloadSeconds: 2.4,
    hipSpread: 0.058,
    adsSpread: 0.0001,
    recoilPitch: 0.088,
    recoilYaw: 0.015,
    adsZoomRatio: 0.25,
    scopeZoomSteps: [4, 6, 8],
    scopeZoomRatios: { 4: 0.25, 6: 0.165, 8: 0.125 },
    range: 300,
    suppressed: false,
    moveSpeedMultiplier: 0.96,
    feel: {
      kickBack: 0.105,
      kickRotX: 0.155,
      kickYaw: 0.01,
      kickRoll: 0.036,
      fovKickRad: 0.028,
      adsAttenuation: 0.25,
      muzzleScale: 1.38,
      tracerThickness: 0.028,
      tracerDuration: 0.095,
      casingKind: 'brassHeavy',
      casingDelaySec: 0.34,
      boltCyclePulseAtSec: 0.34,
    },
  },
  pistol: {
    id: 'pistol',
    slot: 1,
    name: 'USP-45 Tactical',
    shortName: 'Pistol',
    aliases: ['pistol', 'usp', 'usp-45', 'usp 45'],
    category: 'Sidearm',
    fireMode: 'semi',
    rpm: 360,
    minFireIntervalMs: derivedFireInterval(360),
    damage: 38,
    headshotMultiplier: 2.2,
    magSize: 12,
    reserveMax: 60,
    reloadTimeMs: 1150,
    reloadSeconds: 1.15,
    hipSpread: 0.014,
    adsSpread: 0.0015,
    recoilPitch: 0.028,
    recoilYaw: 0.006,
    adsZoomRatio: 0.86,
    range: 120,
    suppressed: false,
    moveSpeedMultiplier: 1.05,
    feel: {
      kickBack: 0.052,
      kickRotX: 0.088,
      kickYaw: 0.009,
      kickRoll: 0.02,
      fovKickRad: 0.0075,
      adsAttenuation: 0.4,
      muzzleScale: 0.74,
      tracerThickness: 0.015,
      tracerDuration: 0.054,
      casingKind: 'brassPistol',
      casingDelaySec: 0,
      boltCyclePulseAtSec: 0,
    },
  },
  knife: {
    id: 'knife',
    slot: 2,
    name: 'K-Bar Combat Knife',
    shortName: 'Knife',
    aliases: ['knife', 'k-bar', 'kbar', 'combat knife'],
    category: 'Tactical Melee',
    fireMode: 'semi',
    rpm: 140,
    minFireIntervalMs: derivedFireInterval(140),
    damage: 75,
    headshotMultiplier: 1.6,
    magSize: 0,
    reserveMax: 0,
    reloadTimeMs: 0,
    reloadSeconds: 0,
    hipSpread: 0.001,
    adsSpread: 0.001,
    recoilPitch: 0.01,
    recoilYaw: 0.005,
    adsZoomRatio: 0.94,
    range: 2.8,
    suppressed: true,
    isMelee: true,
    moveSpeedMultiplier: 1.12,
    feel: {
      kickBack: 0.02,
      kickRotX: 0.03,
      kickYaw: 0.01,
      kickRoll: 0.02,
      fovKickRad: 0.008,
      adsAttenuation: 1.0,
      muzzleScale: 0,
      tracerThickness: 0.01,
      tracerDuration: 0.05,
      casingKind: 'none',
      casingDelaySec: 0,
      boltCyclePulseAtSec: 0,
    },
  },
};

export function getCharacterForWeaponId(weaponId: WeaponId): CharacterId {
  for (const characterId of CHARACTER_IDS) {
    if (CHARACTER_REGISTRY[characterId].signatureWeaponId === weaponId) return characterId;
  }
  return 'assault';
}

export function resolveWeaponId(value: unknown): WeaponId | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  for (const weaponId of WEAPON_IDS) {
    const weapon = WEAPON_REGISTRY[weaponId];
    if (
      weapon.id === normalized ||
      weapon.name.toLowerCase() === normalized ||
      weapon.shortName.toLowerCase() === normalized ||
      weapon.aliases.some((alias) => alias.toLowerCase() === normalized)
    ) {
      return weaponId;
    }
  }
  return null;
}

export function getScopeZoomSteps(weaponId: WeaponId): readonly (4 | 6 | 8)[] {
  return WEAPON_REGISTRY[weaponId].scopeZoomSteps ?? [];
}
