import { beginReload, newMagazine, stepReload, validateRound } from '../validation/ammoValidation.ts';
import { TACTICAL_EQUIPMENT, type GunId } from '../../src/game/types.ts';
import { FRAG_GRENADE_DAMAGE } from '../../src/shared/gameplayConstants.ts';
import {
  ONLINE_COMBAT, isOnlineEquipment, onlineEquipment,
  type AmmoUpdate, type OnlineEquipment, type ThrowIntent,
} from '../../src/multiplayer/types.ts';
import { getMapCollisionBoxes, hasLineOfSight, rayIntersectsAABB } from '../mapCollision.ts';
import { chooseSpawn, navigate, strafe, type Route } from '../navigation.ts';
import { TacticalPlanner, smokeBetween, smokeSafe, type Point } from '../../src/bots/tacticalPlanner.ts';
import { randomUUID } from 'node:crypto';
import { type Client, Room, ServerError } from '@colyseus/core';
import {
  isValidMapId,
  SERVER_MAP_LAYOUTS,
  SERVER_WEAPONS,
  type ServerMapId,
  type Vec3Tuple,
} from '../mapSpawns.ts';
import {
  MatchState,
  SmokeSchema,
  type MatchStateType,
  PlayerSchema,
  type PlayerSchemaType,
} from '../schema/MatchState.ts';
import { validateAuthoritativeHit } from '../hitValidation.ts';
import {
  CHAT_RATE_LIMIT_MS,
  type ChatMessage,
  validateChatPayload,
} from '../../src/multiplayer/chat.ts';
import {
  BOMB_DEFUSE_DURATION_SEC,
  advanceBombProgress,
  BOMB_DETONATE_DURATION_SEC,
  BOMB_PLANT_DURATION_SEC,
  BOMB_ROUND_DURATION_SEC,
  BOMB_ROUND_END_DELAY_SEC,
  BOMB_ROUNDS_TO_WIN,
  BOMB_SITE_RADIUS,
  type GameMode,
  isHostile,
  normalizeGameMode,
  sortFfaParticipants,
} from '../../src/game/gameModeRules.ts';
import type { CharacterId } from '../../src/game/types.ts';
import {
  getConfiguredPlayerRepository,
  type CompletedMatchPlayer,
  type CompletedMatchSnapshot,
  type PlayerProfile,
  type PlayerRepository,
} from '../db/repository.ts';

export interface CreateRoomOptions {
  playerName?: string;
  roomName?: string;
  mapId?: string;
  mode?: GameMode;
  killLimit?: number;
  timeLimit?: number;
  respawnDelay?: number;
  friendlyFire?: boolean;
  botCount?: number;
  password?: string;
  characterId?: string;
  weaponId?: string;
  tacticalId?: string;
}

export interface JoinRoomOptions {
  playerName?: string;
  playerToken?: string;
  password?: string;
  characterId?: string;
  weaponId?: string;
  tacticalId?: string;
}

export interface PublicRoomSummary {
  roomCode: string;
  roomName: string;
  mapId: string;
  phase: string;
  playerCount: number;
  maxPlayers: number;
  hasPassword: boolean;
}

interface BotBrain {
  route?: Route;
  tactics?: TacticalPlanner;
  objective?: string;
  waypointIndex: number;
  fireCooldownMs: number;
  yaw: number;
}

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ACTIVE_ROOMS = new Map<string, MatchRoom>();

export function getPublicRoomSummary(code: string): PublicRoomSummary | null {
  const normalized = code.trim().toUpperCase();
  const room = ACTIVE_ROOMS.get(normalized);
  if (!room) return null;
  return room.getPublicSummary();
}

export function getAllPublicRooms(): PublicRoomSummary[] {
  const rooms: PublicRoomSummary[] = [];
  for (const room of ACTIVE_ROOMS.values()) {
    const summary = room.getPublicSummary();
    if (!summary.hasPassword) {
      rooms.push(summary);
    }
  }
  return rooms;
}

function generateUniqueRoomCode(): string {
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
    }
    if (!ACTIVE_ROOMS.has(code)) {
      return code;
    }
  }
  return `SF${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

const VALID_CHARACTER_IDS = new Set<CharacterId>(['assault', 'vanguard', 'breacher', 'marksman']);
const VALID_GUN_IDS = new Set(['shotgun', 'ak47', 'smg', 'sniper', 'pistol']);
const VALID_STANCES = new Set(['stand', 'crouch', 'sprint', 'slide']);

function isValidCharacterId(raw: unknown): raw is CharacterId {
  return typeof raw === 'string' && VALID_CHARACTER_IDS.has(raw as CharacterId);
}

function normalizeCharacterId(raw: unknown): CharacterId {
  return isValidCharacterId(raw) ? raw : 'assault';
}

function getBotCharacterForWeapon(weaponId: string): string {
  switch (weaponId) {
    case 'smg':
      return 'vanguard';
    case 'shotgun':
      return 'breacher';
    case 'sniper':
      return 'marksman';
    default:
      return 'assault';
  }
}

function sanitizeName(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim().slice(0, 20);
  return trimmed.length > 0 ? trimmed : fallback;
}

interface MatchPlayerCapture {
  sessionId: string;
  callsign: string;
  team: string;
  characterId: string;
  kills: number;
  deaths: number;
  bombPlants: number;
  bombDefuses: number;
}

export interface MatchRoomDependencies {
  matchResultSink?: (snapshot: CompletedMatchSnapshot) => void | Promise<void>;
  repositoryProvider?: () => PlayerRepository | null;
}

interface ThrownGrenade {
  owner: PlayerSchemaType;
  kind: OnlineEquipment;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  remaining: number;
}

export class MatchRoom extends Room<{ state: MatchStateType }> {
  public maxClients = 12;

  private readonly repositoryProvider: () => PlayerRepository | null;
  private readonly matchResultSink: (snapshot: CompletedMatchSnapshot) => void | Promise<void>;
  private roomPassword = '';
  private spawnProtectionUntil = new Map<string, number>();
  private magazines = new Map<string, AmmoUpdate>();
  private nextEquipment = new Map<string, OnlineEquipment>();
  private throwCooldown = new Map<string, number>();
  private grenades: ThrownGrenade[] = [];
  private cloudId = 0;
  private lastShotAt = new Map<string, number>();
  private lastPingAt = new Map<string, number>();
  private lastChatAt = new Map<string, number>();
  private equippedGunByPlayer = new Map<string, string>();
  private queuedGunByPlayer = new Map<string, string>();
  private bombHoldingByPlayer = new Map<string, boolean>();
  private botBrains = new Map<string, BotBrain>();
  private killFeedSeq = 0;
  private pingSeq = 0;
  private chatSeq = 0;
  private currentMatchId = randomUUID();
  private matchResultQueued = false;
  private persistentPlayerIds = new Map<string, string>();
  private preferredTacticalBySession = new Map<string, PlayerProfile['preferredTactical']>();
  private pendingIdentityBySession = new Map<string, Promise<void>>();
  private bombPlantsBySession = new Map<string, number>();
  private bombDefusesBySession = new Map<string, number>();
  private departedMatchPlayers = new Map<string, MatchPlayerCapture>();

  public constructor(dependencies: MatchRoomDependencies = {}) {
    super();
    this.repositoryProvider = dependencies.repositoryProvider ?? getConfiguredPlayerRepository;
    this.matchResultSink =
      dependencies.matchResultSink ??
      (async (snapshot) => {
        const repository = this.repositoryProvider();
        if (repository) {
          await repository.recordCompletedMatch(snapshot);
        }
      });
  }

  public onCreate(options: CreateRoomOptions = {}): void {
    const code = generateUniqueRoomCode();
    this.roomId = code;
    ACTIVE_ROOMS.set(code, this);

    const mode = normalizeGameMode(options.mode, 'tdm');
    const state = new MatchState();
    state.roomCode = code;
    state.roomName = sanitizeName(options.roomName, `${code} Tactical Room`);
    state.mapId = isValidMapId(String(options.mapId)) ? String(options.mapId) : 'urban';
    state.mode = mode;
    state.phase = 'lobby';
    if (mode === 'bomb') {
      const rounds = clamp(Number(options.killLimit) || BOMB_ROUNDS_TO_WIN, 1, 13);
      state.roundsToWin = rounds;
      state.killLimit = rounds;
      state.timeLimit = clamp(Number(options.timeLimit) || BOMB_ROUND_DURATION_SEC, 30, 300);
      state.respawnDelay = 0;
    } else if (mode === 'ffa') {
      state.roundsToWin = 1;
      state.killLimit = clamp(Number(options.killLimit) || 20, 5, 100);
      state.timeLimit = clamp(Number(options.timeLimit) || 300, 60, 1200);
      state.respawnDelay = clamp(Number(options.respawnDelay) || 2.5, 1, 10);
    } else {
      state.roundsToWin = 1;
      state.killLimit = clamp(Number(options.killLimit) || 30, 5, 100);
      state.timeLimit = clamp(Number(options.timeLimit) || 300, 60, 1200);
      state.respawnDelay = clamp(Number(options.respawnDelay) || 3, 1, 10);
    }
    state.timeRemaining = state.timeLimit;
    state.friendlyFire = Boolean(options.friendlyFire);
    state.botCount = clamp(Number(options.botCount ?? 4), 0, 10);

    const pwd = typeof options.password === 'string' ? options.password.trim() : '';
    this.roomPassword = pwd;
    state.hasPassword = pwd.length > 0;
    state.hostId = '';
    state.blueScore = 0;
    state.redScore = 0;
    state.roundNumber = 1;
    state.winner = '';
    state.winnerId = '';
    state.winnerName = '';
    this.resetServerBombStateFields(state, '');

    this.setState(state);
    this.syncBotSlots();
    this.registerMessageHandlers();

    // 20Hz authoritative simulation loop
    this.setSimulationInterval((deltaMs) => {
      this.simulateTick(deltaMs / 1000);
    }, 50);
  }

  private resetServerBombStateFields(state: MatchStateType, carrierId: string): void {
    state.bombPhase = 'unplanted';
    state.bombSite = '';
    state.bombCarrierId = carrierId;
    state.bombX = 0;
    state.bombY = 0;
    state.bombZ = 0;
    state.bombDetonateTimer = BOMB_DETONATE_DURATION_SEC;
    state.bombActionPlayerId = '';
    state.bombActionType = '';
    state.bombActionProgress = 0;
    state.roundWinner = '';
    state.roundEndReason = '';
    state.roundTransitionTimer = 0;
  }

  public getPublicSummary(): PublicRoomSummary {
    return {
      roomCode: this.state.roomCode,
      roomName: this.state.roomName,
      mapId: this.state.mapId,
      phase: this.state.phase,
      playerCount: this.clients.length,
      maxPlayers: this.maxClients,
      hasPassword: this.state.hasPassword,
    };
  }

  public onAuth(_client: Client, options: JoinRoomOptions = {}): boolean {
    if (this.clients.length >= this.maxClients) {
      throw new ServerError(403, 'Room is full');
    }
    if (this.roomPassword.length > 0) {
      const provided = typeof options.password === 'string' ? options.password.trim() : '';
      if (provided !== this.roomPassword) {
        throw new ServerError(401, 'Invalid room password');
      }
    }
    return true;
  }

  public onJoin(client: Client, options: JoinRoomOptions = {}): void {
    const isFirstHuman = this.state.hostId === '' || !this.state.players.has(this.state.hostId);

    const player = new PlayerSchema();
    player.id = client.sessionId;
    player.name = sanitizeName(options.playerName, `Operator-${client.sessionId.slice(0, 4)}`);
    player.team = this.pickBalancedTeam();
    player.isBot = false;
    player.isHost = isFirstHuman;
    player.ready = isFirstHuman;
    player.isAlive = true;
    player.respawnTimer = 0;
    player.characterId = normalizeCharacterId(options.characterId);
    const hasExplicitGun = typeof options.weaponId === 'string' && VALID_GUN_IDS.has(options.weaponId);
    const initialGun = hasExplicitGun ? String(options.weaponId) : 'ak47';
    player.weaponId = initialGun;
    this.nextEquipment.set(player.id, onlineEquipment(options.tacticalId));
    this.resetArsenal(player);
    if (hasExplicitGun) {
      this.equippedGunByPlayer.set(client.sessionId, initialGun);
    } else {
      this.equippedGunByPlayer.delete(client.sessionId);
    }
    this.queuedGunByPlayer.delete(client.sessionId);
    player.stance = 'stand';
    player.health = 100;
    player.kills = 0;
    player.deaths = 0;

    if (isFirstHuman) {
      this.state.hostId = client.sessionId;
    }

    const spawn = this.pickTeamSpawn(player.team as 'blue' | 'red');
    player.x = spawn.x;
    player.y = spawn.y;
    player.z = spawn.z;
    player.rotY = player.team === 'blue' ? 0 : Math.PI;
    player.pitch = 0;

    if (this.state.phase === 'playing') {
      this.spawnProtectionUntil.set(player.id, Date.now() + 1500);
    }

    this.state.players.set(client.sessionId, player);
    this.bombPlantsBySession.set(client.sessionId, 0);
    this.bombDefusesBySession.set(client.sessionId, 0);
    if (typeof options.playerToken === 'string' && /^[0-9a-f]{64}$/i.test(options.playerToken)) {
      this.resolvePlayerIdentity(client.sessionId, options.playerToken);
    }
    this.emitSystemChat(`${player.name} joined the room (${player.team.toUpperCase()}).`);
  }

  public onLeave(client: Client): void {
    const leaving = this.state.players.get(client.sessionId);
    if (leaving) {
      if (!leaving.isBot) {
        this.departedMatchPlayers.set(client.sessionId, this.captureMatchPlayer(leaving));
      }
      this.state.players.delete(client.sessionId);
      this.emitSystemChat(`${leaving.name} left the room.`);
    }
    this.spawnProtectionUntil.delete(client.sessionId);
    this.lastShotAt.delete(client.sessionId);
    this.magazines.delete(client.sessionId);
    this.throwCooldown.delete(client.sessionId);
    this.nextEquipment.delete(client.sessionId);
    this.lastPingAt.delete(client.sessionId);
    this.lastChatAt.delete(client.sessionId);
    this.equippedGunByPlayer.delete(client.sessionId);
    this.queuedGunByPlayer.delete(client.sessionId);
    this.bombHoldingByPlayer.delete(client.sessionId);
    if (this.state.bombCarrierId === client.sessionId && this.state.bombPhase === 'unplanted') {
      this.reassignBombCarrier();
    }

    // Host migration if host disconnected
    if (this.state.hostId === client.sessionId) {
      let nextHost: PlayerSchemaType | null = null;
      this.state.players.forEach((p) => {
        if (!nextHost && !p.isBot) {
          nextHost = p;
        }
      });

      if (nextHost) {
        const promoted = nextHost as PlayerSchemaType;
        promoted.isHost = true;
        promoted.ready = true;
        this.state.hostId = promoted.id;
        this.broadcast('system_notice', {
          message: `${promoted.name} is now the room host.`,
        });
        this.emitSystemChat(`${promoted.name} is now the room host.`);
      } else {
        this.state.hostId = '';
      }
    }
  }

  public onDispose(): void {
    ACTIVE_ROOMS.delete(this.state?.roomCode || this.roomId);
    this.clearOrdnance();
    this.nextEquipment.clear();
    this.botBrains.clear();
    this.spawnProtectionUntil.clear();
    this.lastPingAt.clear();
    this.lastChatAt.clear();
    this.equippedGunByPlayer.clear();
    this.queuedGunByPlayer.clear();
    this.bombHoldingByPlayer.clear();
  }

  private emitSystemChat(text: string): void {
    const clean = text.trim();
    if (!clean) return;
    const msg: ChatMessage = {
      id: `sys_${++this.chatSeq}`,
      senderId: 'system',
      senderName: 'SYSTEM',
      senderTeam: 'system',
      channel: 'all',
      text: clean,
      timestamp: Date.now(),
      isSystem: true,
    };
    for (const c of this.clients) {
      c.send('chat', msg);
    }
  }

  private resolvePlayerEquippedGun(p: PlayerSchemaType): string {
    const tracked = this.equippedGunByPlayer.get(p.id);
    if (tracked && VALID_GUN_IDS.has(tracked)) {
      return tracked;
    }
    const inferred = VALID_GUN_IDS.has(p.weaponId) ? p.weaponId : 'ak47';
    this.equippedGunByPlayer.set(p.id, inferred);
    return inferred;
  }

  private activeHuman(client: Client): PlayerSchemaType | undefined {
    if (this.state.phase !== 'playing' || this.state.bombPhase === 'round_end') return;
    const player = this.state.players.get(client.sessionId);
    if (player?.isAlive && !player.isBot) return player;
  }

  private magazine(p: PlayerSchemaType): AmmoUpdate {
    let mag = this.magazines.get(p.id);
    if (!mag) {
      mag = newMagazine(this.resolvePlayerEquippedGun(p) as GunId);
      this.magazines.set(p.id, mag);
    }
    return mag;
  }

  private resetArsenal(p: PlayerSchemaType): void {
    this.magazines.delete(p.id);
    this.lastShotAt.delete(p.id);
    this.throwCooldown.delete(p.id);
    const kind = onlineEquipment(this.nextEquipment.get(p.id));
    p.tacticalId = kind;
    p.tacticalCharges = p.isBot ? 0 : TACTICAL_EQUIPMENT[kind].chargesPerSpawn;
  }

  private sendAmmo(p: PlayerSchemaType, mag: AmmoUpdate, sequence?: number): void {
    if (typeof sequence === 'number' && Number.isSafeInteger(sequence) && sequence >= 0) mag.sequence = sequence;
    this.clients.find(c => c.sessionId === p.id)?.send('ammo_state', { ...mag });
  }

  private cancelReload(p: PlayerSchemaType): void {
    const mag = this.magazines.get(p.id);
    if (!mag?.reloadRemainingMs) return;
    mag.reloadRemainingMs = 0;
    this.sendAmmo(p, mag);
  }

  private clearOrdnance(): void {
    this.magazines.clear();
    this.lastShotAt.clear();
    this.throwCooldown.clear();
    this.grenades.length = 0;
    this.state.smokeClouds.clear();
  }

  private throwGrenade(p: PlayerSchemaType, data: ThrowIntent): void {
    if (!isOnlineEquipment(data?.kind) || data.kind !== p.tacticalId ||
        !(p.tacticalCharges > 0) || this.throwCooldown.has(p.id)) return;
    const { kind, dx, dy, dz } = data;
    if (![dx, dy, dz, p.x, p.y, p.z].every(Number.isFinite) ||
        Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz)) > 1 ||
        Math.abs(Math.hypot(dx, dy, dz) - 1) > 0.001) return;
    const x = p.x, y = p.y + 1.4, z = p.z;
    const walls = getMapCollisionBoxes(this.state.mapId);
    if (!walls || Math.abs(x) > 29.5 || Math.abs(z) > 29.5 || y < 0.25 || y > 22 ||
        walls.some(b => x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY &&
          z >= b.minZ && z <= b.maxZ)) return;
    const cfg = TACTICAL_EQUIPMENT[kind];
    p.tacticalCharges--;
    this.throwCooldown.set(p.id, cfg.cooldownSec);
    this.grenades.push({
      owner: p, kind, x, y, z, vx: dx * 18.5, vy: dy * 18.5 + 4.2, vz: dz * 18.5,
      remaining: cfg.fuseSec,
    });
    this.broadcast('grenade_fx', {
      stage: 'throw', kind, owner: p.id, charges: p.tacticalCharges, x, y, z, dx, dy, dz,
    });
  }

  private advanceGrenade(g: ThrownGrenade, dt: number): void {
    const walls = getMapCollisionBoxes(this.state.mapId);
    if (!walls) return;
    // Sweep the entire segment, including the first few centimetres at release.
    // A solid stops forward travel. Gravity and floor bounces continue.
    g.vy -= 20 * dt;
    const speed = Math.hypot(g.vx, g.vy, g.vz);
    if (!speed) return;
    const dx = g.vx / speed, dy = g.vy / speed, dz = g.vz / speed;
    let travel = speed * dt;
    for (const box of walls) {
      const hit = rayIntersectsAABB(g.x, g.y, g.z, dx, dy, dz, travel + 0.08, box);
      if (hit.hit) travel = Math.min(travel, Math.max(0, hit.t - 0.05));
    }
    g.x = clamp(g.x + dx * travel, -29.5, 29.5);
    g.y = clamp(g.y + dy * travel, 0.25, 24);
    g.z = clamp(g.z + dz * travel, -29.5, 29.5);
    if (travel < speed * dt) g.vx = g.vy = g.vz = 0;
    if (g.y <= 0.25 && g.vy < 0) {
      g.vy *= -0.42;
      g.vx *= 0.72;
      g.vz *= 0.72;
    }
  }

  private detonate(g: ThrownGrenade): void {
    const { x, y, z, kind, owner } = g;
    const cfg = TACTICAL_EQUIPMENT[kind];
    if (kind === 'smoke_grenade') {
      const cloud = Object.assign(new SmokeSchema(), {
        x, y, z, radius: cfg.radiusMeters, remainingSec: cfg.durationSec,
      });
      this.state.smokeClouds.set(String(++this.cloudId), cloud);
      return;
    }
    this.broadcast('grenade_fx', { stage: 'blast', x, y, z });
    const now = Date.now();
    const mode = normalizeGameMode(this.state.mode, 'tdm');
    for (const target of this.state.players.values()) {
      if (this.state.phase !== 'playing' || this.state.bombPhase === 'round_end') break;
      if (!target.isAlive || (this.spawnProtectionUntil.get(target.id) ?? 0) > now) continue;
      if (target !== owner && !isHostile(mode, owner, target, this.state.friendlyFire)) continue;
      const distance = Math.hypot(target.x - x, target.y + 0.9 - y, target.z - z);
      if (distance > cfg.radiusMeters ||
          !hasLineOfSight(x, y, z, target.x, target.y + 0.9, target.z, this.state.mapId)) continue;
      const damage = Math.round(FRAG_GRENADE_DAMAGE * (1 - 0.65 * distance / cfg.radiusMeters));
      this.applyDamage(owner, target, damage, cfg.name, 'body', false);
    }
  }

  private stepOrdnance(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    for (const [id, mag] of this.magazines) {
      const p = this.state.players.get(id);
      if (p?.isAlive && stepReload(mag, dt) && !p.isBot) this.sendAmmo(p, mag);
    }
    for (const [id, seconds] of this.throwCooldown) {
      if (seconds <= dt + 1e-8) this.throwCooldown.delete(id);
      else this.throwCooldown.set(id, seconds - dt);
    }
    for (const [id, cloud] of this.state.smokeClouds) {
      if (cloud.remainingSec <= dt + 1e-8) this.state.smokeClouds.delete(id);
      else cloud.remainingSec -= dt;
    }
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const grenade = this.grenades[i];
      for (let left = Math.min(dt, grenade.remaining); left > 1e-8; left -= 0.05) {
        this.advanceGrenade(grenade, Math.min(left, 0.05));
      }
      grenade.remaining -= dt;
      if (grenade.remaining > 1e-8) continue;
      this.grenades.splice(i, 1);
      this.detonate(grenade);
      if (this.grenades.length === 0) break; // A lethal blast may finish the round.
    }
  }

  private smokeBlocks(from: PlayerSchemaType, to: PlayerSchemaType, height = 1.25): boolean {
    return this.state.smokeClouds.size > 0 && smokeBetween(this.state.smokeClouds, 2.3,
      from.x, from.y + 1.35, from.z, to.x, to.y + height, to.z);
  }

  private registerMessageHandlers(): void {
    this.onMessage('switch_team', (client) => {
      if (this.state.phase !== 'lobby') return;
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      p.team = p.team === 'blue' ? 'red' : 'blue';
      if (!p.isHost) {
        p.ready = false;
      }
      this.emitSystemChat(`${p.name} switched to ${p.team.toUpperCase()} team.`);
    });

    this.onMessage('toggle_ready', (client) => {
      if (this.state.phase !== 'lobby') return;
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      p.ready = !p.ready;
    });

    this.onMessage('update_config', (client, payload: Partial<CreateRoomOptions>) => {
      if (client.sessionId !== this.state.hostId) return;
      if (this.state.phase !== 'lobby') return;

      if (payload.roomName !== undefined) {
        this.state.roomName = sanitizeName(payload.roomName, this.state.roomName);
      }
      if (payload.mapId && isValidMapId(payload.mapId)) {
        this.state.mapId = payload.mapId;
      }
      if (payload.mode !== undefined) {
        const nextMode = normalizeGameMode(payload.mode, normalizeGameMode(this.state.mode, 'tdm'));
        if (nextMode !== this.state.mode) {
          this.state.mode = nextMode;
          if (nextMode === 'bomb') {
            this.state.roundsToWin = BOMB_ROUNDS_TO_WIN;
            this.state.killLimit = BOMB_ROUNDS_TO_WIN;
            this.state.timeLimit = BOMB_ROUND_DURATION_SEC;
            this.state.timeRemaining = BOMB_ROUND_DURATION_SEC;
            this.state.respawnDelay = 0;
          } else if (nextMode === 'ffa') {
            this.state.roundsToWin = 1;
            this.state.killLimit = 20;
            this.state.timeLimit = 300;
            this.state.timeRemaining = 300;
            this.state.respawnDelay = 2.5;
          } else {
            this.state.roundsToWin = 1;
            this.state.killLimit = 30;
            this.state.timeLimit = 300;
            this.state.timeRemaining = 300;
            this.state.respawnDelay = 3;
          }
        }
      }
      if (payload.killLimit !== undefined) {
        if (this.state.mode === 'bomb') {
          const rounds = clamp(Number(payload.killLimit) || BOMB_ROUNDS_TO_WIN, 1, 13);
          this.state.roundsToWin = rounds;
          this.state.killLimit = rounds;
        } else {
          this.state.killLimit = clamp(Number(payload.killLimit) || 30, 5, 100);
        }
      }
      if (payload.timeLimit !== undefined) {
        this.state.timeLimit = clamp(Number(payload.timeLimit) || 300, 30, 1200);
        this.state.timeRemaining = this.state.timeLimit;
      }
      if (payload.respawnDelay !== undefined && this.state.mode !== 'bomb') {
        this.state.respawnDelay = clamp(Number(payload.respawnDelay) || 3, 1, 10);
      }
      if (payload.friendlyFire !== undefined) {
        this.state.friendlyFire = Boolean(payload.friendlyFire);
      }
      if (payload.botCount !== undefined) {
        this.state.botCount = clamp(Math.round(Number(payload.botCount) || 0), 0, 10);
        this.syncBotSlots();
      }
    });

    this.onMessage('balance_teams', (client) => {
      if (client.sessionId !== this.state.hostId) return;
      if (this.state.phase !== 'lobby') return;

      const humans: PlayerSchemaType[] = [];
      const bots: PlayerSchemaType[] = [];
      this.state.players.forEach((p) => {
        if (p.isBot) bots.push(p);
        else humans.push(p);
      });

      humans.forEach((p, idx) => {
        p.team = idx % 2 === 0 ? 'blue' : 'red';
      });
      bots.forEach((b, idx) => {
        b.team = idx % 2 === 0 ? 'red' : 'blue';
      });
    });

    this.onMessage('kick_player', (client, payload: { targetId?: string }) => {
      if (client.sessionId !== this.state.hostId) return;
      const targetId = payload?.targetId;
      if (!targetId || targetId === client.sessionId) return;

      const targetPlayer = this.state.players.get(targetId);
      if (!targetPlayer || targetPlayer.isBot) return;

      const targetClient = this.clients.find((c) => c.sessionId === targetId);
      if (targetClient) {
        this.emitSystemChat(`${targetPlayer.name} was removed from the room.`);
        targetClient.send('kicked', { reason: 'Removed from room by host.' });
        setTimeout(() => {
          targetClient.leave(4001);
        }, 60);
      }
    });

    this.onMessage('start_match', (client) => {
      if (client.sessionId !== this.state.hostId) return;
      if (this.state.phase === 'playing') return;
      this.startMatch();
    });

    this.onMessage('return_to_lobby', (client) => {
      if (client.sessionId !== this.state.hostId) return;
      this.resetToLobby();
    });

    this.onMessage('select_character', (client, payload: { characterId?: string }) => {
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      p.characterId = normalizeCharacterId(payload?.characterId);
    });

    this.onMessage('select_loadout', (client, payload: { weaponId?: string; characterId?: string; tacticalId?: unknown }) => {
      const p = this.state.players.get(client.sessionId);
      if (!p) return;
      if (isValidCharacterId(payload?.characterId)) {
        p.characterId = payload.characterId;
      }
      if (isOnlineEquipment(payload?.tacticalId)) {
        this.nextEquipment.set(p.id, payload.tacticalId);
        if (this.state.phase === 'lobby') p.tacticalId = payload.tacticalId;
      }
      if (typeof payload?.weaponId === 'string' && VALID_GUN_IDS.has(payload.weaponId)) {
        const nextGun = payload.weaponId;
        if (this.state.phase !== 'playing' || !p.isAlive) {
          this.equippedGunByPlayer.set(client.sessionId, nextGun);
          this.queuedGunByPlayer.delete(client.sessionId);
          p.weaponId = nextGun;
        } else {
          this.queuedGunByPlayer.set(client.sessionId, nextGun);
        }
      }
    });

    this.onMessage('request_respawn', (client, payload?: { weaponId?: string }) => {
      if (this.state.phase !== 'playing') return;
      if (normalizeGameMode(this.state.mode, 'tdm') === 'bomb') return;
      const p = this.state.players.get(client.sessionId);
      if (!p || p.isBot || p.isAlive || p.respawnTimer > 0.05) return;

      if (typeof payload?.weaponId === 'string' && VALID_GUN_IDS.has(payload.weaponId)) {
        this.queuedGunByPlayer.set(client.sessionId, payload.weaponId);
      }
      this.respawnPlayer(p, Date.now());
    });

    this.onMessage(
      'player_move',
      (
        client,
        payload: {
          x: number;
          y: number;
          z: number;
          rotY: number;
          pitch: number;
          weaponId: string;
          characterId?: string;
          stance?: string;
        }
      ) => {
        if (this.state.phase !== 'playing') return;
        const p = this.state.players.get(client.sessionId);
        if (!p || !p.isAlive) return;

        if (typeof payload.x === 'number' && Number.isFinite(payload.x)) {
          p.x = clamp(payload.x, -29.5, 29.5);
        }
        if (typeof payload.y === 'number' && Number.isFinite(payload.y)) {
          p.y = clamp(payload.y, -1.0, 20.0);
        }
        if (typeof payload.z === 'number' && Number.isFinite(payload.z)) {
          p.z = clamp(payload.z, -29.5, 29.5);
        }
        if (typeof payload.rotY === 'number' && Number.isFinite(payload.rotY)) {
          // VULN-5: normalise yaw to (-π, +π] to prevent extreme-value exploits
          const twoPi = 2 * Math.PI;
          p.rotY = ((((payload.rotY % twoPi) + twoPi) % twoPi) + Math.PI) % twoPi - Math.PI;
        }
        if (typeof payload.pitch === 'number' && Number.isFinite(payload.pitch)) {
          // VULN-5: clamp pitch to match client camera limits [-1.46, +1.46] + small margin
          p.pitch = clamp(payload.pitch, -1.48, 1.48);
        }
        if (typeof payload.weaponId === 'string') {
          if (!this.equippedGunByPlayer.has(p.id) && VALID_GUN_IDS.has(payload.weaponId)) {
            this.equippedGunByPlayer.set(p.id, payload.weaponId);
            p.weaponId = payload.weaponId;
          } else {
            const allowedGun = this.resolvePlayerEquippedGun(p);
            if (payload.weaponId === allowedGun || payload.weaponId === 'knife') {
              if (payload.weaponId === 'knife') this.cancelReload(p);
              p.weaponId = payload.weaponId;
            }
          }
        }
        if (isValidCharacterId(payload.characterId)) {
          p.characterId = payload.characterId;
        }
        if (typeof payload.stance === 'string' && VALID_STANCES.has(payload.stance)) {
          p.stance = payload.stance;
        }
      }
    );

    this.onMessage('player_reload', (client, data: { weaponId?: string; sequence?: number }) => {
      const p = this.activeHuman(client);
      if (!p) return;
      const mag = this.magazine(p);
      if (data?.weaponId === mag.weaponId && beginReload(mag)) p.weaponId = mag.weaponId;
      this.sendAmmo(p, mag, data?.sequence);
    });

    this.onMessage('cancel_reload', (client, data: { sequence?: number }) => {
      const p = this.activeHuman(client);
      if (!p) return;
      const mag = this.magazine(p);
      mag.reloadRemainingMs = 0;
      this.sendAmmo(p, mag, data?.sequence);
    });

    this.onMessage('throw_grenade', (client, data: ThrowIntent) => {
      const p = this.activeHuman(client);
      if (p) this.throwGrenade(p, data);
    });

    // No streak is implemented by the online rule set. Never relay client effects.
    if (!ONLINE_COMBAT.killstreaks) this.onMessage('activate_killstreak', () => {});

    this.onMessage(
      'player_fire',
      (
        client,
        payload: {
          muzzleX: number;
          muzzleY: number;
          muzzleZ: number;
          endX: number;
          endY: number;
          endZ: number;
          weaponId: string;
          sequence?: number;
          targetId?: string;
          zone?: 'head' | 'body';
          pellets?: Array<{
            endX: number;
            endY: number;
            endZ: number;
            targetId?: string;
            zone?: 'head' | 'body';
          }>;
        }
      ) => {
        const shooter = this.activeHuman(client);
        if (!shooter || !payload) return;
        const mag = this.magazine(shooter);
        const id = payload.weaponId;
        const melee = id === 'knife';
        const reply = () => {
          // Pre-sequence clients don't consume acknowledgements.
          if (payload.sequence !== undefined) this.sendAmmo(shooter, mag, payload.sequence);
        };
        if (!melee && (id !== mag.weaponId || mag.reloadRemainingMs > 0)) {
          reply();
          return;
        }
        const result = validateRound(id, mag.ammoInMag, this.lastShotAt.get(shooter.id), Date.now());
        if (!result.valid) {
          reply();
          return;
        }
        if (melee) this.cancelReload(shooter);
        mag.ammoInMag = result.currentAmmo;
        this.lastShotAt.set(shooter.id, result.shotAt);
        reply();
        const weapon = SERVER_WEAPONS[id];

        // Broadcast visual muzzle/tracer to all other clients
        this.broadcast(
          'remote_fire',
          {
            shooterId: shooter.id,
            weaponId: weapon.id,
            muzzleX: Number(payload.muzzleX) || shooter.x,
            muzzleY: Number(payload.muzzleY) || shooter.y + 1.4,
            muzzleZ: Number(payload.muzzleZ) || shooter.z,
            endX: Number(payload.endX) || shooter.x,
            endY: Number(payload.endY) || shooter.y + 1.4,
            endZ: Number(payload.endZ) || shooter.z,
          },
          { except: client }
        );

        // Server-side hit validation & damage calculation
        if (Array.isArray(payload.pellets) && payload.pellets.length > 0 && (weapon.pellets ?? 1) > 1) {
          const maxPellets = Math.min(payload.pellets.length, weapon.pellets ?? 8);
          for (let i = 0; i < maxPellets; i++) {
            const pellet = payload.pellets[i];
            if (!pellet?.targetId) continue;
            const target = this.state.players.get(pellet.targetId);
            if (!target || !target.isAlive) continue;
            this.applyAuthoritativeHit(
              shooter,
              pellet.targetId,
              weapon.id,
              pellet.zone,
              pellet.endX,
              pellet.endY,
              pellet.endZ,
              payload.muzzleX,
              payload.muzzleY,
              payload.muzzleZ
            );
          }
        } else if (payload.targetId) {
          this.applyAuthoritativeHit(
            shooter,
            payload.targetId,
            weapon.id,
            payload.zone,
            payload.endX,
            payload.endY,
            payload.endZ,
            payload.muzzleX,
            payload.muzzleY,
            payload.muzzleZ
          );
        }
      }
    );

    this.onMessage(
      'place_ping',
      (
        client,
        payload: {
          id?: string;
          kind?: string;
          x?: number;
          y?: number;
          z?: number;
          targetId?: string;
        }
      ) => {
        if (this.state.phase !== 'playing') return;
        const sender = this.state.players.get(client.sessionId);
        if (!sender || !sender.isAlive) return;

        const now = Date.now();
        const prevPing = this.lastPingAt.get(sender.id) ?? 0;
        if (now - prevPing < 300) {
          return;
        }

        const rawX = Number(payload?.x);
        const rawY = Number(payload?.y);
        const rawZ = Number(payload?.z);
        if (!Number.isFinite(rawX) || !Number.isFinite(rawY) || !Number.isFinite(rawZ)) {
          return;
        }
        this.lastPingAt.set(sender.id, now);

        const clampedX = clamp(rawX, -45, 45);
        const clampedY = clamp(rawY, -2, 30);
        const clampedZ = clamp(rawZ, -45, 45);

        let kind: 'location' | 'enemy' = 'location';
        let resolvedTargetId: string | undefined;
        let outX = clampedX;
        let outY = clampedY;
        let outZ = clampedZ;

        const mode = normalizeGameMode(this.state.mode, 'tdm');
        if (payload?.kind === 'enemy' && typeof payload?.targetId === 'string') {
          const target = this.state.players.get(payload.targetId);
          if (target && target.isAlive && isHostile(mode, sender, target, this.state.friendlyFire)) {
            kind = 'enemy';
            resolvedTargetId = target.id;
            outX = target.x;
            outY = target.y;
            outZ = target.z;
          }
        }

        const rawId = typeof payload?.id === 'string' ? payload.id.trim() : '';
        const safeClientId = /^[A-Za-z0-9_-]{1,64}$/.test(rawId)
          ? rawId.startsWith(`${sender.id}_`)
            ? rawId
            : `${sender.id}_${rawId}`
          : `${sender.id}_ping_${++this.pingSeq}`;

        const durationMs = kind === 'enemy' ? 6000 : 8000;
        const pingEvent = {
          id: safeClientId,
          senderId: sender.id,
          senderName: sender.name,
          team: sender.team === 'red' ? 'red' : 'blue',
          kind,
          x: outX,
          y: outY,
          z: outZ,
          targetId: resolvedTargetId,
          durationMs,
        };

        // In FFA only the sender receives pings; otherwise broadcast strictly to teammates
        for (const c of this.clients) {
          const recipient = this.state.players.get(c.sessionId);
          if (
            recipient &&
            (mode === 'ffa' ? recipient.id === sender.id : recipient.team === sender.team)
          ) {
            c.send('team_ping', pingEvent);
          }
        }
      }
    );

    this.onMessage('bomb_interact', (client, payload: { holding?: boolean }) => {
      if (this.state.phase !== 'playing' || this.state.mode !== 'bomb') return;
      const actor = this.state.players.get(client.sessionId);
      if (!actor || actor.isBot || !actor.isAlive) {
        this.bombHoldingByPlayer.delete(client.sessionId);
        return;
      }
      this.bombHoldingByPlayer.set(client.sessionId, Boolean(payload?.holding));
    });

    this.onMessage('chat', (client, payload: unknown) => {
      const sender = this.state.players.get(client.sessionId);
      if (!sender || sender.isBot) return;

      const validated = validateChatPayload(payload);
      if (!validated) return;

      const now = Date.now();
      const prevChat = this.lastChatAt.get(sender.id) ?? 0;
      if (now - prevChat < CHAT_RATE_LIMIT_MS) {
        return;
      }
      this.lastChatAt.set(sender.id, now);

      const mode = normalizeGameMode(this.state.mode, 'tdm');
      const effectiveChannel = mode === 'ffa' && validated.channel === 'team' ? 'all' : validated.channel;

      const chatMsg: ChatMessage = {
        id: `chat_${sender.id}_${++this.chatSeq}`,
        senderId: sender.id,
        senderName: sender.name,
        senderTeam: sender.team === 'red' ? 'red' : 'blue',
        channel: effectiveChannel,
        text: validated.text,
        timestamp: now,
      };

      if (effectiveChannel === 'team') {
        for (const c of this.clients) {
          const recipient = this.state.players.get(c.sessionId);
          if (recipient && recipient.team === sender.team) {
            c.send('chat', chatMsg);
          }
        }
        return;
      }

      for (const c of this.clients) {
        c.send('chat', chatMsg);
      }
    });
  }

  private reassignBombCarrier(): void {
    let nextCarrier = '';
    this.state.players.forEach((p) => {
      if (!nextCarrier && !p.isBot && p.team === 'blue' && p.isAlive) {
        nextCarrier = p.id;
      }
    });
    if (!nextCarrier) {
      this.state.players.forEach((p) => {
        if (!nextCarrier && p.team === 'blue' && p.isAlive) {
          nextCarrier = p.id;
        }
      });
    }
    this.state.bombCarrierId = nextCarrier;
  }

  private startMatch(): void {
    const mode = normalizeGameMode(this.state.mode, 'tdm');
    this.state.mode = mode;
    this.state.blueScore = 0;
    this.state.redScore = 0;
    this.state.roundNumber = 1;
    this.state.winner = '';
    this.state.winnerId = '';
    this.state.winnerName = '';
    this.currentMatchId = randomUUID();
    this.clearOrdnance();
    this.matchResultQueued = false;
    this.departedMatchPlayers.clear();
    this.bombPlantsBySession.clear();
    this.bombDefusesBySession.clear();
    this.state.players.forEach((p) => {
      if (p.isBot) return;
      this.bombPlantsBySession.set(p.id, 0);
      this.bombDefusesBySession.set(p.id, 0);
    });
    if (mode === 'bomb') {
      this.state.timeLimit = clamp(this.state.timeLimit || BOMB_ROUND_DURATION_SEC, 30, 300);
      this.state.roundsToWin = clamp(this.state.roundsToWin || BOMB_ROUNDS_TO_WIN, 1, 13);
      this.state.killLimit = this.state.roundsToWin;
    }
    this.state.timeRemaining = this.state.timeLimit;
    this.state.phase = 'playing';

    this.spawnProtectionUntil.clear();
    this.lastPingAt.clear();
    this.bombHoldingByPlayer.clear();
    this.botBrains.clear();

    const now = Date.now();
    // Reserve only this round's assignments, never stale lobby positions.
    this.state.players.forEach(p => { p.isAlive = false; });
    this.state.players.forEach((p) => {
      p.kills = 0;
      p.deaths = 0;
      p.health = 100;
      p.isAlive = true;
      p.respawnTimer = 0;
      p.stance = 'stand';

      if (!p.isBot) {
        const queued = this.queuedGunByPlayer.get(p.id);
        if (queued && VALID_GUN_IDS.has(queued)) {
          this.equippedGunByPlayer.set(p.id, queued);
          this.queuedGunByPlayer.delete(p.id);
        }
        p.weaponId = this.resolvePlayerEquippedGun(p);
      }

      this.resetArsenal(p);
      const spawn = this.pickTeamSpawn(p.team as 'blue' | 'red', p.id);
      p.x = spawn.x;
      p.y = spawn.y;
      p.z = spawn.z;
      p.rotY = this.state.mode === 'ffa' ? Math.atan2(-p.x, -p.z) : p.team === 'blue' ? 0 : Math.PI;
      p.pitch = 0;
      this.spawnProtectionUntil.set(p.id, now + 1500);

      if (!p.isBot) {
        const c = this.clients.find((cl) => cl.sessionId === p.id);
        c?.send('player_respawn', { x: p.x, y: p.y, z: p.z, rotY: p.rotY });
      }
    });

    if (mode === 'bomb') {
      this.resetServerBombStateFields(this.state, '');
      this.reassignBombCarrier();
    } else {
      this.resetServerBombStateFields(this.state, '');
    }
  }

  private resetToLobby(): void {
    this.clearOrdnance();
    this.state.phase = 'lobby';
    this.state.blueScore = 0;
    this.state.redScore = 0;
    this.state.roundNumber = 1;
    this.state.winner = '';
    this.state.winnerId = '';
    this.state.winnerName = '';
    this.state.timeRemaining = this.state.timeLimit;
    this.bombHoldingByPlayer.clear();
    this.resetServerBombStateFields(this.state, '');
    this.state.players.forEach((p) => {
      p.kills = 0;
      p.deaths = 0;
      p.health = 100;
      p.isAlive = true;
      p.respawnTimer = 0;
      p.stance = 'stand';
      if (!p.isBot) {
        const queued = this.queuedGunByPlayer.get(p.id);
        if (queued && VALID_GUN_IDS.has(queued)) {
          this.equippedGunByPlayer.set(p.id, queued);
          this.queuedGunByPlayer.delete(p.id);
        }
        p.weaponId = this.resolvePlayerEquippedGun(p);
      }
      if (!p.isHost && !p.isBot) {
        p.ready = false;
      }
    });
  }

  private applyAuthoritativeHit(
    shooter: PlayerSchemaType,
    targetId: string,
    weaponId: string,
    claimedZone?: 'head' | 'body',
    endX?: number,
    endY?: number,
    endZ?: number,
    muzzleX?: number,
    muzzleY?: number,
    muzzleZ?: number,
    isBotShooter = false
  ): void {
    const target = this.state.players.get(targetId);
    if (!target) return;

    const now = Date.now();
    const protUntil = this.spawnProtectionUntil.get(target.id) ?? 0;
    const mapId = this.state.mapId;

    const mode = normalizeGameMode(this.state.mode, 'tdm');
    const validation = validateAuthoritativeHit(
      shooter,
      target,
      {
        // Client-supplied muzzle coordinates are accepted in the payload but the
        // server validation module (hitValidation.ts) derives its own authoritative
        // muzzle from shooter position + fixed height offset (VULN-3).
        muzzleX,
        muzzleY,
        muzzleZ,
        endX,
        endY,
        endZ,
        weaponId,
        targetId,
        claimedZone,
      },
      {
        friendlyFire: this.state.friendlyFire,
        mode,
        spawnProtectionUntil: protUntil,
        currentTime: now,
        // Wire server-held orientation for VULN-2 / VULN-5 checks
        shooterRotY: shooter.rotY,
        shooterPitch: shooter.pitch,
        // Wire mapId for VULN-1 occlusion check
        mapId,
        // Bot shooters use server-computed coordinates — skip client-coord checks
        isBotShooter,
      }
    );

    if (!validation.accepted) return;

    const { verifiedZone, damage, isHeadshot, weapon } = validation;
    this.applyDamage(shooter, target, damage, weapon.name, verifiedZone ?? 'body', isHeadshot);
  }

  private applyDamage(
    shooter: PlayerSchemaType, target: PlayerSchemaType, damage: number,
    weaponName: string, verifiedZone: 'body' | 'head', isHeadshot: boolean
  ): void {
    const mode = normalizeGameMode(this.state.mode, 'tdm');
    const hostileHit = this.state.players.get(shooter.id) === shooter && isHostile(mode, shooter, target);
    const distance = Math.hypot(target.x - shooter.x, target.y - shooter.y, target.z - shooter.z);

    target.health = Math.max(0, target.health - damage);
    const killed = target.health <= 0;
    if (target.isBot) {
      if (killed) this.botBrains.delete(target.id);
      else if (hostileHit && damage > 0) {
        this.brainFor(target).tactics.remember(shooter, true, 1.35);
      }
    }

    if (!shooter.isBot) {
      const shooterClient = this.clients.find((c) => c.sessionId === shooter.id);
      shooterClient?.send('hit_confirm', {
        zone: verifiedZone,
        killed: killed && hostileHit,
        damage,
      });
    }

    if (!target.isBot) {
      const targetClient = this.clients.find((c) => c.sessionId === target.id);
      targetClient?.send('player_damaged', {
        damage,
        attackerName: shooter.name,
        weaponName,
        headshot: isHeadshot,
        killed,
        attackerX: shooter.x,
        attackerY: shooter.y,
        attackerZ: shooter.z,
      });
    }

    if (killed) {
      this.magazines.delete(target.id);
      target.isAlive = false;
      target.respawnTimer = mode === 'bomb' ? 0 : this.state.respawnDelay;
      target.deaths += 1;
      this.bombHoldingByPlayer.delete(target.id);

      if (hostileHit) {
        shooter.kills += 1;
        if (mode === 'tdm') {
          if (shooter.team === 'blue') {
            this.state.blueScore += 1;
          } else {
            this.state.redScore += 1;
          }
        }
      }

      this.broadcast('kill_feed', {
        id: ++this.killFeedSeq,
        killerName: shooter.name,
        killerTeam: shooter.team,
        victimName: target.name,
        victimTeam: target.team,
        weaponName,
        headshot: isHeadshot,
        distanceMeters: Math.round(distance * 10) / 10,
      });

      if (mode === 'ffa') {
        if (hostileHit && shooter.kills >= this.state.killLimit) {
          this.state.winnerId = shooter.id;
          this.state.winnerName = shooter.name;
          this.state.winner = shooter.team === 'red' ? 'red' : 'blue';
          this.transitionToEnded();
        }
        return;
      }

      if (mode === 'bomb') {
        if (this.state.bombActionPlayerId === target.id) {
          this.state.bombActionPlayerId = '';
          this.state.bombActionType = '';
          this.state.bombActionProgress = 0;
        }
        if (this.state.bombPhase === 'unplanted' && this.state.bombCarrierId === target.id) {
          this.reassignBombCarrier();
        }
        if (this.state.bombPhase !== 'round_end' && this.state.bombPhase !== 'defused' && this.state.bombPhase !== 'detonated') {
          let aliveBlue = 0;
          let aliveRed = 0;
          this.state.players.forEach((p) => {
            if (!p.isAlive) return;
            if (p.team === 'blue') aliveBlue += 1;
            else aliveRed += 1;
          });
          if (aliveRed === 0) {
            this.endServerBombRound('blue', 'Defenders Eliminated');
          } else if (aliveBlue === 0 && this.state.bombPhase === 'unplanted') {
            this.endServerBombRound('red', 'Attackers Eliminated');
          }
        }
        return;
      }

      if (this.state.blueScore >= this.state.killLimit) {
        this.state.winner = 'blue';
        this.transitionToEnded();
      } else if (this.state.redScore >= this.state.killLimit) {
        this.state.winner = 'red';
        this.transitionToEnded();
      }
    }
  }

  private endServerBombRound(winnerTeam: 'blue' | 'red', reason: string): void {
    if (this.state.phase !== 'playing' || this.state.bombPhase === 'round_end') return;
    if (winnerTeam === 'blue') {
      this.state.blueScore += 1;
    } else {
      this.state.redScore += 1;
    }
    this.clearOrdnance();
    this.state.roundWinner = winnerTeam;
    this.state.roundEndReason = reason;
    this.state.bombActionPlayerId = '';
    this.state.bombActionType = '';
    this.state.bombActionProgress = 0;
    this.bombHoldingByPlayer.clear();

    const roundsTarget = Math.max(1, this.state.roundsToWin || BOMB_ROUNDS_TO_WIN);
    if (this.state.blueScore >= roundsTarget || this.state.redScore >= roundsTarget) {
      this.state.winner = this.state.blueScore >= roundsTarget ? 'blue' : 'red';
      this.state.bombPhase = 'round_end';
      this.state.roundTransitionTimer = 0;
      this.transitionToEnded();
      return;
    }

    this.state.bombPhase = 'round_end';
    this.state.roundTransitionTimer = BOMB_ROUND_END_DELAY_SEC;
  }

  private startNextServerBombRound(now: number): void {
    this.state.roundNumber += 1;
    this.state.timeRemaining = clamp(this.state.timeLimit || BOMB_ROUND_DURATION_SEC, 30, 300);
    this.bombHoldingByPlayer.clear();
    this.resetServerBombStateFields(this.state, '');

    this.state.players.forEach(p => { p.isAlive = false; });
    this.state.players.forEach((p) => {
      this.respawnPlayer(p, now);
    });
    this.reassignBombCarrier();
  }

  private stepServerBombInteraction(dt: number): void {
    if (this.state.mode !== 'bomb' || this.state.phase !== 'playing') return;
    if (this.state.bombPhase === 'round_end' || this.state.bombPhase === 'defused' || this.state.bombPhase === 'detonated') {
      return;
    }

    const mapId: ServerMapId = isValidMapId(this.state.mapId) ? this.state.mapId : 'urban';
    const layout = SERVER_MAP_LAYOUTS[mapId];

    // Evaluate human holdings + bot auto-interactions
    let activeActor: PlayerSchemaType | null = null;
    let activeAction: 'plant' | 'defuse' | null = null;
    let activeSiteId: 'A' | 'B' | null = null;
    let activeSiteY = 0;

    // Prioritize existing action player if still holding & valid
    const currentId = this.state.bombActionPlayerId;
    if (currentId) {
      const cur = this.state.players.get(currentId);
      if (cur && cur.isAlive && (cur.isBot || this.bombHoldingByPlayer.get(cur.id))) {
        if (this.state.bombPhase === 'unplanted' && cur.team === 'blue') {
          const site = layout.bombSites.find((s) => Math.hypot(cur.x - s.x, cur.z - s.z) <= s.radius);
          if (site) {
            activeActor = cur;
            activeAction = 'plant';
            activeSiteId = site.id;
            activeSiteY = site.y;
          }
        } else if (this.state.bombPhase === 'planted' && cur.team === 'red') {
          if (Math.hypot(cur.x - this.state.bombX, cur.z - this.state.bombZ) <= BOMB_SITE_RADIUS) {
            activeActor = cur;
            activeAction = 'defuse';
          }
        }
      }
    }

    if (!activeActor) {
      this.state.players.forEach((p) => {
        if (activeActor || !p.isAlive) return;
        const holding = p.isBot || this.bombHoldingByPlayer.get(p.id);
        if (!holding) return;

        if (this.state.bombPhase === 'unplanted' && p.team === 'blue') {
          const carrier = this.state.players.get(this.state.bombCarrierId);
          const canCarry = this.state.bombCarrierId === p.id || !carrier || !carrier.isAlive;
          const site = layout.bombSites.find((s) => Math.hypot(p.x - s.x, p.z - s.z) <= s.radius);
          if (canCarry && site) {
            activeActor = p;
            activeAction = 'plant';
            activeSiteId = site.id;
            activeSiteY = site.y;
          }
        } else if (this.state.bombPhase === 'planted' && p.team === 'red') {
          if (Math.hypot(p.x - this.state.bombX, p.z - this.state.bombZ) <= BOMB_SITE_RADIUS) {
            activeActor = p;
            activeAction = 'defuse';
          }
        }
      });
    }

    if (!activeActor || !activeAction) {
      this.state.bombActionPlayerId = '';
      this.state.bombActionType = '';
      this.state.bombActionProgress = 0;
      return;
    }

    const duration = activeAction === 'plant' ? BOMB_PLANT_DURATION_SEC : BOMB_DEFUSE_DURATION_SEC;
    const prevProgress =
      this.state.bombActionPlayerId === activeActor.id && this.state.bombActionType === activeAction
        ? this.state.bombActionProgress
        : 0;
    const nextProgress = advanceBombProgress(prevProgress, dt, duration);

    this.state.bombActionPlayerId = activeActor.id;
    this.state.bombActionType = activeAction;
    this.state.bombActionProgress = nextProgress;

    if (nextProgress >= 1) {
      if (activeAction === 'plant' && activeSiteId) {
        if (!activeActor.isBot) {
          this.bombPlantsBySession.set(
            activeActor.id,
            (this.bombPlantsBySession.get(activeActor.id) ?? 0) + 1
          );
        }
        this.state.bombPhase = 'planted';
        this.state.bombSite = activeSiteId;
        this.state.bombCarrierId = '';
        this.state.bombX = activeActor.x;
        this.state.bombY = activeSiteY;
        this.state.bombZ = activeActor.z;
        this.state.bombDetonateTimer = BOMB_DETONATE_DURATION_SEC;
        this.state.bombActionPlayerId = '';
        this.state.bombActionType = '';
        this.state.bombActionProgress = 0;
        this.emitSystemChat(`${activeActor.name} planted the bomb at Site ${activeSiteId}!`);
      } else if (activeAction === 'defuse') {
        if (!activeActor.isBot) {
          this.bombDefusesBySession.set(
            activeActor.id,
            (this.bombDefusesBySession.get(activeActor.id) ?? 0) + 1
          );
        }
        this.state.bombPhase = 'defused';
        this.state.bombActionPlayerId = '';
        this.state.bombActionType = '';
        this.state.bombActionProgress = 0;
        this.emitSystemChat(`${activeActor.name} defused the bomb!`);
        this.endServerBombRound('red', 'Bomb Defused');
      }
    }
  }

  private simulateTick(dt: number): void {
    if (this.state.phase !== 'playing') return;

    const mode = normalizeGameMode(this.state.mode, 'tdm');
    const now = Date.now();

    if (mode === 'bomb') {
      if (this.state.bombPhase === 'round_end') {
        this.state.roundTransitionTimer = Math.max(0, this.state.roundTransitionTimer - dt);
        if (this.state.roundTransitionTimer <= 0) {
          this.startNextServerBombRound(now);
        }
        return;
      }

      if (this.state.bombPhase === 'planted') {
        this.state.bombDetonateTimer = Math.max(0, this.state.bombDetonateTimer - dt);
        if (this.state.bombDetonateTimer <= 0) {
          this.state.bombPhase = 'detonated';
          this.endServerBombRound('blue', 'Bomb Detonated');
          return;
        }
      } else {
        this.state.timeRemaining = Math.max(0, this.state.timeRemaining - dt);
        if (this.state.timeRemaining <= 0) {
          this.endServerBombRound('red', 'Round Time Expired');
          return;
        }
      }

      this.stepServerBombInteraction(dt);
    } else {
      this.state.timeRemaining = Math.max(0, this.state.timeRemaining - dt);
      if (this.state.timeRemaining <= 0) {
        if (mode === 'ffa') {
          const all: PlayerSchemaType[] = [];
          this.state.players.forEach((p) => all.push(p));
          const sorted = sortFfaParticipants(all);
          const first = sorted[0];
          const second = sorted[1];
          if (!first || (second && first.kills === second.kills)) {
            this.state.winner = 'draw';
            this.state.winnerId = '';
            this.state.winnerName = '';
          } else {
            this.state.winnerId = first.id;
            this.state.winnerName = first.name;
            this.state.winner = first.team === 'red' ? 'red' : 'blue';
          }
        } else if (this.state.blueScore > this.state.redScore) {
          this.state.winner = 'blue';
        } else if (this.state.redScore > this.state.blueScore) {
          this.state.winner = 'red';
        } else {
          this.state.winner = 'draw';
        }
        this.transitionToEnded();
        return;
      }
    }

    if (this.state.phase !== 'playing' || this.state.bombPhase === 'round_end') return;
    this.stepOrdnance(dt);
    if (this.state.phase !== 'playing' || this.state.bombPhase === 'round_end') return;
    this.state.players.forEach((p) => {
      if (!p.isAlive) {
        if (mode === 'bomb') return;
        p.respawnTimer = Math.max(0, p.respawnTimer - dt);
        if (p.respawnTimer <= 0 && p.isBot) {
          this.respawnPlayer(p, now);
        }
      } else if (p.isBot) {
        this.simulateBot(p, dt);
      }
    });
  }

  private transitionToEnded(): void {
    if (this.state.phase === 'ended') return;
    this.state.phase = 'ended';
    this.clearOrdnance();
    this.queueCompletedMatchPersistence();
  }

  private resolvePlayerIdentity(sessionId: string, token: string): void {
    let repository: PlayerRepository | null;
    try {
      repository = this.repositoryProvider();
    } catch (error) {
      console.error('[Strike Force] Could not initialize player persistence for a room join.', error);
      return;
    }
    if (!repository) return;

    const playerRepository = repository;
    const pending = Promise.resolve()
      .then(() => playerRepository.getPlayerByToken(token))
      .then((profile) => {
        if (!profile) return;
        this.persistentPlayerIds.set(sessionId, profile.playerId);
        this.preferredTacticalBySession.set(sessionId, profile.preferredTactical);
        const player = this.state.players.get(sessionId);
        if (player) player.name = profile.callsign;
        const departed = this.departedMatchPlayers.get(sessionId);
        if (departed) departed.callsign = profile.callsign;
      })
      .catch((error: unknown) => {
        console.error('[Strike Force] Could not resolve a player identity for a room join.', error);
      });
    this.pendingIdentityBySession.set(sessionId, pending);
  }

  private captureMatchPlayer(player: PlayerSchemaType): MatchPlayerCapture {
    return {
      sessionId: player.id,
      callsign: player.name,
      team: player.team,
      characterId: player.characterId,
      kills: player.kills,
      deaths: player.deaths,
      bombPlants: this.bombPlantsBySession.get(player.id) ?? 0,
      bombDefuses: this.bombDefusesBySession.get(player.id) ?? 0,
    };
  }

  private queueCompletedMatchPersistence(): void {
    if (this.matchResultQueued) return;
    this.matchResultQueued = true;

    const captures = new Map(this.departedMatchPlayers);
    this.state.players.forEach((player) => {
      if (!player.isBot) captures.set(player.id, this.captureMatchPlayer(player));
    });
    const pendingIdentityLookups = [...this.pendingIdentityBySession.values()];
    const match = {
      matchId: this.currentMatchId,
      mode: normalizeGameMode(this.state.mode, 'tdm'),
      mapId: this.state.mapId,
      winner: this.state.winner || null,
      winnerId: this.state.winnerId,
      playedAt: new Date().toISOString(),
    };

    setImmediate(() => {
      void Promise.resolve()
        .then(async () => {
          await Promise.all(pendingIdentityLookups);
          const playersById = new Map<string, CompletedMatchPlayer>();
          for (const capture of captures.values()) {
            const playerId = this.persistentPlayerIds.get(capture.sessionId);
            if (!playerId) continue;

            const characterId = normalizeCharacterId(capture.characterId);
            const tacticalId = this.preferredTacticalBySession.get(capture.sessionId) ?? null;
            const won =
              match.mode === 'ffa'
                ? match.winnerId === capture.sessionId
                : match.winner === capture.team;
            const existing = playersById.get(playerId);
            if (existing) {
              existing.kills += capture.kills;
              existing.deaths += capture.deaths;
              existing.bombPlants += capture.bombPlants;
              existing.bombDefuses += capture.bombDefuses;
              existing.won ||= won;
              continue;
            }

            playersById.set(playerId, {
              playerId,
              callsign: capture.callsign,
              characterId,
              tacticalId,
              kills: capture.kills,
              deaths: capture.deaths,
              won,
              bombPlants: capture.bombPlants,
              bombDefuses: capture.bombDefuses,
            });
          }
          if (playersById.size === 0) return;
          await this.matchResultSink({
            matchId: match.matchId,
            mode: match.mode,
            mapId: match.mapId,
            winner: match.winner,
            playedAt: match.playedAt,
            players: [...playersById.values()],
          });
        })
        .catch((error: unknown) => {
          console.error('[Strike Force] Could not persist a completed match.', error);
        });
    });
  }

  private respawnPlayer(p: PlayerSchemaType, now: number): void {
    const spawn = this.pickTeamSpawn(p.team as 'blue' | 'red', p.id);
    p.x = spawn.x;
    p.y = spawn.y;
    p.z = spawn.z;
    p.rotY = this.state.mode === 'ffa' ? Math.atan2(-p.x, -p.z) : p.team === 'blue' ? 0 : Math.PI;
    p.pitch = 0;
    p.health = 100;
    p.isAlive = true;
    p.respawnTimer = 0;
    p.stance = 'stand';
    this.spawnProtectionUntil.set(p.id, now + 1500);
    this.botBrains.delete(p.id);
    if (p.isBot) this.resetArsenal(p);

    if (!p.isBot) {
      const queued = this.queuedGunByPlayer.get(p.id);
      if (queued && VALID_GUN_IDS.has(queued)) {
        this.equippedGunByPlayer.set(p.id, queued);
        this.queuedGunByPlayer.delete(p.id);
      }
      p.weaponId = this.resolvePlayerEquippedGun(p);
      this.resetArsenal(p);
      const c = this.clients.find((cl) => cl.sessionId === p.id);
      c?.send('player_respawn', { x: p.x, y: p.y, z: p.z, rotY: p.rotY });
    }
  }

  private brainFor(bot: PlayerSchemaType): BotBrain & { tactics: TacticalPlanner } {
    let brain = this.botBrains.get(bot.id);
    if (!brain?.tactics) {
      const map = isValidMapId(this.state.mapId) ? this.state.mapId : 'urban';
      const independent = this.state.mode === 'ffa';
      let slot = 0;
      for (const other of this.state.players.values()) {
        if (other.id === bot.id) break;
        if (other.isBot && (independent || other.team === bot.team)) slot++;
      }
      const tactics = new TacticalPlanner(slot, independent, 28.5, 2.3);
      if (!brain) {
        const index = tactics.laneIndex(bot, SERVER_MAP_LAYOUTS[map].waypoints, getMapCollisionBoxes(map) ?? []);
        brain = { waypointIndex: Math.max(0, index), fireCooldownMs: 600, yaw: bot.rotY };
        this.botBrains.set(bot.id, brain);
      }
      brain.tactics = tactics;
    }
    return brain as BotBrain & { tactics: TacticalPlanner };
  }

  private nearestDefuser(goal: Point): string {
    if (this.state.bombActionPlayerId) return this.state.bombActionPlayerId;
    let best = Infinity, id = '';
    for (const p of this.state.players.values()) {
      if (!p.isAlive || p.team !== 'red' || !p.isBot) continue;
      const d = Math.hypot(p.x - goal.x, p.z - goal.z);
      if (d < best) { best = d; id = p.id; }
    }
    return id;
  }

  private simulateBot(bot: PlayerSchemaType, dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(bot.x + bot.y + bot.z)) return;
    const mapId: ServerMapId = isValidMapId(this.state.mapId) ? this.state.mapId : 'urban';
    const layout = SERVER_MAP_LAYOUTS[mapId];
    const mode = normalizeGameMode(this.state.mode, 'tdm');
    const brain = this.brainFor(bot);
    const { tactics } = brain;
    const walls = getMapCollisionBoxes(mapId) ?? [];
    const clouds = this.state.smokeClouds;
    let objective: Point | undefined;
    let urgent = false;
    if (mode === 'bomb') {
      if (this.state.bombActionPlayerId === bot.id || this.state.bombPhase === 'round_end') return;
      const planted = this.state.bombPhase === 'planted';
      const carrier = this.state.bombCarrierId;
      if (planted) {
        objective = { x: this.state.bombX, z: this.state.bombZ };
        urgent = bot.team === 'red' && this.nearestDefuser(objective) === bot.id;
      } else {
        // Attackers support their carrier's lane. Defenders split between sites.
        const lane = bot.team === 'blue' && carrier ? carrier.charCodeAt(carrier.length - 1) : tactics.slot;
        objective = layout.bombSites[lane % layout.bombSites.length];
        urgent = bot.team === 'blue' && bot.id === carrier;
      }
      if (urgent && Math.hypot(objective.x - bot.x, objective.z - bot.z) <= BOMB_SITE_RADIUS) return;
      const assignment = planted ? 'retake' : 'guard-' + carrier;
      if (brain.objective !== assignment) {
        brain.objective = assignment;
        const lane = tactics.laneIndex(bot, layout.waypoints, walls, objective);
        if (lane >= 0) brain.waypointIndex = lane;
      }
    }

    // Look for nearest hostile living target within 26m
    let closestTarget: PlayerSchemaType | null = null;
    let closestDist = 26;
    for (const other of this.state.players.values()) {
      if (!other.isAlive || !isHostile(mode, bot, other)) continue;
      const d = Math.hypot(other.x - bot.x, other.z - bot.z);
      if (d < closestDist && !this.smokeBlocks(bot, other)
        && hasLineOfSight(bot.x, bot.y + 1.35, bot.z, other.x, other.y + 1.25, other.z, mapId)) {
        closestDist = d;
        closestTarget = other;
      }
    }
    if (closestTarget) {
      tactics.remember(closestTarget, false, 1.25);
    }
    const wp = layout.waypoints[brain.waypointIndex % layout.waypoints.length];
    const move = tactics.update(dt, bot, brain.route?.steps[0] ?? wp, walls, clouds,
      bot.health, (this.magazines.get(bot.id)?.reloadRemainingMs ?? 0) / 1000, !!closestTarget, urgent);
    if (urgent && objective) {
      navigate(mapId, bot, brain, objective, 4.4 * dt);
    } else if (move) {
      brain.route = undefined;
      const dx = move.x - bot.x, dz = move.z - bot.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.05 && move.kind !== 'hold') {
        const step = Math.min(1, 4.4 * dt / d);
        strafe(mapId, bot, bot.x + dx * step, bot.z + dz * step);
        bot.rotY = Math.atan2(dx, dz);
      } else if (tactics.lastThreatPos) {
        bot.rotY = Math.atan2(tactics.lastThreatPos.x - bot.x, tactics.lastThreatPos.z - bot.z);
      }
    }

    if (closestTarget) {
      const target = closestTarget;
      const dx = target.x - bot.x;
      const dz = target.z - bot.z;
      bot.rotY = Math.atan2(dx, dz);

      if (!move && !urgent) {
        const speed = Math.sin(Date.now() * 0.002 + bot.x) * 2.2;
        const x = bot.x + Math.cos(bot.rotY) * speed * dt;
        const z = bot.z - Math.sin(bot.rotY) * speed * dt;
        if (!clouds.size || (smokeSafe(bot, { x, z }, clouds)
          && !smokeBetween(clouds, 2.3, x, bot.y + 1.35, z, target.x, target.y + 1.25, target.z)
          && hasLineOfSight(x, bot.y + 1.35, z, target.x, target.y + 1.25, target.z, mapId))) {
          strafe(mapId, bot, x, z);
        }
        brain.route = undefined;
      }

      brain.fireCooldownMs -= dt * 1000;
      if (brain.fireCooldownMs <= 0) {
        // A step can cross a smoke or wall edge between acquisition and firing.
        if (this.smokeBlocks(bot, target) ||
          !hasLineOfSight(bot.x, bot.y + 1.35, bot.z, target.x, target.y + 1.25, target.z, mapId)) return;
        brain.fireCooldownMs = 420 + Math.random() * 320;
        const mag = this.magazine(bot);
        if (mag.reloadRemainingMs > 0) return;
        if (mag.ammoInMag <= 0) return;
        const hitRoll = Math.random();
        const hit = hitRoll < 0.36;
        const zone = hitRoll < 0.06 ? 'head' : 'body';
        const endX = target.x + (hit ? 0 : (Math.random() - 0.5) * 1.4);
        const endY = target.y + 1.25 + (hit ? 0 : (Math.random() - 0.5) * 0.8);
        const endZ = target.z + (hit ? 0 : (Math.random() - 0.5) * 1.4);
        if (clouds.size && ((hit && zone === 'head' && this.smokeBlocks(bot, target, 1.7))
          || smokeBetween(clouds, 2.3, bot.x, bot.y + 1.35, bot.z, endX, endY, endZ))) return;
        mag.ammoInMag--;
        if (mag.ammoInMag === 0) beginReload(mag);

        this.broadcast('remote_fire', {
          shooterId: bot.id,
          weaponId: bot.weaponId,
          muzzleX: bot.x,
          muzzleY: bot.y + 1.35,
          muzzleZ: bot.z,
          endX, endY, endZ,
        });

        if (hit) {
          const isHeadZone = zone === 'head';
          const botEndX = target.x;
          const botEndY = target.y + (isHeadZone ? 1.70 : 1.25);
          const botEndZ = target.z;
          const botMuzzleX = bot.x;
          const botMuzzleY = bot.y + 1.35;
          const botMuzzleZ = bot.z;
          this.applyAuthoritativeHit(
            bot, target.id, bot.weaponId, zone,
            botEndX, botEndY, botEndZ,
            botMuzzleX, botMuzzleY, botMuzzleZ,
            true // isBotShooter
          );
        }
      }
      return;
    }

    if (move || urgent) return;
    const dx = wp.x - bot.x;
    const dz = wp.z - bot.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1.2) {
      const lane = tactics.laneIndex(bot, layout.waypoints, walls, objective);
      if (lane >= 0) brain.waypointIndex = lane;
      return;
    }

    navigate(mapId, bot, brain, wp, 4.4 * dt);
  }

  private syncBotSlots(): void {
    // Remove existing bots
    const toRemove: string[] = [];
    this.state.players.forEach((p, key) => {
      if (p.isBot) toRemove.push(key);
    });
    for (const id of toRemove) {
      this.state.players.delete(id);
      this.botBrains.delete(id);
    }

    const blueBotNames = ['Vanguard-1', 'Ghost-2', 'Echo-3', 'Specter-4', 'Nomad-5'];
    const redBotNames = ['Viper-1', 'Reaper-2', 'Kodiak-3', 'Shadow-4', 'Talon-5'];
    let blueIdx = 0;
    let redIdx = 0;

    for (let i = 0; i < this.state.botCount; i++) {
      const team: 'blue' | 'red' = i % 2 === 0 ? 'red' : 'blue';
      const id = `bot_${team}_${i + 1}`;
      const bot = new PlayerSchema();
      bot.id = id;
      bot.name =
        team === 'blue'
          ? blueBotNames[blueIdx++ % blueBotNames.length]
          : redBotNames[redIdx++ % redBotNames.length];
      bot.team = team;
      bot.isBot = true;
      bot.isHost = false;
      bot.ready = true;
      bot.isAlive = true;
      bot.respawnTimer = 0;
      const botWeapons = ['ak47', 'smg', 'shotgun', 'sniper'];
      bot.weaponId = botWeapons[i % botWeapons.length];
      bot.characterId = getBotCharacterForWeapon(bot.weaponId);
      bot.stance = 'stand';
      bot.health = 100;
      bot.kills = 0;
      bot.deaths = 0;

      const spawn = this.pickTeamSpawn(team, id);
      bot.x = spawn.x;
      bot.y = spawn.y;
      bot.z = spawn.z;
      bot.rotY = team === 'blue' ? 0 : Math.PI;
      bot.pitch = 0;

      this.state.players.set(id, bot);
    }
  }

  private pickBalancedTeam(): 'blue' | 'red' {
    let blueHumans = 0;
    let redHumans = 0;
    this.state.players.forEach((p) => {
      if (!p.isBot) {
        if (p.team === 'blue') blueHumans++;
        else redHumans++;
      }
    });
    return blueHumans <= redHumans ? 'blue' : 'red';
  }

  private pickTeamSpawn(team: 'blue' | 'red', forPlayerId?: string): Vec3Tuple {
    const mapId: ServerMapId = isValidMapId(this.state.mapId) ? this.state.mapId : 'urban';
    const layout = SERVER_MAP_LAYOUTS[mapId];
    const mode = normalizeGameMode(this.state.mode, 'tdm');
    const spawns =
      mode === 'ffa'
        ? [...layout.blueSpawns, ...layout.redSpawns]
        : team === 'blue'
          ? layout.blueSpawns
          : layout.redSpawns;

    const occupied: PlayerSchemaType[] = [];
    this.state.players.forEach(p => {
      if (p.isAlive && p.id !== forPlayerId) occupied.push(p);
    });
    return chooseSpawn(mapId, spawns, occupied, occupied.filter(p => mode === 'ffa' || p.team !== team));
  }
}
