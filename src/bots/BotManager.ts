import {
  AbstractMesh,
  Color3,
  Constants,
  Material,
  Mesh,
  PBRMaterial,
  Ray,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import {
  OperatorPalette,
  buildOperatorRig,
  createOperatorPalette,
  updateOperatorPaletteTeamColor,
} from '../game/OperatorMeshBuilder';
import { PooledTracerRingBuffer, getVfxQualityBudget } from '../game/combatVfx';
import { GameMode, isHostile } from '../game/gameModeRules';
import { getCharacterForWeaponId } from '../game/loadoutRules';
import { CharacterId, GraphicsQuality, HitZone, MatchParticipant, WeaponId, WEAPONS } from '../game/types';
import { LaneRoutes, TacticalPlanner, smokeBetween, smokeSafe, walkClear, type Obstacle, type Point, type Position } from './tacticalPlanner';
import { resolveWeaponId } from '../shared/loadoutRegistry';
import { MapDefinition, TeamId } from '../maps/types';
import { MatchManager, RESPAWN_DELAY_SEC } from '../match/MatchManager';

export interface BotDamageResult {
  botId: string;
  botName: string;
  team: TeamId;
  zone: HitZone;
  damageApplied: number;
  killed: boolean;
  distanceMeters: number;
}

export interface BotManagerCallbacks {
  getPlayerTarget: () => {
    id: string;
    isAlive: boolean;
    position: Vector3;
    eyePosition: Vector3;
    collider: Mesh;
  };
  onPlayerDamaged: (
    damage: number,
    attackerId: string,
    attackerName: string,
    weaponName: string,
    headshot: boolean,
    distanceMeters: number,
    attackerPos: Vector3,
    attackerHpRemaining: number
  ) => void;
  onKillRecorded?: (info: {
    killerId: string;
    victimId: string;
    weaponName: string;
    headshot: boolean;
    distanceMeters: number;
    victimPos: { x: number; y: number; z: number };
    victimYaw: number;
  }) => void;
}

interface BotAgent {
  id: string;
  name: string;
  team: TeamId;
  weaponName: string;
  tactics: TacticalPlanner;
  route?: { x: number; z: number; steps: Point[] };
  objective?: string;
  weapon: typeof WEAPONS[WeaponId];
  rounds: number;
  reload: number;
  progressOrigin: Vector3;
  root: TransformNode;
  pivot: TransformNode;
  upperBodyPivot: TransformNode;
  legLPivot: TransformNode;
  legRPivot: TransformNode;
  headMesh: Mesh;
  bodyMesh: Mesh;
  muzzlePoint: TransformNode;
  muzzleFlash: Mesh;
  muzzleFlashTimer: number;
  hp: number;
  maxHp: number;
  isAlive: boolean;
  respawnTimer: number;
  spawnProtection: number;
  yaw: number;
  aimPitch: number;
  walkPhase: number;
  prevPos: Vector3;
  movementScratch: Vector3;
  directionScratch: Vector3;
  moveDirectionScratch: Vector3;
  forwardScratch: Vector3;
  rightScratch: Vector3;
  leftScratch: Vector3;
  probeOriginScratch: Vector3;
  eyeOriginScratch: Vector3;
  scanTargetScratch: Vector3;
  losDirectionScratch: Vector3;
  shotOriginScratch: Vector3;
  shotDirectionScratch: Vector3;
  shotTargetScratch: Vector3;
  obstacleRay: Ray;
  groundRay: Ray;
  losRay: Ray;
  shotRay: Ray;
  deathRollDir: number;
  currentWaypoint: Vector3;
  strafeDir: number;
  strafeSwitchTimer: number;
  losScanTimer: number;
  lostSightTimer: number;
  stuckTimer: number;
  targetEnemyId: string | null;
  targetEnemyPos: Vector3 | null;
  reactionTimer: number;
  burstShotsLeft: number;
  fireCooldown: number;
  burstPauseTimer: number;
  hitFlashTimer: number;
  blindTimer: number;
  slowTimer: number;
  bodyMat: PBRMaterial;
  headMat: PBRMaterial;
}

const BOT_MOVE_SPEED = 4.9;
const BOT_STRAFE_SPEED = 3.2;
const BOT_DETECT_RANGE = 42;
const BOT_WEAPON_DAMAGE = 16;

function backLineSpawn(spot: Vector3): Vector3 {
  return new Vector3(spot.x, spot.y, Math.sign(spot.z) * 26);
}

export class BotManager {
  private scene: Scene;
  private match: MatchManager;
  private callbacks: BotManagerCallbacks;

  private mapDef: MapDefinition | null = null;
  private readonly walls: Obstacle[] = [];
  private lanes?: LaneRoutes;
  private playerCollider: Mesh | null = null;
  private gameMode: GameMode = 'tdm';
  private bots: BotAgent[] = [];
  private botRays: Ray[] = [];
  private tracerPool: PooledTracerRingBuffer;
  private sharedMaterials: Material[] = [];
  private bluePalette: OperatorPalette | null = null;
  private redPalette: OperatorPalette | null = null;
  private blueTracerMat: StandardMaterial;
  private redTracerMat: StandardMaterial;
  private blueHex = '#38bdf8';
  private redHex = '#ef4444';
  private blueEmissive = new Color3(0.02, 0.06, 0.14);
  private redEmissive = new Color3(0.14, 0.03, 0.03);
  private smokeClouds: Array<{ x: number; y: number; z: number; radius: number }> = [];
  private readonly spawnGroundRay = new Ray(Vector3.Zero(), new Vector3(0, -1, 0), 3);
  private readonly coverRay = new Ray(Vector3.Zero(), Vector3.Forward());
  // Sloped ramps occupy only part of their movement box. Check the actual mesh for sight.
  private readonly occluded = (p: Point, y: number, threat: Position): boolean => {
    const ray = this.coverRay;
    ray.origin.set(p.x, y, p.z);
    ray.direction.set(threat.x - p.x, threat.y - y, threat.z - p.z);
    const distance = ray.direction.length();
    if (!Number.isFinite(distance) || distance <= 0.35) return false;
    ray.direction.scaleInPlace(1 / distance);
    ray.length = distance - 0.35;
    return !!this.scene.pickWithRay(ray, this.collisionPickPredicate, true)?.hit;
  };
  private readonly collisionPickPredicate = (mesh: AbstractMesh): boolean =>
    mesh !== this.playerCollider && mesh.checkCollisions && mesh.isEnabled() && !mesh.metadata?.isBot;

  constructor(scene: Scene, match: MatchManager, callbacks: BotManagerCallbacks) {
    this.scene = scene;
    this.match = match;
    this.callbacks = callbacks;

    this.tracerPool = new PooledTracerRingBuffer(this.scene, 'botTracerPool', 32);

    this.blueTracerMat = new StandardMaterial('botTracerBlue', this.scene);
    this.blueTracerMat.disableLighting = true;
    this.blueTracerMat.diffuseColor = Color3.Black();
    this.blueTracerMat.emissiveColor = new Color3(0.45, 1.05, 1.9);
    this.blueTracerMat.alpha = 0.94;
    this.blueTracerMat.alphaMode = Constants.ALPHA_ADD;
    this.blueTracerMat.disableDepthWrite = true;

    this.redTracerMat = new StandardMaterial('botTracerRed', this.scene);
    this.redTracerMat.disableLighting = true;
    this.redTracerMat.diffuseColor = Color3.Black();
    this.redTracerMat.emissiveColor = new Color3(1.95, 0.68, 0.35);
    this.redTracerMat.alpha = 0.94;
    this.redTracerMat.alphaMode = Constants.ALPHA_ADD;
    this.redTracerMat.disableDepthWrite = true;
  }

  public setTeamColors(blueHex: string, redHex: string): void {
    this.blueHex = blueHex;
    this.redHex = redHex;
    try {
      const b = Color3.FromHexString(blueHex);
      this.blueEmissive = new Color3(b.r * 0.14, b.g * 0.14, b.b * 0.14);
      this.blueTracerMat.emissiveColor = new Color3(
        b.r * 1.45 + 0.2,
        b.g * 1.45 + 0.2,
        b.b * 1.45 + 0.2
      );
    } catch {
      // Keep default blue
    }
    try {
      const r = Color3.FromHexString(redHex);
      this.redEmissive = new Color3(r.r * 0.14, r.g * 0.14, r.b * 0.14);
      this.redTracerMat.emissiveColor = new Color3(
        r.r * 1.45 + 0.2,
        r.g * 1.45 + 0.2,
        r.b * 1.45 + 0.2
      );
    } catch {
      // Keep default red
    }

    if (this.bluePalette) {
      updateOperatorPaletteTeamColor(this.bluePalette, this.blueHex);
    }
    if (this.redPalette) {
      updateOperatorPaletteTeamColor(this.redPalette, this.redHex);
    }
    for (const bot of this.bots) {
      this.restoreBotColors(bot);
    }
  }

  public setGraphicsQuality(quality: GraphicsQuality): void {
    const budget = getVfxQualityBudget(quality);
    this.tracerPool.setMaxActive(budget.maxTracers);
  }

  public setGameMode(mode: GameMode): void {
    this.gameMode = mode;
  }

  public setSmokeClouds(
    clouds: ReadonlyArray<{ x: number; y: number; z: number; radius: number }>
  ): void {
    this.smokeClouds = clouds.map((c) => ({ x: c.x, y: c.y, z: c.z, radius: c.radius }));
  }

  public resetBotsForNewRound(): void {
    this.smokeClouds = [];
    for (const bot of this.bots) bot.isAlive = false;
    for (const bot of this.bots) {
      this.respawnBot(bot);
    }
  }

  public spawnBotsForMatch(
    mapDef: MapDefinition,
    blueBots: MatchParticipant[],
    redBots: MatchParticipant[]
  ): void {
    this.clearBots();
    this.mapDef = mapDef;
    this.playerCollider = this.callbacks.getPlayerTarget().collider;
    // Collision meshes are static until map swap. Ignore actors and visual dressing.
    for (const mesh of this.scene.meshes) {
      if (!this.collisionPickPredicate(mesh)) continue;
      mesh.computeWorldMatrix(true);
      const { minimumWorld: min, maximumWorld: max } = mesh.getBoundingInfo().boundingBox;
      this.walls.push({ minX: min.x, minY: min.y, minZ: min.z, maxX: max.x, maxY: max.y, maxZ: max.z });
    }
    if (blueBots.length || redBots.length) this.lanes = new LaneRoutes(this.walls, 27.2);
    this.ensureOperatorPalettes();

    const weapons = ['AK-47 Heavy Rifle', 'Vector-9 SMG', 'M870 Combat Shotgun', 'AWP-50 Sniper'];
    const localTeam = this.match.getLocalTeam();
    const blue = mapDef.blueSpawns.slice(localTeam === 'blue' ? 1 : 0);
    const red = mapDef.redSpawns.slice(localTeam === 'red' ? 1 : 0);
    const place = (bots: MatchParticipant[], starts: Vector3[]) => {
      // Reserve the local player's first slot. The sixth player on a side
      // uses the same clear back line as the respawn selector.
      const slots = [...starts, ...starts.map(backLineSpawn)];
      bots.forEach((p, i) => {
        const spawn = slots[i];
        const yaw = this.gameMode === 'ffa'
          ? Math.atan2(-spawn.x, -spawn.z)
          : p.team === 'blue' ? 0 : Math.PI;
        this.createBotAgent(p.id, p.name, p.team, weapons[i % weapons.length], spawn, yaw);
      });
    };
    place(blueBots, blue);
    place(redBots, this.gameMode === 'ffa' ? [...blue, ...red] : red);
  }

  private ensureOperatorPalettes(): void {
    if (!this.bluePalette) {
      this.bluePalette = createOperatorPalette(this.scene, 'blue', 'botBluePal');
      updateOperatorPaletteTeamColor(this.bluePalette, this.blueHex);
    }
    if (!this.redPalette) {
      this.redPalette = createOperatorPalette(this.scene, 'red', 'botRedPal');
      updateOperatorPaletteTeamColor(this.redPalette, this.redHex);
    }
  }

  private disposeRay(ray: Ray): void {
    const disposable = ray as Ray & { dispose?: () => void };
    disposable.dispose?.();
    ray.origin.set(0, 0, 0);
    ray.direction.set(0, 0, 1);
    ray.length = 0;
  }

  public clearBots(): void {
    this.tracerPool.clear();
    this.walls.length = 0;
    this.lanes = undefined;
    this.smokeClouds.length = 0;
    this.playerCollider = null;

    for (const bot of this.bots) {
      this.disposeRay(bot.obstacleRay);
      this.disposeRay(bot.groundRay);
      this.disposeRay(bot.losRay);
      this.disposeRay(bot.shotRay);
      bot.bodyMat.dispose();
      bot.headMat.dispose();
      bot.root.dispose();
    }
    this.bots = [];

    for (const ray of this.botRays) {
      this.disposeRay(ray);
    }
    this.botRays = [];

    for (const m of this.sharedMaterials) {
      m.dispose();
    }
    this.sharedMaterials = [];

    this.bluePalette?.dispose();
    this.bluePalette = null;
    this.redPalette?.dispose();
    this.redPalette = null;
  }

  public getRadarActors(): {
    id: string;
    name: string;
    x: number;
    z: number;
    yawRad: number;
    team: TeamId;
    isAlive: boolean;
  }[] {
    return this.bots.map((b) => ({
      id: b.id,
      name: b.name,
      x: b.root.position.x,
      z: b.root.position.z,
      yawRad: b.yaw,
      team: b.team,
      isAlive: b.isAlive,
    }));
  }

  public getBotTargetPosition(
    botId: string
  ): { x: number; y: number; z: number; isAlive: boolean } | null {
    const bot = this.bots.find((b) => b.id === botId);
    if (!bot) return null;
    return {
      x: bot.root.position.x,
      y: bot.root.position.y,
      z: bot.root.position.z,
      isAlive: bot.isAlive,
    };
  }

  public getActorSnapshot(actorId: string): {
    id: string;
    name: string;
    team: TeamId;
    characterId: CharacterId;
    weaponId: WeaponId;
    x: number;
    y: number;
    z: number;
    yaw: number;
  } | null {
    const bot = this.bots.find((b) => b.id === actorId);
    if (!bot) return null;
    const weaponId = this.mapWeaponNameToId(bot.weaponName);
    return {
      id: bot.id,
      name: bot.name,
      team: bot.team,
      characterId: getCharacterForWeaponId(weaponId),
      weaponId,
      x: bot.root.position.x,
      y: bot.root.position.y,
      z: bot.root.position.z,
      yaw: bot.yaw,
    };
  }

  public setBotsVisible(visible: boolean): void {
    for (const bot of this.bots) {
      bot.root.setEnabled(visible);
    }
  }

  public applyAirstrikeDamage(
    impactPos: Vector3,
    radius: number,
    maxDamage: number,
    onKill: (info: { victimId: string; victimName: string; distanceMeters: number }) => void
  ): number {
    return this.applyExplosiveDamage(
      impactPos,
      radius,
      maxDamage,
      'Precision Barrage',
      onKill
    );
  }

  public applyExplosiveDamage(
    impactPos: Vector3,
    radius: number,
    maxDamage: number,
    weaponName: string,
    onKill: (info: { victimId: string; victimName: string; distanceMeters: number }) => void
  ): number {
    let hits = 0;
    for (const bot of this.bots) {
      if (!bot.isAlive) continue;
      if (!this.match.isHostile('player', bot.id, this.match.allowsFriendlyFire())) {
        continue;
      }
      const dist = Vector3.Distance(
        new Vector3(bot.root.position.x, impactPos.y, bot.root.position.z),
        impactPos
      );
      if (dist > radius) continue;

      const falloff = 1 - (dist / radius) * 0.65;
      const dmg = Math.max(20, Math.round(maxDamage * falloff));
      const res = this.applyDamageToBot(
        bot.id,
        'body',
        dmg,
        1.0,
        'player',
        weaponName,
        Math.round(dist * 10) / 10
      );
      if (res && res.damageApplied > 0) {
        hits += 1;
        if (res.killed && this.match.isHostile('player', bot.id)) {
          onKill({
            victimId: res.botId,
            victimName: res.botName,
            distanceMeters: res.distanceMeters,
          });
        }
      }
    }
    return hits;
  }

  public applyTacticalDisruption(
    center: Vector3,
    radius: number,
    effect: 'flash' | 'stun',
    durationSec: number
  ): number {
    let affected = 0;
    for (const bot of this.bots) {
      if (!bot.isAlive) continue;
      if (!this.match.isHostile('player', bot.id, this.match.allowsFriendlyFire())) {
        continue;
      }
      const dist = Vector3.Distance(
        new Vector3(bot.root.position.x, center.y, bot.root.position.z),
        center
      );
      if (dist > radius) continue;

      const strength = Math.max(0.45, 1 - (dist / radius) * 0.55);
      const effectiveDur = durationSec * strength;
      if (effect === 'flash') {
        bot.blindTimer = Math.max(bot.blindTimer, effectiveDur);
        bot.targetEnemyId = null;
        bot.targetEnemyPos = null;
        bot.hitFlashTimer = 0.25;
        bot.headMat.emissiveColor = new Color3(0.95, 1.35, 1.85);
      } else {
        bot.slowTimer = Math.max(bot.slowTimer, effectiveDur);
        bot.hitFlashTimer = 0.22;
        bot.bodyMat.emissiveColor = new Color3(0.15, 0.95, 0.65);
      }
      affected += 1;
    }
    return affected;
  }

  public getLivingEnemyPositions(forTeam: TeamId, excludeBotId?: string): Vector3[] {
    const out: Vector3[] = [];
    for (const bot of this.bots) {
      if (!bot.isAlive || bot.id === excludeBotId) continue;
      if (
        isHostile(
          this.gameMode,
          { id: excludeBotId ?? 'player', team: forTeam },
          { id: bot.id, team: bot.team }
        )
      ) {
        out.push(bot.root.position.clone());
      }
    }
    if ((forTeam !== this.match.getLocalTeam() || this.gameMode === 'ffa') && excludeBotId !== 'player') {
      const p = this.callbacks.getPlayerTarget();
      if (p.isAlive) out.push(p.position.clone());
    }
    return out;
  }

  public pickBestSpawn(team: TeamId, excludeActorId?: string): Vector3 {
    if (!this.mapDef) return new Vector3(0, 1, 0);
    const candidates =
      this.gameMode === 'ffa'
        ? [...this.mapDef.blueSpawns, ...this.mapDef.redSpawns]
        : team === 'blue'
          ? this.mapDef.blueSpawns
          : this.mapDef.redSpawns;
    const enemies = this.getLivingEnemyPositions(team, excludeActorId);

    const occupied = this.bots.filter(b => b.id !== excludeActorId && b.isAlive).map(b => b.root.position);
    const player = this.callbacks.getPlayerTarget();
    if (excludeActorId !== 'player' && player.isAlive) occupied.push(player.position);
    const slots = [...candidates];
    if (occupied.length >= candidates.length) {
      slots.push(...candidates.map(backLineSpawn));
    }
    let bestSpawn = slots[0];
    let bestScore = -Infinity;
    for (const spawn of slots) {
      const spacing = Math.min(...occupied.map(p => Math.hypot(p.x - spawn.x, p.z - spawn.z)));
      const safety = Math.min(80, ...enemies.map(e => Math.hypot(e.x - spawn.x, e.z - spawn.z)));
      const score = spacing < 1.6 ? spacing - 100 : safety + Math.random() * 0.1;
      if (score > bestScore) {
        bestScore = score;
        bestSpawn = spawn;
      }
    }
    return bestSpawn.clone();
  }

  public applyDamageToBot(
    botId: string,
    zone: HitZone,
    baseDamage: number,
    headshotMultiplier: number,
    attackerId: string,
    weaponName: string,
    distanceMeters: number
  ): BotDamageResult | null {
    const bot = this.bots.find((b) => b.id === botId);
    if (!bot || !bot.isAlive) return null;

    if (bot.spawnProtection > 0) {
      return {
        botId: bot.id,
        botName: bot.name,
        team: bot.team,
        zone,
        damageApplied: 0,
        killed: false,
        distanceMeters,
      };
    }

    const damageApplied = Math.round(baseDamage * (zone === 'head' ? headshotMultiplier : 1));
    bot.hp = Math.max(0, bot.hp - damageApplied);
    if (bot.hp > 0 && damageApplied > 0) {
      const attacker = this.bots.find(other => other.id === attackerId);
      const player = this.callbacks.getPlayerTarget();
      const source = attacker?.root.position ?? (attackerId === player.id ? player.eyePosition : null);
      if (source && (this.gameMode === 'ffa' || (attacker?.team ?? this.match.getLocalTeam()) !== bot.team)) {
        bot.tactics.remember(source, true, attacker ? 1.35 : 0);
      }
    }
    bot.hitFlashTimer = 0.1;
    bot.bodyMat.emissiveColor = new Color3(0.9, 0.42, 0.18);
    bot.headMat.emissiveColor = new Color3(1.1, 0.35, 0.22);

    let killed = false;
    if (bot.hp <= 0) {
      killed = true;
      bot.isAlive = false;
      this.resetTactics(bot);
      bot.respawnTimer = RESPAWN_DELAY_SEC;
      bot.deathRollDir = Math.random() > 0.5 ? 1 : -1;
      bot.headMesh.isPickable = false;
      bot.bodyMesh.isPickable = false;
      this.match.recordKill(attackerId, bot.id, weaponName, zone === 'head', distanceMeters);
      this.callbacks.onKillRecorded?.({
        killerId: attackerId,
        victimId: bot.id,
        weaponName,
        headshot: zone === 'head',
        distanceMeters,
        victimPos: {
          x: bot.root.position.x,
          y: bot.root.position.y,
          z: bot.root.position.z,
        },
        victimYaw: bot.yaw,
      });
    }

    return {
      botId: bot.id,
      botName: bot.name,
      team: bot.team,
      zone,
      damageApplied,
      killed,
      distanceMeters,
    };
  }

  public update(dt: number): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const clampedDt = Math.min(dt, 0.05);
    this.tracerPool.update(clampedDt);

    if (this.match.getPhase() !== 'playing') return;

    for (const bot of this.bots) {
      if (bot.muzzleFlashTimer > 0) {
        bot.muzzleFlashTimer = Math.max(0, bot.muzzleFlashTimer - clampedDt);
        if (bot.muzzleFlashTimer === 0) {
          bot.muzzleFlash.isVisible = false;
        }
      }

      if (bot.hitFlashTimer > 0) {
        bot.hitFlashTimer = Math.max(0, bot.hitFlashTimer - clampedDt);
        if (bot.hitFlashTimer === 0) {
          this.restoreBotColors(bot);
        }
      }

      if (!bot.isAlive) {
        bot.pivot.rotation.x = Math.min(Math.PI * 0.47, bot.pivot.rotation.x + clampedDt * 8.5);
        bot.pivot.rotation.z = this.lerp(bot.pivot.rotation.z, bot.deathRollDir * 0.26, clampedDt * 8);
        bot.pivot.position.y = Math.max(-0.08, bot.pivot.position.y - clampedDt * 0.6);
        bot.legLPivot.rotation.x = this.lerp(bot.legLPivot.rotation.x, -0.35, clampedDt * 10);
        bot.legRPivot.rotation.x = this.lerp(bot.legRPivot.rotation.x, 0.28, clampedDt * 10);
        if (this.gameMode === 'bomb') {
          this.match.setParticipantAlive(bot.id, false, 0);
          continue;
        }
        bot.respawnTimer -= clampedDt;
        this.match.setParticipantAlive(bot.id, false, Math.max(0, bot.respawnTimer));
        if (bot.respawnTimer <= 0) {
          this.respawnBot(bot);
        }
        continue;
      }

      if (bot.spawnProtection > 0) {
        bot.spawnProtection = Math.max(0, bot.spawnProtection - clampedDt);
      }
      if (bot.blindTimer > 0) {
        bot.blindTimer = Math.max(0, bot.blindTimer - clampedDt);
      }
      if (bot.slowTimer > 0) {
        bot.slowTimer = Math.max(0, bot.slowTimer - clampedDt);
      }

      bot.prevPos.copyFrom(bot.root.position);
      this.updateBotAI(bot, clampedDt);
      this.animateBotLocomotion(bot, clampedDt);
    }
  }

  private animateBotLocomotion(bot: BotAgent, dt: number): void {
    const dx = bot.root.position.x - bot.prevPos.x;
    const dz = bot.root.position.z - bot.prevPos.z;
    const moveSpeed = Math.hypot(dx, dz) / Math.max(0.001, dt);

    if (moveSpeed > 0.35) {
      bot.walkPhase += dt * Math.min(14, moveSpeed * 2.15);
      const swing = Math.sin(bot.walkPhase) * Math.min(0.62, moveSpeed * 0.12);
      bot.legLPivot.rotation.x = swing;
      bot.legRPivot.rotation.x = -swing;
      bot.upperBodyPivot.position.y = 0.8 + Math.abs(Math.cos(bot.walkPhase)) * 0.032;
    } else {
      const settle = 1 - Math.exp(-12 * dt);
      bot.legLPivot.rotation.x += (0 - bot.legLPivot.rotation.x) * settle;
      bot.legRPivot.rotation.x += (0 - bot.legRPivot.rotation.x) * settle;
      bot.upperBodyPivot.position.y += (0.8 - bot.upperBodyPivot.position.y) * settle;
    }

    let desiredPitch = 0;
    if (bot.targetEnemyPos) {
      const flatDist = Math.max(
        0.5,
        Math.hypot(bot.targetEnemyPos.x - bot.root.position.x, bot.targetEnemyPos.z - bot.root.position.z)
      );
      const dy = bot.targetEnemyPos.y - (bot.root.position.y + 1.45);
      desiredPitch = Math.max(-0.55, Math.min(0.55, -Math.atan2(dy, flatDist)));
    }
    bot.aimPitch += (desiredPitch - bot.aimPitch) * (1 - Math.exp(-10 * dt));
    bot.upperBodyPivot.rotation.x = bot.aimPitch;
  }

  private chooseLane(bot: BotAgent, objective?: Point): void {
    bot.route = undefined;
    const points = this.mapDef?.waypoints;
    if (!points?.length) return;
    const index = bot.tactics.laneIndex(bot.root.position, points, this.walls, objective);
    if (index >= 0) bot.currentWaypoint.copyFrom(points[index]);
  }

  private updateBotAI(bot: BotAgent, dt: number): void {
    const pos = bot.root.position;
    const speedScale = bot.blindTimer > 0 ? 0.35 : bot.slowTimer > 0 ? 0.48 : 1.0;
    if (bot.reload > 0) {
      bot.reload = Math.max(0, bot.reload - dt);
      if (!bot.reload) bot.rounds = bot.weapon.magSize;
    }
    if (bot.blindTimer > 0) {
      if (this.gameMode === 'bomb') this.match.cancelBombInteraction(bot.id);
      bot.targetEnemyId = null;
      bot.targetEnemyPos = null;
      bot.movementScratch.set(
        Math.cos(bot.yaw) * bot.strafeDir * BOT_STRAFE_SPEED * speedScale,
        0,
        -Math.sin(bot.yaw) * bot.strafeDir * BOT_STRAFE_SPEED * speedScale
      );
      this.moveBotWithAvoidance(bot, bot.movementScratch, dt);
      return;
    }

    let urgent: Point | undefined;
    let support: Point | undefined;
    if (this.gameMode === 'bomb') {
      const bomb = this.match.getBombState();
      if (!bomb || bomb.phase === 'round_end') return;
      const planted = bomb.phase === 'planted';
      const carrier = bomb.carrierId;
      if (planted) {
        support = { x: bomb.plantX, z: bomb.plantZ };
        if (bot.team === 'red') {
          let defuser = bomb.actionPlayerId;
          if (!defuser) {
            let closest = Infinity;
            for (const other of this.bots) {
              if (!other.isAlive || other.team !== 'red') continue;
              const d = Math.hypot(other.root.position.x - bomb.plantX, other.root.position.z - bomb.plantZ);
              if (d < closest) { closest = d; defuser = other.id; }
            }
          }
          if (bot.id === defuser) urgent = support;
        }
      } else {
        const sites = this.mapDef!.bombSites;
        const lane = bot.team === 'blue' && carrier ? carrier.charCodeAt(carrier.length - 1) : bot.tactics.slot;
        support = sites[lane % sites.length]?.position;
        if (bot.id === carrier) urgent = support;
      }
      if (urgent && (planted ? this.match.isWithinPlantedBomb(pos.x, pos.z)
        : this.match.getBombPlantSiteForPos(pos.x, pos.z))) {
        this.match.updateBombInteraction({
          id: bot.id, team: bot.team, x: pos.x, y: pos.y, z: pos.z, isAlive: bot.isAlive,
        }, true, dt);
        return;
      }
      this.match.cancelBombInteraction(bot.id);
      const assignment = planted ? 'retake' : 'guard-' + carrier;
      if (bot.objective !== assignment) {
        bot.objective = assignment;
        this.chooseLane(bot, support);
      }
    }

    bot.losScanTimer -= dt;
    if (bot.losScanTimer <= 0) {
      bot.losScanTimer = 0.14 + Math.random() * 0.06;
      this.scanForEnemy(bot);
    }
    const target = bot.targetEnemyPos;
    if (target && this.smokeClouds.length && smokeBetween(this.smokeClouds, 1.1,
      pos.x, pos.y + 1.55, pos.z, target.x, target.y, target.z)) {
      bot.targetEnemyId = null;
      bot.targetEnemyPos = null;
    }
    const visible = !!bot.targetEnemyPos && !bot.lostSightTimer;
    const destination = urgent ?? bot.currentWaypoint;
    if (urgent || (!bot.targetEnemyId && !bot.tactics.target)) {
      if (!bot.route || bot.route.x !== destination.x || bot.route.z !== destination.z) {
        bot.route = { x: destination.x, z: destination.z, steps: this.lanes?.path(pos, destination) ?? [] };
      }
      const next = bot.route.steps[0];
      if (next && Math.hypot(next.x - pos.x, next.z - pos.z) <= 0.05) bot.route.steps.shift();
    } else bot.route = undefined;
    const waypoint = bot.route?.steps[0] ?? destination;
    const move = bot.tactics.update(dt, pos, waypoint, this.walls, this.smokeClouds,
      bot.hp, bot.reload, visible, !!urgent);
    if (urgent || move) {
      if (move) bot.route = undefined;
      const goal = move ?? waypoint;
      const dx = goal.x - pos.x, dz = goal.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.05 && move?.kind !== 'hold') {
        const speed = Math.min(BOT_MOVE_SPEED * speedScale, d / dt);
        bot.movementScratch.set(dx * speed / d, 0, dz * speed / d);
        this.moveBotWithAvoidance(bot, bot.movementScratch, dt, !!move || !!bot.route?.steps.length, !!urgent);
        if (!visible) {
          bot.yaw = this.lerpAngle(bot.yaw, Math.atan2(dx, dz), 1 - Math.exp(-7 * dt));
          bot.root.rotation.y = bot.yaw;
        }
      } else if (!visible && bot.tactics.lastThreatPos) {
        const threat = bot.tactics.lastThreatPos;
        bot.yaw = this.lerpAngle(bot.yaw, Math.atan2(threat.x - pos.x, threat.z - pos.z), 1 - Math.exp(-7 * dt));
        bot.root.rotation.y = bot.yaw;
      }
    }

    bot.strafeSwitchTimer -= dt;
    if (bot.strafeSwitchTimer <= 0) {
      bot.strafeSwitchTimer = 0.9 + Math.random() * 1.1;
      bot.strafeDir = Math.random() > 0.5 ? 1 : -1;
    }

    if (bot.targetEnemyId && bot.targetEnemyPos) {
      if (bot.lostSightTimer > 0) {
        bot.lostSightTimer -= dt;
        if (bot.lostSightTimer <= 0) {
          bot.targetEnemyId = null;
          bot.targetEnemyPos = null;
        }
        return;
      }
      const toEnemyX = bot.targetEnemyPos.x - pos.x;
      const toEnemyZ = bot.targetEnemyPos.z - pos.z;
      const dist = Math.hypot(toEnemyX, toEnemyZ);
      const desiredYaw = Math.atan2(toEnemyX, toEnemyZ);
      bot.yaw = this.lerpAngle(bot.yaw, desiredYaw, 1 - Math.exp(-10 * dt));
      bot.root.rotation.y = bot.yaw;

      if (!urgent && !move) {
        bot.rightScratch.set(Math.cos(bot.yaw), 0, -Math.sin(bot.yaw));
        bot.forwardScratch.set(Math.sin(bot.yaw), 0, Math.cos(bot.yaw));
        const advance = bot.hp < 40 || dist < 6.5 ? -2.6 : dist > 22 ? 2.8 : 0;
        bot.movementScratch.set(
          (bot.rightScratch.x * bot.strafeDir * BOT_STRAFE_SPEED + bot.forwardScratch.x * advance) * speedScale,
          0,
          (bot.rightScratch.z * bot.strafeDir * BOT_STRAFE_SPEED + bot.forwardScratch.z * advance) * speedScale
        );
        this.moveBotWithAvoidance(bot, bot.movementScratch, dt);
      }

      if (bot.reload > 0) return;
      if (bot.reactionTimer > 0) {
        bot.reactionTimer -= dt;
      } else if (bot.burstPauseTimer > 0) {
        bot.burstPauseTimer -= dt;
        if (bot.burstPauseTimer <= 0) {
          bot.burstShotsLeft = 3 + Math.floor(Math.random() * 3);
        }
      } else {
        bot.fireCooldown -= dt * (bot.slowTimer > 0 ? 0.65 : 1.0);
        if (bot.fireCooldown <= 0 && bot.burstShotsLeft > 0) {
          bot.fireCooldown = 0.15;
          if (!this.fireBotShot(bot, bot.targetEnemyPos)) return;
          if (--bot.rounds === 0) bot.reload = bot.weapon.reloadTimeSec;
          bot.burstShotsLeft -= 1;
          if (bot.burstShotsLeft <= 0) bot.burstPauseTimer = 0.42 + Math.random() * 0.35;
        }
      }
      return;
    }
    if (move || urgent) return;
    const dx = waypoint.x - pos.x, dz = waypoint.z - pos.z;
    const distance = Math.hypot(dx, dz);
    if (distance <= 0.05 || (waypoint === destination && distance < 1.35)) {
      this.chooseLane(bot, support);
      return;
    }
    bot.yaw = this.lerpAngle(bot.yaw, Math.atan2(dx, dz), 1 - Math.exp(-7 * dt));
    bot.root.rotation.y = bot.yaw;
    const scale = Math.min(BOT_MOVE_SPEED * speedScale / distance, 1 / dt);
    bot.movementScratch.set(dx * scale, 0, dz * scale);
    this.moveBotWithAvoidance(bot, bot.movementScratch, dt, !!bot.route?.steps.length);

    // Net progress catches alternating left/right steps as well as stationary bots.
    bot.stuckTimer += dt;
    if (bot.stuckTimer >= 0.85) {
      if (Vector3.DistanceSquared(pos, bot.progressOrigin) < 0.35) {
        bot.tactics.recover(pos, bot.currentWaypoint, this.walls, this.smokeClouds);
        this.chooseLane(bot, support);
      }
      bot.progressOrigin.copyFrom(pos);
      bot.stuckTimer = 0;
    }
  }

  private moveBotWithAvoidance(bot: BotAgent, desiredVel: Vector3, dt: number, direct = false, urgent = false): boolean {
    const speed = Math.hypot(desiredVel.x, desiredVel.z);
    if (!Number.isFinite(speed) || speed < 0.05) return false;

    bot.directionScratch.set(desiredVel.x / speed, 0, desiredVel.z / speed);
    bot.probeOriginScratch.set(bot.root.position.x, bot.root.position.y + 0.85, bot.root.position.z);

    bot.moveDirectionScratch.copyFrom(bot.directionScratch);
    if (!direct && this.isObstacleAhead(bot, bot.moveDirectionScratch, 1.25)) {
      bot.leftScratch.set(-bot.directionScratch.z, 0, bot.directionScratch.x);
      bot.rightScratch.set(bot.directionScratch.z, 0, -bot.directionScratch.x);
      if (!this.isObstacleAhead(bot, bot.leftScratch, 1.35)) {
        bot.moveDirectionScratch.copyFrom(bot.leftScratch);
      } else if (!this.isObstacleAhead(bot, bot.rightScratch, 1.35)) {
        bot.moveDirectionScratch.copyFrom(bot.rightScratch);
      } else {
        return false;
      }
    }

    const nextX = Math.max(-27.2, Math.min(27.2, bot.root.position.x + bot.moveDirectionScratch.x * speed * dt));
    const nextZ = Math.max(-27.2, Math.min(27.2, bot.root.position.z + bot.moveDirectionScratch.z * speed * dt));
    const next = bot.probeOriginScratch.set(nextX, bot.root.position.y, nextZ);
    if (!walkClear(bot.root.position, next, this.walls, 27.2)
      || (!urgent && this.smokeClouds.length && !smokeSafe(bot.root.position, next, this.smokeClouds))) return false;
    const groundY = this.sampleGroundY(bot, nextX, bot.root.position.y + 1.35, nextZ);
    if (groundY !== null && groundY - bot.root.position.y <= 0.9) {
      bot.root.position.y += (groundY - bot.root.position.y) * Math.min(1, dt * 14);
    }
    bot.root.position.x = nextX;
    bot.root.position.z = nextZ;
    return true;
  }

  private isObstacleAhead(bot: BotAgent, dir: Vector3, dist: number): boolean {
    bot.obstacleRay.origin.copyFrom(bot.probeOriginScratch);
    bot.obstacleRay.direction.copyFrom(dir);
    bot.obstacleRay.length = dist;
    const hit = this.scene.pickWithRay(
      bot.obstacleRay,
      this.collisionPickPredicate
    );
    return Boolean(hit?.hit);
  }

  private sampleGroundY(bot: BotAgent | null, x: number, fromY: number, z: number): number | null {
    const ray = bot?.groundRay ?? this.spawnGroundRay;
    ray.origin.set(x, fromY, z);
    const hit = this.scene.pickWithRay(
      ray,
      this.collisionPickPredicate
    );
    return hit?.hit && hit.pickedPoint ? hit.pickedPoint.y : null;
  }

  private scanForEnemy(bot: BotAgent): void {
    const eyeOrigin = bot.eyeOriginScratch.set(
      bot.root.position.x,
      bot.root.position.y + 1.55,
      bot.root.position.z
    );
    let closestId: string | null = null;
    let closestDist = BOT_DETECT_RANGE;

    for (const other of this.bots) {
      if (
        !other.isAlive ||
        !isHostile(
          this.gameMode,
          { id: bot.id, team: bot.team },
          { id: other.id, team: other.team }
        )
      ) {
        continue;
      }
      const targetCenter = bot.scanTargetScratch.set(
        other.root.position.x,
        other.root.position.y + 1.25,
        other.root.position.z
      );
      const dist = Math.hypot(
        targetCenter.x - eyeOrigin.x,
        targetCenter.y - eyeOrigin.y,
        targetCenter.z - eyeOrigin.z
      );
      if (dist < closestDist && this.hasLineOfSight(bot, eyeOrigin, targetCenter, dist)) {
        closestDist = dist;
        closestId = other.id;
        if (!bot.targetEnemyPos) bot.targetEnemyPos = new Vector3();
        bot.targetEnemyPos.copyFrom(targetCenter);
      }
    }

    if (this.gameMode === 'ffa' || bot.team !== this.match.getLocalTeam()) {
      const player = this.callbacks.getPlayerTarget();
      if (player.isAlive) {
        const playerChest = bot.scanTargetScratch.set(
          player.eyePosition.x,
          player.eyePosition.y - 0.25,
          player.eyePosition.z
        );
        const dist = Math.hypot(
          playerChest.x - eyeOrigin.x,
          playerChest.y - eyeOrigin.y,
          playerChest.z - eyeOrigin.z
        );
        if (dist < closestDist && this.hasLineOfSight(bot, eyeOrigin, playerChest, dist)) {
          closestId = player.id;
          if (!bot.targetEnemyPos) bot.targetEnemyPos = new Vector3();
          bot.targetEnemyPos.copyFrom(playerChest);
        }
      }
    }

    if (closestId) {
      if (bot.targetEnemyPos) bot.tactics.remember(bot.targetEnemyPos);
      if (closestId !== bot.targetEnemyId) {
        // New target acquired — distance-scaled reaction delay
        const reactionBase = 0.22 + Math.random() * 0.14; // 0.22-0.36s
        const distReaction = Math.min(0.2, closestDist * 0.004); // slower reaction at range
        bot.reactionTimer = reactionBase + distReaction;
        bot.burstShotsLeft = 3 + Math.floor(Math.random() * 3);
        bot.burstPauseTimer = 0;
      }
      bot.targetEnemyId = closestId;
      bot.lostSightTimer = 0; // reset — we can see them
    } else if (bot.targetEnemyId) {
      // Had a target but lost LOS this scan — start countdown
      if (bot.lostSightTimer <= 0) {
        bot.lostSightTimer = 0.4 + Math.random() * 0.2;
      }
      // Don't clear target here; updateBotAI drains lostSightTimer and clears
    }
  }

  private hasLineOfSight(bot: BotAgent, from: Vector3, to: Vector3, dist: number): boolean {
    if (dist <= 1e-4) {
      return true;
    }
    if (this.smokeClouds.length && smokeBetween(this.smokeClouds, 1.1,
      from.x, from.y, from.z, to.x, to.y, to.z)) return false;

    bot.losDirectionScratch.set(to.x - from.x, to.y - from.y, to.z - from.z).normalize();
    bot.losRay.origin.copyFrom(from);
    bot.losRay.direction.copyFrom(bot.losDirectionScratch);
    bot.losRay.length = Math.max(0.1, dist - 0.35);
    const hit = this.scene.pickWithRay(
      bot.losRay,
      this.collisionPickPredicate
    );
    return !hit?.hit;
  }

  private fireBotShot(bot: BotAgent, targetPos: Vector3): boolean {
    const eyeOrigin = bot.shotOriginScratch.set(
      bot.root.position.x,
      bot.root.position.y + 1.48,
      bot.root.position.z
    );
    const toTargetX = targetPos.x - eyeOrigin.x;
    const toTargetY = targetPos.y - eyeOrigin.y;
    const toTargetZ = targetPos.z - eyeOrigin.z;
    const dist = Math.hypot(toTargetX, toTargetY, toTargetZ);
    if (!this.hasLineOfSight(bot, eyeOrigin, targetPos, dist)) return false;
    const direction = bot.shotDirectionScratch;
    if (dist > 1e-4) {
      const invDist = 1 / dist;
      direction.set(toTargetX * invDist, toTargetY * invDist, toTargetZ * invDist);
    } else {
      direction.set(Math.sin(bot.yaw), 0, Math.cos(bot.yaw));
    }

    // Distance-dependent spread: tight at close range, wider at long range
    const distFactor = Math.max(0, Math.min(1, (dist - 5) / 30)); // 0 at ≤5m, 1 at ≥35m
    const spread = 0.035 + distFactor * 0.050; // 0.035 close → 0.085 far
    direction.set(
      direction.x + (Math.random() - 0.5) * spread,
      direction.y + (Math.random() - 0.5) * spread * 0.75,
      direction.z + (Math.random() - 0.5) * spread
    ).normalize();

    const player = this.callbacks.getPlayerTarget();
    bot.shotRay.origin.copyFrom(eyeOrigin);
    bot.shotRay.direction.copyFrom(direction);
    bot.shotRay.length = 90;

    const prevPickable = player.collider.isPickable;
    player.collider.isPickable = player.isAlive && (this.gameMode === 'ffa' || bot.team !== this.match.getLocalTeam());

    let pick;
    try {
      pick = this.scene.pickWithRay(bot.shotRay, (mesh) => {
        if (!mesh.isPickable || !mesh.isEnabled()) return false;
        const meta = mesh.metadata as { isBot?: boolean; botId?: string; team?: TeamId } | undefined;
        if (meta?.isBot) {
          return isHostile(
            this.gameMode,
            { id: bot.id, team: bot.team },
            { id: meta.botId ?? '', team: meta.team ?? 'red' }
          );
        }
        return true;
      });
    } finally {
      player.collider.isPickable = prevPickable;
    }

    const muzzleWorld = bot.muzzlePoint.getAbsolutePosition();
    const endPoint = bot.shotTargetScratch;
    if (pick?.hit && pick.pickedPoint) {
      endPoint.copyFrom(pick.pickedPoint);
    } else {
      endPoint.set(
        eyeOrigin.x + direction.x * 70,
        eyeOrigin.y + direction.y * 70,
        eyeOrigin.z + direction.z * 70
      );
    }
    if (this.smokeClouds.length && (smokeBetween(this.smokeClouds, 1.1, eyeOrigin.x, eyeOrigin.y,
      eyeOrigin.z, endPoint.x, endPoint.y, endPoint.z) || smokeBetween(this.smokeClouds, 1.1,
      muzzleWorld.x, muzzleWorld.y, muzzleWorld.z, endPoint.x, endPoint.y, endPoint.z))) return false;
    bot.muzzleFlash.isVisible = true;
    bot.muzzleFlash.rotation.z = Math.random() * Math.PI * 2;
    const flashScale = 0.8 + Math.random() * 0.45;
    bot.muzzleFlash.scaling.setAll(flashScale);
    bot.muzzleFlashTimer = 0.045;
    this.spawnBotTracer(muzzleWorld, endPoint, bot.team);

    if (!pick?.hit || !pick.pickedMesh) return true;

    const hitDist = Math.round(pick.distance * 10) / 10;

    if (
      pick.pickedMesh === player.collider &&
      (this.gameMode === 'ffa' || bot.team !== this.match.getLocalTeam()) &&
      player.isAlive
    ) {
      const headshot = Math.random() < 0.14;
      const dmg = headshot ? Math.round(BOT_WEAPON_DAMAGE * 1.6) : BOT_WEAPON_DAMAGE;
      this.callbacks.onPlayerDamaged(
        dmg,
        bot.id,
        bot.name,
        bot.weaponName,
        headshot,
        hitDist,
        bot.root.position.clone(),
        bot.hp
      );
      return true;
    }

    const meta = pick.pickedMesh.metadata as
      | { isBot?: boolean; botId?: string; zone?: HitZone }
      | undefined;
    if (meta?.isBot && meta.botId && meta.zone) {
      this.applyDamageToBot(
        meta.botId,
        meta.zone,
        BOT_WEAPON_DAMAGE,
        1.75,
        bot.id,
        bot.weaponName,
        hitDist
      );
    }
    return true;
  }

  private spawnBotTracer(start: Vector3, end: Vector3, team: TeamId): void {
    this.tracerPool.spawn(
      start,
      end,
      team === 'blue' ? this.blueTracerMat : this.redTracerMat,
      {
        thickness: 0.018,
        duration: 0.058,
        maxLength: 24,
        startLead: 0.05,
      }
    );
  }

  private respawnBot(bot: BotAgent): void {
    const spawn = this.pickBestSpawn(bot.team, bot.id);
    const groundY = this.sampleGroundY(null, spawn.x, spawn.y + 1.0, spawn.z) ?? 0;
    bot.root.position.set(spawn.x, groundY, spawn.z);
    bot.prevPos.copyFrom(bot.root.position);
    bot.pivot.rotation.set(0, 0, 0);
    bot.pivot.position.set(0, 0, 0);
    bot.legLPivot.rotation.x = 0;
    bot.legRPivot.rotation.x = 0;
    bot.upperBodyPivot.rotation.x = 0;
    bot.aimPitch = 0;
    bot.hp = bot.maxHp;
    bot.isAlive = true;
    bot.respawnTimer = 0;
    bot.spawnProtection = 1.25;
    bot.headMesh.isPickable = true;
    bot.bodyMesh.isPickable = true;
    bot.targetEnemyId = null;
    bot.targetEnemyPos = null;
    bot.lostSightTimer = 0;
    bot.stuckTimer = 0;
    bot.blindTimer = 0;
    bot.slowTimer = 0;
    this.resetTactics(bot);
    this.chooseLane(bot);
    this.restoreBotColors(bot);
    this.match.setParticipantAlive(bot.id, true, 0);
  }

  private resetTactics(bot: BotAgent): void {
    bot.tactics = new TacticalPlanner(bot.tactics.slot, this.gameMode === 'ffa', 27.2, 1.1, this.occluded);
    bot.objective = undefined;
    bot.route = undefined;
    bot.stuckTimer = 0;
    bot.progressOrigin.copyFrom(bot.root.position);
    bot.rounds = bot.weapon.magSize;
    bot.reload = 0;
    bot.targetEnemyId = null;
    bot.targetEnemyPos = null;
    bot.losScanTimer = 0;
  }

  private restoreBotColors(bot: BotAgent): void {
    const base = bot.team === 'blue' ? this.blueEmissive : this.redEmissive;
    bot.bodyMat.emissiveColor = base.clone();
    bot.headMat.emissiveColor = new Color3(base.r * 1.65, base.g * 1.65, base.b * 1.65);
  }

  private lerp(a: number, b: number, dtFactor: number): number {
    return a + (b - a) * Math.min(1, dtFactor);
  }

  private lerpAngle(a: number, b: number, t: number): number {
    let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    return a + diff * t;
  }

  private mapWeaponNameToId(weaponName: string): WeaponId {
    return resolveWeaponId(weaponName) ?? 'ak47';
  }

  private createBotAgent(
    id: string,
    name: string,
    team: TeamId,
    weaponName: string,
    spawnPos: Vector3,
    yaw: number
  ): void {
    this.ensureOperatorPalettes();
    const palette = (team === 'blue' ? this.bluePalette : this.redPalette)!;
    const weaponId = this.mapWeaponNameToId(weaponName);
    const characterId = getCharacterForWeaponId(weaponId);

    const rig = buildOperatorRig(this.scene, {
      id: `bot_${id}`,
      team,
      palette,
      characterId,
      initialWeaponId: weaponId,
      buildAllWeapons: false,
      isPickableHitboxes: true,
      hitboxMetadata: {
        isBot: true,
        botId: id,
        team,
      },
    });

    const groundY = this.sampleGroundY(null, spawnPos.x, spawnPos.y + 1.0, spawnPos.z) ?? 0;
    rig.root.position.set(spawnPos.x, groundY, spawnPos.z);
    rig.root.rotation.y = yaw;

    const slot = this.gameMode === 'ffa' ? this.bots.length : this.bots.filter(b => b.team === team).length;
    const weapon = WEAPONS[weaponId];
    const bot: BotAgent = {
      tactics: new TacticalPlanner(slot, this.gameMode === 'ffa', 27.2, 1.1, this.occluded),
      weapon,
      rounds: weapon.magSize,
      reload: 0,
      progressOrigin: rig.root.position.clone(),
      id,
      name,
      team,
      weaponName,
      root: rig.root,
      pivot: rig.pivot,
      upperBodyPivot: rig.upperBodyPivot,
      legLPivot: rig.legLPivot,
      legRPivot: rig.legRPivot,
      headMesh: rig.headMesh,
      bodyMesh: rig.bodyMesh,
      muzzlePoint: rig.muzzlePoint,
      muzzleFlash: rig.muzzleFlash,
      muzzleFlashTimer: 0,
      hp: 100,
      maxHp: 100,
      isAlive: true,
      respawnTimer: 0,
      spawnProtection: 1.0,
      yaw,
      aimPitch: 0,
      walkPhase: 0,
      prevPos: rig.root.position.clone(),
      movementScratch: new Vector3(),
      directionScratch: new Vector3(),
      moveDirectionScratch: new Vector3(),
      forwardScratch: new Vector3(),
      rightScratch: new Vector3(),
      leftScratch: new Vector3(),
      probeOriginScratch: new Vector3(),
      eyeOriginScratch: new Vector3(),
      scanTargetScratch: new Vector3(),
      losDirectionScratch: new Vector3(),
      shotOriginScratch: new Vector3(),
      shotDirectionScratch: new Vector3(),
      shotTargetScratch: new Vector3(),
      obstacleRay: new Ray(Vector3.Zero(), new Vector3(0, 0, 1), 1.25),
      groundRay: new Ray(Vector3.Zero(), new Vector3(0, -1, 0), 3),
      losRay: new Ray(Vector3.Zero(), new Vector3(0, 0, 1), BOT_DETECT_RANGE),
      shotRay: new Ray(Vector3.Zero(), new Vector3(0, 0, 1), 90),
      deathRollDir: 1,
      currentWaypoint: rig.root.position.clone(),
      strafeDir: Math.random() > 0.5 ? 1 : -1,
      strafeSwitchTimer: 1.0,
      losScanTimer: Math.random() * 0.14,
      lostSightTimer: 0,
      stuckTimer: 0,
      targetEnemyId: null,
      targetEnemyPos: null,
      reactionTimer: 0.3,
      burstShotsLeft: 4,
      fireCooldown: 0,
      burstPauseTimer: 0,
      hitFlashTimer: 0,
      blindTimer: 0,
      slowTimer: 0,
      bodyMat: rig.bodyMat,
      headMat: rig.headMat,
    };

    this.chooseLane(bot);
    this.botRays.push(bot.obstacleRay, bot.groundRay, bot.losRay, bot.shotRay);
    this.restoreBotColors(bot);
    this.bots.push(bot);
  }

  public dispose(): void {
    this.clearBots();
    this.disposeRay(this.spawnGroundRay);
    this.disposeRay(this.coverRay);
    this.tracerPool.dispose();
    this.blueTracerMat.dispose();
    this.redTracerMat.dispose();
  }
}
