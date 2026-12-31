import type { HudState } from '../game/types';
import { BombStateSnapshot, CharacterId, GameMode, GunId, Stance, WeaponId } from '../game/types';
import { MapId, TeamId } from '../maps/types';
export type { ChatChannel, ChatMessage, ChatPayload } from './chat';

// Shared by the room and all online equipment selectors. Solo keeps its full loadout.
export const ONLINE_COMBAT = {
  equipment: ['smoke_grenade', 'frag_grenade'],
  killstreaks: false,
} as const;

export type CombatHud = HudState & { isMultiplayer?: boolean };
export type OnlineEquipment = typeof ONLINE_COMBAT.equipment[number];
export function isOnlineEquipment(value: unknown): value is OnlineEquipment {
  return ONLINE_COMBAT.equipment.some(id => id === value);
}

export function onlineEquipment(value: unknown): OnlineEquipment {
  return isOnlineEquipment(value) ? value : ONLINE_COMBAT.equipment[0];
}

export interface ReloadIntent {
  weaponId: GunId;
  sequence: number;
  action: 'player_reload' | 'cancel_reload';
}

export interface AmmoUpdate {
  weaponId: GunId;
  ammoInMag: number;
  reserveAmmo: number;
  reloadRemainingMs: number;
  sequence: number;
}

export interface SmokeSnapshot {
  id: string;
  x: number;
  y: number;
  z: number;
  radius: number;
  remainingSec: number;
}

export type ThrowIntent = { kind: OnlineEquipment; dx: number; dy: number; dz: number };
export type GrenadeEvent = {
  x: number; y: number; z: number;
} & (
  | ({ stage: 'throw'; owner: string; charges: number } & ThrowIntent)
  | { stage: 'blast' }
);

export interface CreatePrivateMatchOptions {
  playerName: string;
  playerToken?: string;
  roomName: string;
  mapId: MapId;
  mode?: GameMode;
  killLimit: number;
  timeLimit: number;
  respawnDelay: number;
  friendlyFire: boolean;
  botCount: number;
  password?: string;
  characterId?: CharacterId;
  weaponId?: GunId;
  tacticalId?: OnlineEquipment;
}

export interface RoomLookupSummary {
  roomCode: string;
  roomName: string;
  mapId: MapId;
  phase: string;
  playerCount: number;
  maxPlayers: number;
  hasPassword: boolean;
}

export interface LobbyPlayerInfo {
  id: string;
  name: string;
  team: TeamId;
  isBot: boolean;
  isHost: boolean;
  ready: boolean;
  isAlive: boolean;
  respawnTimer: number;
  x: number;
  y: number;
  z: number;
  rotY: number;
  pitch: number;
  characterId: CharacterId;
  weaponId: WeaponId;
  stance?: Stance;
  health: number;
  kills: number;
  deaths: number;
  tacticalId?: OnlineEquipment;
  tacticalCharges?: number;
}

export interface LobbyRoomSnapshot {
  roomCode: string;
  roomName: string;
  mapId: MapId;
  mode?: GameMode;
  phase: 'lobby' | 'playing' | 'ended';
  killLimit: number;
  timeLimit: number;
  timeRemaining: number;
  respawnDelay: number;
  friendlyFire: boolean;
  botCount: number;
  hasPassword: boolean;
  hostId: string;
  blueScore: number;
  redScore: number;
  roundNumber?: number;
  roundsToWin?: number;
  winner: TeamId | 'draw' | '';
  winnerId?: string;
  winnerName?: string;
  bombState?: BombStateSnapshot | null;
  smokeClouds?: SmokeSnapshot[];
  players: LobbyPlayerInfo[];
  localPlayerId: string;
  isLocalSolo?: boolean;
}

export interface RemoteFireEvent {
  shooterId: string;
  weaponId: WeaponId;
  muzzleX: number;
  muzzleY: number;
  muzzleZ: number;
  endX: number;
  endY: number;
  endZ: number;
}

export interface NetworkKillFeedEvent {
  id: number;
  killerName: string;
  killerTeam: TeamId;
  victimName: string;
  victimTeam: TeamId;
  weaponName: string;
  headshot: boolean;
  distanceMeters: number;
}

export interface NetworkDamagedEvent {
  damage: number;
  attackerName: string;
  weaponName: string;
  headshot: boolean;
  killed: boolean;
  attackerX?: number;
  attackerY?: number;
  attackerZ?: number;
}

export interface NetworkHitConfirmEvent {
  zone: 'head' | 'body';
  killed: boolean;
  damage: number;
}

export interface NetworkPingEvent {
  id: string;
  senderId: string;
  senderName: string;
  team: TeamId;
  kind: 'location' | 'enemy';
  x: number;
  y: number;
  z: number;
  targetId?: string;
  durationMs: number;
}
