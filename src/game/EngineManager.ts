import {
  AbstractMesh,
  Color3,
  Color4,
  Constants,
  DefaultRenderingPipeline,
  DirectionalLight,
  Engine,
  HemisphericLight,
  ImageProcessingConfiguration,
  Matrix,
  Mesh,
  MeshBuilder,
  PointLight,
  Ray,
  Scene,
  ShadowGenerator,
  StandardMaterial,
  TransformNode,
  Vector3,
  Viewport,
} from '@babylonjs/core';
import { BotManager } from '../bots/BotManager';
import { MAP_REGISTRY, MapManager } from '../maps/MapManager';
import { MapDefinition, MapId, TeamId } from '../maps/types';
import { MatchManager, RESPAWN_DELAY_SEC } from '../match/MatchManager';
import { RemotePlayerRenderer } from '../multiplayer/RemotePlayerRenderer';
import {
  ONLINE_COMBAT,
  onlineEquipment,
  type CombatHud,
  type AmmoUpdate,
  type GrenadeEvent,
  type ReloadIntent,
  type ThrowIntent,
  LobbyRoomSnapshot,
  NetworkDamagedEvent,
  NetworkHitConfirmEvent,
  NetworkKillFeedEvent,
  NetworkPingEvent,
  RemoteFireEvent,
} from '../multiplayer/types';
import { selectMatchMvp } from '../match/matchMachine';
import {
  addProgressionReward,
  getRankSummary,
  loadProgression,
} from '../settings/progressionStorage';
import { resolveSideColors } from '../settings/teamColorsConfig';
import { AudioEngine } from './AudioEngine';
import { resolveWeaponIdFromName } from './ammoDisplay';
import {
  HIGHLIGHT_DURATION_SEC,
  HIGHLIGHT_TIME_SCALE,
  computeHighlightPoseVectors,
  evaluateHighlightTimeline,
  resolveMvpHighlightClip,
} from './highlightReel';
import {
  GUN_LOCKED_WHILE_ALIVE_MESSAGE,
  applyCharacterSelection,
  applyGunSelection,
  applyTacticalEquipmentSelection,
  canSwitchGunImmediately,
  normalizeCharacterId,
  normalizeGunId,
  normalizeKnifeCharmId,
  normalizeTacticalEquipmentId,
  resolveAtomicRespawnLoadout,
  resolveRespawnTacticalEquipment,
} from './loadoutRules';
import {
  OperatorPalette,
  OperatorRig,
  buildOperatorRig,
  createOperatorPalette,
  updateOperatorPaletteTeamColor,
} from './OperatorMeshBuilder';
import { ModelAssetManager } from './ModelAssetManager';
import { TacticalEffectsManager, type SmokeCloudEffect } from './tacticalEffects';
import { PingSystem, resolvePingRaycast } from './PingSystem';
import { PlayerController } from './PlayerController';
import { ARENA_HALF_EXTENT } from './minimap';
import type { ChatChannel } from '../multiplayer/chat';
import {
  BOMB_DEFUSE_DURATION_SEC,
  BOMB_DETONATE_DURATION_SEC,
  BOMB_PLANT_DURATION_SEC,
  BOMB_SITE_RADIUS,
  FFA_RESPAWN_DELAY_SEC,
  GameMode,
  isHostile as checkActorsHostile,
  normalizeGameMode,
  quickMatchLimit,
  sortFfaParticipants,
} from './gameModeRules';
import {
  BombPhase,
  BombSiteHudMarker,
  BombStateSnapshot,
  CharacterId,
  DamageIndicator,
  GUN_IDS,
  GameSettings,
  GraphicsQuality,
  GunId,
  HighlightReelState,
  HudState,
  KillFeedEntry,
  KillHighlightClip,
  KillerBannerInfo,
  KillstreakBanner,
  KillstreakId,
  KillstreakSlotState,
  KnifeCharmId,
  MatchPhase,
  MatchSnapshot,
  MinimapActor,
  MinimapState,
  RadarBlip,
  ScorePopup,
  Stance,
  TACTICAL_EQUIPMENT,
  TacticalEquipmentId,
  WeaponId,
} from './types';
import { DEFAULT_KEYBINDINGS, formatKeyCode } from '../settings/keybindings';
import {
  BARRAGE_BLAST_RADIUS_METERS,
  BARRAGE_DAMAGE,
  DAMAGE_INDICATOR_DURATION_MS,
  ENGINE_INIT_FALLBACK_MS,
  FLASHBANG_BLIND_DECAY_PER_SEC,
  FRAG_GRENADE_DAMAGE,
  HUD_EMIT_INTERVAL_MS,
  KILLFEED_RETENTION_MS,
  KILLSTREAK_BANNER_DURATION_MS,
  KILLSTREAK_THRESHOLDS,
  KILL_BASE_POINTS,
  KILL_HEADSHOT_BONUS,
  KILL_STREAK_BONUS,
  KILL_STREAK_MIN_COUNT,
  LOW_HEALTH_HEARTBEAT_INTERVAL_SEC,
  LOW_HEALTH_THRESHOLD,
  MATCH_LOSS_XP_BONUS,
  MATCH_WIN_XP_BONUS,
  MOVE_SEND_INTERVAL_MS,
  OVERDRIVE_DURATION_SEC,
  OVERDRIVE_REGEN_PER_SEC,
  OVERDRIVE_RELOAD_SPEED_MULTIPLIER,
  OVERDRIVE_SPEED_MULTIPLIER,
  PLAYER_MAX_HEALTH,
  PLAYER_SPAWN_PROTECTION_SEC,
  PROXIMITY_REVEAL_METERS,
  RADAR_RANGE_METERS,
  SCORE_POPUP_DURATION_MS,
  UAV_DURATION_SEC,
  UAV_PULSE_INTERVAL_SEC,
} from '../shared/gameplayConstants';
import { WeaponSystem } from './WeaponSystem';

export interface InitProgressState {
  active: boolean;
  progress: number;
  stage: string;
}

export interface EngineCallbacks {
  onHudUpdate: (hud: CombatHud) => void;
  onContextLost: (lost: boolean) => void;
  onInitProgress?: (state: InitProgressState) => void;
  onMultiplayerReload?: (intent: ReloadIntent) => void;
  onMultiplayerThrow?: (intent: ThrowIntent) => void;
  onMultiplayerShot?: (payload: {
    sequence?: number;
    muzzleX: number;
    muzzleY: number;
    muzzleZ: number;
    endX: number;
    endY: number;
    endZ: number;
    weaponId: WeaponId;
    targetId?: string;
    zone?: 'head' | 'body';
    pellets?: Array<{
      endX: number;
      endY: number;
      endZ: number;
      targetId?: string;
      zone?: 'head' | 'body';
    }>;
  }) => void;
  onMultiplayerMove?: (
    x: number,
    y: number,
    z: number,
    rotY: number,
    pitch: number,
    weaponId: WeaponId,
    characterId: CharacterId,
    stance: Stance
  ) => void;
  onMultiplayerPing?: (payload: {
    id: string;
    kind: 'location' | 'enemy';
    x: number;
    y: number;
    z: number;
    targetId?: string;
  }) => void;
  onGunPersistedChange?: (gunId: GunId) => void;
  onChatOpenChange?: (open: boolean, channel: ChatChannel) => void;
  onMultiplayerBombInteract?: (holding: boolean) => void;
  onMultiplayerRespawnRequest?: (weaponId: GunId) => void;
}

const BARRAGE_SPHERE_COLOR = new Color3(2.2, 0.95, 0.25);
const BARRAGE_RING_COLOR = new Color3(1.8, 1.25, 0.6);
const FLASH_SPHERE_COLOR = new Color3(1.8, 2.2, 2.5);
const FLASH_RING_COLOR = new Color3(0.55, 0.85, 1.0);
const STUN_SPHERE_COLOR = new Color3(0.35, 1.85, 1.25);
const STUN_RING_COLOR = new Color3(0.2, 1.35, 0.9);
const HIGHLIGHT_X_AXIS = new Vector3(1, 0, 0);

// Cache solid map meshes once per match. Reuse a ray for admitted sounds.
export class SpatialAudioGeometry {
  private solids: AbstractMesh[] = [];
  private readonly ray = new Ray(Vector3.Zero(), Vector3.Zero());
  readonly eye = Vector3.Zero();

  load(scene: Scene, localCollider: Mesh): void {
    this.solids = scene.meshes.filter(m => m.checkCollisions && m !== localCollider &&
      !m.metadata?.isBot && !m.metadata?.isRemotePlayer);
    for (const mesh of this.solids) mesh.computeWorldMatrix(true);
  }

  clear(): void {
    this.solids.length = 0;
  }

  readonly blocked = (x: number, y: number, z: number): boolean => {
    const { ray, eye } = this;
    ray.origin.copyFrom(eye);
    ray.direction.set(x - eye.x, y - eye.y, z - eye.z);
    ray.length = ray.direction.length() - 0.08;
    if (ray.length <= 0) return false;
    ray.direction.normalize();
    return this.hitsSolid();
  };

  readonly grounded = (x: number, y: number, z: number): boolean => {
    this.ray.origin.set(x, y + 0.22, z);
    this.ray.direction.set(0, -1, 0);
    this.ray.length = 0.36;
    return this.hitsSolid();
  };

  private hitsSolid(): boolean {
    for (const mesh of this.solids) {
      const box = mesh.getBoundingInfo().boundingBox;
      if (this.ray.intersectsBoxMinMax(box.minimumWorld, box.maximumWorld) &&
          mesh.isEnabled() && this.ray.intersectsMesh(mesh, true).hit) return true;
    }
    return false;
  }
}

export class EngineManager {
  private canvas: HTMLCanvasElement;
  private engine: Engine;
  private readonly isSoftwareGl: boolean;
  private scene: Scene;
  private sunLight!: DirectionalLight;
  private hemiLight!: HemisphericLight;
  private rimLight!: DirectionalLight;
  private coolFillLight!: DirectionalLight;
  private shadowGenerator: ShadowGenerator | null = null;
  private renderPipeline: DefaultRenderingPipeline | null = null;

  private audio: AudioEngine;
  private readonly soundGeometry = new SpatialAudioGeometry();
  private readonly soundForward = Vector3.Zero();
  private readonly soundUp = Vector3.Zero();
  private readonly upAxis = Vector3.Up();
  private mapManager: MapManager;
  private matchManager: MatchManager;
  private botManager: BotManager;
  private remoteRenderer: RemotePlayerRenderer;
  private pingSystem: PingSystem;
  private player: PlayerController;
  private weapons: WeaponSystem;
  private callbacks: EngineCallbacks;

  private settings: GameSettings;
  private sessionMode: 'offline' | 'multiplayer' = 'offline';
  private gameMode: GameMode = 'tdm';
  private mpPaused = false;
  private mpSnapshot: LobbyRoomSnapshot | null = null;
  private mpKillFeed: KillFeedEntry[] = [];
  private lastMoveSendTime = 0;
  private lastPingPlacementTime = 0;
  private localPingSeq = 0;
  private chatOpen = false;
  private customChatEnabled = false;
  private lastSentBombInteract = false;
  private prevMpRoundNumber = 1;
  private lastBombPhase: BombPhase = 'unplanted';
  private bombBeepCooldown = 0;

  private bombSiteVisualRoot: TransformNode | null = null;
  private bombSiteVisualMaterials: StandardMaterial[] = [];
  private plantedBombRoot: TransformNode | null = null;
  private plantedBombMaterials: StandardMaterial[] = [];
  private plantedBombLedMat: StandardMaterial | null = null;
  private readonly forwardAxis = new Vector3(0, 0, 1);
  private readonly bombProjIdentity = Matrix.Identity();
  private readonly bombProjViewport = new Viewport(0, 0, 1, 1);
  private readonly bombGlobalViewport = new Viewport(0, 0, 1, 1);
  private readonly bombWorldScratch = new Vector3();
  private readonly bombForwardScratch = new Vector3();
  private readonly bombDeltaScratch = new Vector3();
  private readonly bombProjectedScratch = new Vector3();

  private elapsedTime = 0;
  private lastHudEmitTime = 0;
  private initFallbackTimer: number | null = null;
  private initRafId: number | null = null;
  private disposed = false;

  private playerHealth = PLAYER_MAX_HEALTH;
  private readonly playerMaxHealth = PLAYER_MAX_HEALTH;
  private playerIsAlive = true;
  private playerRespawnTimer = 0;
  private playerSpawnProtection = 0;
  private lastDamageTimestamp = 0;
  private damageIndicators: DamageIndicator[] = [];
  private damageIndicatorSeq = 0;
  private lastKillerName: string | null = null;
  private lastKillerWeapon: string | null = null;
  private killerBanner: KillerBannerInfo | null = null;
  private showScoreboard = false;
  private showOnboarding = false;
  private onboardingDismissed = false;
  private heartbeatCooldown = 0;

  // CoD4-style Killstreaks, Progression & Popups
  private currentStreak = 0;
  private unlockedStreaks: Record<KillstreakId, boolean> = {
    uav: false,
    airstrike: false,
    overdrive: false,
  };
  private uavRemainingSec = 0;
  private uavPulseTimer = 0;
  private overdriveRemainingSec = 0;
  private overdriveHealAccum = 0;
  private killstreakBanner: KillstreakBanner | null = null;
  private killstreakBannerSeq = 0;
  private scorePopups: ScorePopup[] = [];
  private scorePopupSeq = 0;
  private tacticalEffects!: TacticalEffectsManager;
  private readonly onlineSmoke = new Map<string, SmokeCloudEffect>();
  private smokeEffects: SmokeCloudEffect[] = [];
  private equippedTacticalId: TacticalEquipmentId;
  private queuedTacticalId: TacticalEquipmentId;
  private tacticalCharges = 2;
  private tacticalThrowCooldown = 0;
  private flashBlindIntensity = 0;
  private readonly hlTargetScratch = new Vector3();
  private readonly hlMuzzleScratch = new Vector3();
  private readonly hlImpactScratch = new Vector3();
  private readonly hlBulletScratch = new Vector3();
  private readonly hlDirScratch = new Vector3();
  private readonly tacticalOriginScratch = new Vector3();
  private readonly tacticalFwdScratch = new Vector3();
  private readonly tacticalPosScratch = new Vector3();
  private readonly tacticalToFlashScratch = new Vector3();
  private readonly tacticalLookDirScratch = new Vector3();
  private readonly playerTargetPosScratch = new Vector3();
  private readonly playerTargetEyeScratch = new Vector3();
  private readonly playerTargetResult: {
    id: string;
    isAlive: boolean;
    position: Vector3;
    eyePosition: Vector3;
    collider: Mesh;
  } = {
    id: 'player',
    isAlive: false,
    position: this.playerTargetPosScratch,
    eyePosition: this.playerTargetEyeScratch,
    collider: null as unknown as Mesh,
  };
  private readonly resolveBotPingTarget = (targetId: string) =>
    this.botManager.getBotTargetPosition(targetId);
  private readonly resolveRemotePingTarget = (targetId: string) =>
    this.remoteRenderer.getPlayerTargetPosition(targetId);
  private readonly getBotPlayerTarget = () => {
    this.playerTargetPosScratch.copyFrom(this.player.collider.position);
    this.playerTargetEyeScratch.copyFrom(this.player.camera.globalPosition);
    this.playerTargetResult.isAlive =
      this.playerIsAlive && this.matchManager.getPhase() === 'playing';
    this.playerTargetResult.collider = this.player.collider;
    return this.playerTargetResult;
  };

  private xpTotal = 0;
  private sessionXpEarned = 0;
  private matchEndXpAwarded = false;

  private selectedCharacterId: CharacterId;
  private queuedCharacterId: CharacterId;
  private showcasePivot: TransformNode | null = null;
  private showcasePalette: OperatorPalette | null = null;
  private showcaseRig: OperatorRig | null = null;
  private showcaseFillLight: PointLight | null = null;
  private showcaseRimLight: PointLight | null = null;
  private menuShowcaseVisible = true;
  private menuShowcaseFocus: 'gun' | 'knife' = 'gun';
  private showcaseTargetOffsetX = 0;

  private lastKillClipByKillerId = new Map<string, KillHighlightClip>();
  private latestKillClip: KillHighlightClip | null = null;
  private highlightClipSeq = 0;
  private mpActorPoseCache = new Map<
    string,
    {
      id: string;
      name: string;
      team: TeamId;
      characterId: CharacterId;
      weaponId: WeaponId;
      x: number;
      y: number;
      z: number;
      yaw: number;
    }
  >();
  private highlightReplay: {
    isPlaying: boolean;
    finished: boolean;
    elapsedSec: number;
    durationSec: number;
    timeScale: number;
    clip: KillHighlightClip | null;
    shotCuePlayed: boolean;
    impactCuePlayed: boolean;
    killerPalette: OperatorPalette | null;
    victimPalette: OperatorPalette | null;
    killerRig: OperatorRig | null;
    victimRig: OperatorRig | null;
    tracerMesh: Mesh | null;
    tracerMat: StandardMaterial | null;
    flashMesh: Mesh | null;
    flashMat: StandardMaterial | null;
    baseFovRad: number;
  } = {
    isPlaying: false,
    finished: false,
    elapsedSec: 0,
    durationSec: HIGHLIGHT_DURATION_SEC,
    timeScale: HIGHLIGHT_TIME_SCALE,
    clip: null,
    shotCuePlayed: false,
    impactCuePlayed: false,
    killerPalette: null,
    victimPalette: null,
    killerRig: null,
    victimRig: null,
    tracerMesh: null,
    tracerMat: null,
    flashMesh: null,
    flashMat: null,
    baseFovRad: 1.3,
  };

  constructor(canvas: HTMLCanvasElement, initialSettings: GameSettings, callbacks: EngineCallbacks) {
    this.canvas = canvas;
    this.settings = { ...initialSettings };
    this.selectedCharacterId = normalizeCharacterId(initialSettings.selectedCharacterId);
    this.queuedCharacterId = this.selectedCharacterId;
    this.equippedTacticalId = normalizeTacticalEquipmentId(initialSettings.tacticalEquipmentId);
    this.queuedTacticalId = this.equippedTacticalId;
    this.tacticalCharges = TACTICAL_EQUIPMENT[this.equippedTacticalId].chargesPerSpawn;
    this.callbacks = callbacks;
    this.xpTotal = loadProgression().xp;

    this.engine = new Engine(canvas, true, {
      preserveDrawingBuffer: false,
      stencil: true,
      antialias: true,
      powerPreference: 'high-performance',
    });
    this.isSoftwareGl = EngineManager.detectSoftwareWebGl(this.engine);
    this.engine.setHardwareScalingLevel(
      this.isSoftwareGl ? 1.5 : 1 / Math.min(window.devicePixelRatio || 1, 2)
    );

    this.scene = new Scene(this.engine);
    this.scene.clearColor = new Color4(0.11, 0.14, 0.19, 1.0);
    this.scene.collisionsEnabled = true;

    // Preserve world color while clearing depth before rendering the 1P viewmodel group.
    this.scene.setRenderingAutoClearDepthStencil(1, false, true, false);

    this.setupLighting();
    this.callbacks.onInitProgress?.({
      active: true,
      progress: 25,
      stage: 'Initializing 3D renderer & audio',
    });

    this.audio = new AudioEngine();
    this.audio.setVolumes(
      initialSettings.volume,
      initialSettings.sfxVolume,
      initialSettings.musicVolume,
      initialSettings.muted,
      initialSettings.sfxEnabled ?? true
    );
    this.audio.setAmbientEnvironment('menu');

    this.mapManager = new MapManager(
      this.scene,
      this.sunLight,
      this.hemiLight,
      this.rimLight,
      this.shadowGenerator
    );

    this.matchManager = new MatchManager();
    this.remoteRenderer = new RemotePlayerRenderer(this.scene);
    this.pingSystem = new PingSystem(this.scene);
    this.tacticalEffects = new TacticalEffectsManager(this.scene, {
      onBarrageImpact: (pos) => this.detonateBarrageShell(pos),
      onTacticalDetonate: (kind, pos) => {
        if (this.sessionMode === 'offline') this.detonateTacticalGrenade(kind, pos);
      },
      onSmokeCloudsChanged: clouds => {
        this.smokeEffects = clouds;
        this.botManager.setSmokeClouds(clouds);
      },
    });
    this.syncTeamColorsToScene('blue');

    this.player = new PlayerController(this.scene, this.canvas, this.audio, {
      onFirePress: () => this.weapons.onFirePress(),
      onFireRelease: () => this.weapons.onFireRelease(),
      onSecondaryPress: () => this.weapons.onSecondaryFire(),
      onAdsChange: () => this.emitHudState(true),
      onReload: () => {
        this.weapons.startReload();
        this.emitHudState(true);
      },
      onSelectSlot: (slot) => {
        this.weapons.selectSlot(slot);
        this.emitHudState(true);
      },
      onQuickMelee: () => {
        this.weapons.triggerQuickMelee();
        this.emitHudState(true);
      },
      onUseTactical: () => {
        this.useTacticalEquipment();
      },
      onDeadGunHotkey: (gunIndex) => {
        this.handleDeadGunHotkey(gunIndex);
      },
      onCycleSlot: (delta) => {
        this.weapons.cycleSlot(delta);
        this.emitHudState(true);
      },
      onActivateKillstreak: (slot) => {
        this.activateKillstreak(slot);
      },
      onScoreboardChange: (open) => {
        this.showScoreboard = open;
        this.emitHudState(true);
      },
      onCycleScopeMagnification: () => {
        this.weapons.cycleScopeMagnification();
        this.emitHudState(true);
      },
      onPing: () => {
        this.placePing();
      },
      onOpenChat: (channel) => {
        this.openChatInput(channel);
      },
      onPauseToggle: () => {
        if (this.getCurrentMatchPhase() !== 'playing') return;
        if (this.sessionMode === 'multiplayer') {
          this.mpPaused = true;
        } else {
          this.matchManager.setPhase('paused');
        }
        this.showScoreboard = false;
        this.weapons.cancelTransientActions();
        this.player.exitPointerLock();
        this.emitHudState(true);
      },
      onPointerLockChange: (locked) => {
        if (locked && this.chatOpen) {
          this.chatOpen = false;
          this.player.setChatInputOpen(false);
          this.callbacks.onChatOpenChange?.(false, 'all');
        }
        if (this.sessionMode === 'offline') {
          if (!locked && this.matchManager.getPhase() === 'playing') {
            if (!this.chatOpen && this.playerIsAlive) {
              this.matchManager.setPhase('paused');
              this.weapons.cancelTransientActions();
            }
          } else if (locked && this.matchManager.getPhase() === 'paused') {
            this.matchManager.setPhase('playing');
          }
        } else if (this.mpSnapshot?.phase === 'playing') {
          if (!locked) {
            if (!this.chatOpen && this.playerIsAlive) {
              this.mpPaused = true;
              this.weapons.cancelTransientActions();
            }
          } else {
            this.mpPaused = false;
          }
        }
        this.emitHudState(true);
      },
      onFocusLost: () => {
        if (this.chatOpen) {
          this.closeChatInput(false);
        }
        if (this.sessionMode === 'offline' && this.matchManager.getPhase() === 'playing') {
          this.matchManager.setPhase('paused');
          this.weapons.cancelTransientActions();
          this.player.exitPointerLock();
          this.emitHudState(true);
        } else if (this.sessionMode === 'multiplayer' && this.mpSnapshot?.phase === 'playing') {
          this.mpPaused = true;
          this.weapons.cancelTransientActions();
          this.player.exitPointerLock();
          this.emitHudState(true);
        }
      },
    });

    this.player.setSensitivity(initialSettings.sensitivity);
    this.player.setAdsSensitivityMultiplier(initialSettings.adsSensitivityMultiplier);
    this.player.setInvertY(initialSettings.invertY);
    this.player.setBaseFov(initialSettings.fovDeg);
    this.player.setScreenShakeScale(initialSettings.screenShakeScale);
    this.player.setKeybindings(initialSettings.keybindings ?? DEFAULT_KEYBINDINGS);
    this.player.setSlideSettings({
      slideEnabled: initialSettings.slideEnabled,
      slideInputMode: initialSettings.slideInputMode,
      slidePostStance: initialSettings.slidePostStance,
      slideJumpCancel: initialSettings.slideJumpCancel,
      slideCameraTilt: initialSettings.slideCameraTilt,
      slideTrigger: initialSettings.slideTrigger,
      postSlideStance: initialSettings.postSlideStance,
      jumpCancelsSlide: initialSettings.jumpCancelsSlide,
      slideCameraIntensity: initialSettings.slideCameraIntensity,
    });

    this.botManager = new BotManager(this.scene, this.matchManager, {
      getPlayerTarget: this.getBotPlayerTarget,
      onPlayerDamaged: (
        damage,
        attackerId,
        attackerName,
        weaponName,
        headshot,
        dist,
        attackerPos,
        attackerHpRemaining
      ) => {
        this.handleOfflinePlayerDamaged(
          damage,
          attackerId,
          attackerName,
          weaponName,
          headshot,
          dist,
          attackerPos,
          attackerHpRemaining
        );
      },
      onKillRecorded: (info) => {
        this.captureOfflineBotKillClip(info);
      },
    });

    this.weapons = new WeaponSystem(
      this.scene,
      this.player.camera,
      this.player,
      this.botManager,
      this.audio,
      (shot) => {
        this.callbacks.onMultiplayerShot?.({
          sequence: shot.sequence,
          muzzleX: shot.muzzle.x,
          muzzleY: shot.muzzle.y,
          muzzleZ: shot.muzzle.z,
          endX: shot.endPoint.x,
          endY: shot.endPoint.y,
          endZ: shot.endPoint.z,
          weaponId: shot.weaponId,
          targetId: shot.targetId,
          zone: shot.zone,
          pellets: shot.pellets?.map((p) => ({
            endX: p.endPoint.x,
            endY: p.endPoint.y,
            endZ: p.endPoint.z,
            targetId: p.targetId,
            zone: p.zone,
          })),
        });
      },
      (info) => {
        this.handlePlayerKillCredit(info.headshot, info.distanceMeters, info.victimName);
      },
      normalizeGunId(initialSettings.selectedGunId),
      normalizeKnifeCharmId(initialSettings.knifeCharmId)
    );
    this.weapons.onReloadIntent = callbacks.onMultiplayerReload;
    this.weapons.setAutoReload(initialSettings.autoReload ?? true);

    this.callbacks.onInitProgress?.({
      active: true,
      progress: 55,
      stage: 'Building weapon & operator models',
    });
    this.setupMenuShowcase();
    this.setupPostProcessing();
    this.applyGraphicsQuality(initialSettings.graphicsQuality);
    this.bindLifecycleEvents();
    this.callbacks.onInitProgress?.({
      active: true,
      progress: 78,
      stage: 'Loading tactical arena assets',
    });
    this.previewMap('urban');
    this.callbacks.onInitProgress?.({
      active: true,
      progress: 92,
      stage: 'Compiling WebGL shaders',
    });

    let initSettled = false;
    const finishInit = () => {
      this.clearInitTimers();
      if (initSettled || this.disposed) return;
      initSettled = true;
      this.callbacks.onInitProgress?.({
        active: false,
        progress: 100,
        stage: 'Ready',
      });
    };

    this.initFallbackTimer = window.setTimeout(finishInit, ENGINE_INIT_FALLBACK_MS);
    this.scene.executeWhenReady(() => {
      if (initSettled || this.disposed) {
        this.clearInitTimers();
        return;
      }
      this.initRafId = window.requestAnimationFrame(finishInit);
    });

    this.engine.runRenderLoop(() => {
      if (this.disposed) return;
      const dt = Math.min(this.engine.getDeltaTime() / 1000, 0.05);
      this.elapsedTime += dt;
      this.mapManager.updateSky(dt);

      if (this.sessionMode === 'multiplayer') {
        this.tickMultiplayerFrame(dt);
      } else {
        const phase = this.matchManager.getPhase();
        if (phase === 'menu') {
          const target = this.mapManager.getCurrentDefinition().previewCameraTarget;
          this.player.updateOrbitCamera(target, this.elapsedTime);
          this.animateMenuShowcase(dt);
        } else if (phase === 'ended' && this.highlightReplay.isPlaying) {
          this.updateHighlightReplay(dt);
        } else {
          this.updateOfflineMatchTick(dt);
          const activeCfg = this.weapons.getActiveConfig();
          this.player.update(dt, activeCfg.adsFovRatio);
          this.weapons.update(dt);
          this.botManager.update(dt);
          this.pingSystem.update(dt, this.player.camera, this.resolveBotPingTarget);
        }
      }

      this.scene.render();
      this.emitHudState(false);
    });
  }

  public setCustomChatEnabled(enabled: boolean): void {
    this.customChatEnabled = enabled;
    this.player.setChatTriggersEnabled(enabled);
    if (!enabled && this.chatOpen) {
      this.closeChatInput(false);
    }
  }

  public openChatInput(channel: ChatChannel = 'all'): void {
    if (!this.customChatEnabled) return;
    const phase = this.getCurrentMatchPhase();
    if (phase !== 'playing' || !this.playerIsAlive) return;
    this.chatOpen = true;
    this.player.setChatInputOpen(true);
    this.weapons.cancelTransientActions();
    this.showScoreboard = false;
    this.showOnboarding = false;
    this.player.exitPointerLock();
    this.callbacks.onChatOpenChange?.(true, channel);
    this.emitHudState(true);
  }

  public closeChatInput(restorePointerLock: boolean): void {
    const wasOpen = this.chatOpen;
    this.chatOpen = false;
    this.player.setChatInputOpen(false);
    if (wasOpen) {
      this.callbacks.onChatOpenChange?.(false, 'all');
    }
    if (restorePointerLock) {
      const phase = this.getCurrentMatchPhase();
      if (phase === 'playing' && this.playerIsAlive) {
        this.player.requestPointerLock();
      }
    }
    this.emitHudState(true);
  }

  public previewMap(mapId: MapId): void {
    ModelAssetManager.clearScene(this.scene);
    this.sessionMode = 'offline';
    this.gameMode = normalizeGameMode(this.settings.selectedGameMode, 'tdm');
    this.mpSnapshot = null;
    this.mpPaused = false;
    this.lastSentBombInteract = false;
    this.setCustomChatEnabled(false);
    this.closeChatInput(false);
    this.clearBombVisuals();
    this.playerHealth = this.playerMaxHealth;
    this.playerIsAlive = true;
    this.playerRespawnTimer = 0;
    this.playerSpawnProtection = 0;
    this.lastKillerName = null;
    this.lastKillerWeapon = null;
    this.player.setDeadState(false);
    this.resetCombatArcadeState(true);
    this.remoteRenderer.clear();
    this.pingSystem.clear();
    this.weapons.setEquippedGun(this.weapons.getQueuedGunId());
    this.weapons.resetForNewMatch();
    const resolvedTac = resolveRespawnTacticalEquipment({
      equippedTacticalId: this.equippedTacticalId,
      queuedTacticalId: this.queuedTacticalId,
    });
    this.equippedTacticalId = resolvedTac.equippedTacticalId;
    this.queuedTacticalId = resolvedTac.queuedTacticalId;
    this.tacticalCharges = TACTICAL_EQUIPMENT[this.equippedTacticalId].chargesPerSpawn;
    this.weapons.setGameMode(this.gameMode);
    this.weapons.setMultiplayerContext(false, 'blue', false);
    this.player.exitPointerLock();
    this.player.setCanControl(false);
    this.player.setOrbitPreview(true);
    this.weapons.cancelTransientActions();
    this.weapons.setViewModelVisible(false);
    this.botManager.clearBots();
    this.matchManager.setPhase('menu');
    const def = this.mapManager.loadMap(mapId);
    this.applyMapColorGrading(def.exposure, def.contrast);
    this.audio.setAmbientEnvironment('menu');
    this.updateMenuShowcaseVisuals();
    this.emitHudState(true);
  }

  public startMatch(
    mapId: MapId,
    requestLock: boolean,
    customOptions?: {
      mode?: GameMode;
      killLimit?: number;
      timeLimitSec?: number;
      botsPerTeam?: number;
      botCount?: number;
      localTeam?: TeamId;
      friendlyFire?: boolean;
      isCustomMatch?: boolean;
      playerName?: string;
      startActive?: boolean;
    }
  ): void {
    this.sessionMode = 'offline';
    this.mpSnapshot = null;
    this.mpPaused = false;
    this.lastSentBombInteract = false;
    const mode = normalizeGameMode(customOptions?.mode ?? this.settings.selectedGameMode, 'tdm');
    this.gameMode = mode;
    const isCustom = Boolean(customOptions?.isCustomMatch);
    this.setCustomChatEnabled(isCustom);
    this.closeChatInput(false);
    this.resetCombatArcadeState(true);
    this.remoteRenderer.clear();
    ModelAssetManager.clearScene(this.scene);
    this.pingSystem.clear();
    this.weapons.setGameMode(mode);
    this.botManager.setGameMode(mode);

    const def =
      this.mapManager.getCurrentMapId() === mapId
        ? this.mapManager.getCurrentDefinition()
        : this.mapManager.loadMap(mapId);

    this.applyMapColorGrading(def.exposure, def.contrast);
    this.audio.setAmbientEnvironment(def.id);

    this.matchManager.configureMatch(
      def.id,
      def.name,
      customOptions?.killLimit ?? quickMatchLimit(mode, this.settings.killLimit),
      customOptions?.botsPerTeam ?? this.settings.botsPerTeam,
      {
        mode,
        timeLimitSec: customOptions?.timeLimitSec,
        botCount: customOptions?.botCount,
        localTeam: customOptions?.localTeam,
        friendlyFire: customOptions?.friendlyFire,
        isCustomMatch: isCustom,
        playerName: customOptions?.playerName ?? this.settings.callsign,
        bombSites: def.bombSites.map((s) => ({
          id: s.id,
          x: s.position.x,
          y: s.position.y,
          z: s.position.z,
          radius: s.radius,
        })),
      }
    );

    const side = this.matchManager.getLocalTeam();
    this.pingSystem.setLocalTeam(side);
    this.syncTeamColorsToScene(side);
    this.weapons.setMultiplayerContext(false, side, this.matchManager.allowsFriendlyFire());
    this.botManager.spawnBotsForMatch(
      def,
      this.matchManager.getBlueBotParticipants(),
      this.matchManager.getRedBotParticipants()
    );
    this.rebuildBombVisuals(def, mode === 'bomb');

    this.weapons.setEquippedGun(this.weapons.getQueuedGunId());
    this.weapons.resetForNewMatch();
    const initialSpawn = (side === 'blue' ? def.blueSpawns : def.redSpawns)[0] ?? new Vector3(0, 1, -20);
    const initialYaw = mode === 'ffa' ? Math.atan2(-initialSpawn.x, -initialSpawn.z) : side === 'blue' ? 0 : Math.PI;
    this.resetPlayerForLife(initialSpawn, initialYaw);

    this.player.setOrbitPreview(false);
    this.player.setCanControl(true);
    this.weapons.setViewModelVisible(true);
    this.showScoreboard = false;
    this.showOnboarding = !this.onboardingDismissed;
    this.heartbeatCooldown = 0;

    if (requestLock) {
      this.matchManager.setPhase('playing');
      this.player.requestPointerLock();
    } else if (customOptions?.startActive) {
      this.matchManager.setPhase('playing');
    } else {
      this.matchManager.setPhase('paused');
    }

    this.updateMenuShowcaseVisuals();
    this.emitHudState(true);
  }

  public startMultiplayerMatch(snapshot: LobbyRoomSnapshot, requestLock: boolean): void {
    this.sessionMode = 'multiplayer';
    const mode = normalizeGameMode(snapshot.mode, 'tdm');
    this.gameMode = mode;
    this.prevMpRoundNumber = snapshot.roundNumber ?? 1;
    this.lastSentBombInteract = false;
    this.setCustomChatEnabled(true);
    this.closeChatInput(false);
    this.botManager.clearBots();
    ModelAssetManager.clearScene(this.scene);
    this.pingSystem.clear();
    this.resetCombatArcadeState(true);
    this.mpSnapshot = snapshot;
    this.mpPaused = !requestLock;

    const def =
      this.mapManager.getCurrentMapId() !== snapshot.mapId
        ? this.mapManager.loadMap(snapshot.mapId)
        : this.mapManager.getCurrentDefinition();
    this.applyMapColorGrading(def.exposure, def.contrast);
    this.audio.setAmbientEnvironment(snapshot.mapId);
    this.soundGeometry.load(this.scene, this.player.collider);
    this.rebuildBombVisuals(def, mode === 'bomb');

    const local = snapshot.players.find((p) => p.id === snapshot.localPlayerId);
    const localTeam = local?.team ?? 'blue';
    this.pingSystem.setLocalTeam(localTeam);
    this.syncTeamColorsToScene(localTeam);
    this.weapons.setGameMode(mode);
    this.weapons.setMultiplayerContext(true, localTeam, snapshot.friendlyFire);
    this.weapons.setEquippedGun(this.weapons.getQueuedGunId());
    this.weapons.resetForNewMatch();

    const spawnX = local?.x ?? 0;
    const spawnY = (local?.y ?? 0) + 0.95;
    const spawnZ = local?.z ?? (localTeam === 'blue' ? -20 : 20);
    const spawnRotY = local?.rotY ?? (localTeam === 'blue' ? 0 : Math.PI);

    this.resetPlayerForLife(new Vector3(spawnX, spawnY, spawnZ), spawnRotY);
    this.syncEquipment(snapshot);
    this.player.setOrbitPreview(false);
    this.player.setCanControl(true);
    this.weapons.setViewModelVisible(true);
    this.updateMenuShowcaseVisuals();
    this.showScoreboard = false;
    this.showOnboarding = !this.onboardingDismissed;
    this.heartbeatCooldown = 0;
    this.remoteRenderer.syncPlayers(snapshot.players, snapshot.localPlayerId);
    this.syncRemoteSounds(snapshot);

    if (requestLock) {
      this.player.requestPointerLock();
    }
    this.emitHudState(true);
  }

  public syncMultiplayerState(snapshot: LobbyRoomSnapshot): void {
    const previousPhase = this.mpSnapshot?.phase;
    this.mpSnapshot = snapshot;
    const mode = normalizeGameMode(snapshot.mode, 'tdm');

    if (snapshot.phase === 'lobby') {
      if (previousPhase && previousPhase !== 'lobby') ModelAssetManager.clearScene(this.scene);
      this.gameMode = mode;
      this.closeChatInput(false);
      this.setCustomChatEnabled(true);
      this.clearBombVisuals();
      this.lastSentBombInteract = false;
      if (this.mapManager.getCurrentMapId() !== snapshot.mapId) {
        ModelAssetManager.clearScene(this.scene);
        const def = this.mapManager.loadMap(snapshot.mapId);
        this.applyMapColorGrading(def.exposure, def.contrast);
      }
      this.audio.setAmbientEnvironment('menu');
      this.mpPaused = false;
      this.playerHealth = this.playerMaxHealth;
      this.playerIsAlive = true;
      this.playerRespawnTimer = 0;
      this.playerSpawnProtection = 0;
      this.lastKillerName = null;
      this.lastKillerWeapon = null;
      this.player.setDeadState(false);
      const localLobby = snapshot.players.find((p) => p.id === snapshot.localPlayerId);
      const localTeam: TeamId = localLobby?.team ?? 'blue';
      this.pingSystem.setLocalTeam(localTeam);
      this.syncTeamColorsToScene(localTeam);
      this.weapons.setGameMode(mode);
      this.weapons.setMultiplayerContext(true, localTeam, snapshot.friendlyFire);
      this.weapons.setEquippedGun(this.weapons.getQueuedGunId());
      if (this.sessionMode === 'multiplayer') {
        this.remoteRenderer.clear();
        this.pingSystem.clear();
        this.resetCombatArcadeState(true);
        this.weapons.resetForNewMatch();
        this.player.exitPointerLock();
        this.player.setCanControl(false);
        this.player.setOrbitPreview(true);
        this.weapons.setViewModelVisible(false);
      }
      this.emitHudState(true);
      return;
    }

    if (snapshot.phase === 'playing') {
      this.setCustomChatEnabled(true);
      if (
        previousPhase !== 'playing' ||
        this.sessionMode !== 'multiplayer' ||
        this.mapManager.getCurrentMapId() !== snapshot.mapId ||
        this.gameMode !== mode
      ) {
        this.startMultiplayerMatch(snapshot, true);
        return;
      }

      if (mode === 'bomb' && !this.bombSiteVisualRoot) {
        this.rebuildBombVisuals(this.mapManager.getCurrentDefinition(), true);
      }
      if (mode === 'bomb' && (snapshot.roundNumber ?? 1) !== this.prevMpRoundNumber) {
        this.weapons.cancelTransientActions();
        this.weapons.clearTransientEffects();
        this.weapons.clearDecals();
        this.tacticalEffects.clear();
        this.onlineSmoke.clear();
        this.audio.clearSpatial();
        this.prevMpRoundNumber = snapshot.roundNumber ?? 1;
        this.lastBombPhase = 'unplanted';
        this.bombBeepCooldown = 0;
        this.lastSentBombInteract = false;
      }

      this.syncEquipment(snapshot);
      const local = snapshot.players.find((p) => p.id === snapshot.localPlayerId);
      if (local) {
        const wasAlive = this.playerIsAlive;
        this.playerHealth = local.health;
        this.playerIsAlive = local.isAlive;
        this.playerRespawnTimer = local.respawnTimer;
        if (wasAlive && !local.isAlive) {
          this.onPlayerEliminatedCleanup(null);
        } else if (!local.isAlive && this.chatOpen) {
          this.closeChatInput(false);
        }
        this.pingSystem.setLocalTeam(local.team);
        this.syncTeamColorsToScene(local.team);
        this.weapons.setGameMode(mode);
        this.weapons.setMultiplayerContext(true, local.team, snapshot.friendlyFire);
      } else {
        this.syncTeamColorsToScene();
      }

      this.remoteRenderer.syncPlayers(snapshot.players, snapshot.localPlayerId);
      this.syncRemoteSounds(snapshot);
      for (const p of snapshot.players) {
        this.mpActorPoseCache.set(p.id, {
          id: p.id,
          name: p.name,
          team: p.team,
          characterId: p.characterId,
          weaponId: p.weaponId,
          x: p.x,
          y: p.y,
          z: p.z,
          yaw: p.rotY,
        });
      }
    } else if (snapshot.phase === 'ended') {
      this.audio.clearSpatial();
      this.soundGeometry.clear();
      this.tacticalEffects.clear();
      this.onlineSmoke.clear();
      this.closeChatInput(false);
      this.mpPaused = false;
      this.lastSentBombInteract = false;
      this.clearBombVisuals();
      this.pingSystem.clear();
      this.player.setCanControl(false);
      this.player.exitPointerLock();
      this.weapons.cancelTransientActions();
      this.weapons.setViewModelVisible(false);
      this.remoteRenderer.syncPlayers(snapshot.players, snapshot.localPlayerId);
      const local = snapshot.players.find((p) => p.id === snapshot.localPlayerId);
      const won =
        mode === 'ffa'
          ? Boolean(snapshot.winnerId && snapshot.winnerId === snapshot.localPlayerId)
          : Boolean(local && snapshot.winner === local.team);
      this.awardMatchCompletionXp(won);
    }

    this.emitHudState(true);
  }

  public handleAmmoUpdate(state: AmmoUpdate): void {
    if (this.sessionMode !== 'multiplayer' || !this.playerIsAlive) return;
    this.weapons.reconcileAmmo(state);
  }

  public handleGrenade(event: GrenadeEvent): void {
    if (this.sessionMode !== 'multiplayer' || this.mpSnapshot?.phase !== 'playing') return;
    const pos = this.tacticalOriginScratch.set(event.x, event.y, event.z);
    if (event.stage === 'blast') {
      this.detonateTacticalGrenade('frag_grenade', pos);
      return;
    }
    if (event.owner === this.mpSnapshot.localPlayerId) this.tacticalCharges = event.charges;
    this.audio.playGrenadeThrow();
    this.tacticalEffects.spawnProjectile(
      event.kind, pos, this.tacticalFwdScratch.set(event.dx, event.dy, event.dz)
    );
  }

  private syncEquipment(snapshot: LobbyRoomSnapshot): void {
    const local = snapshot.players.find(p => p.id === snapshot.localPlayerId);
    if (local?.isAlive && local.tacticalId) {
      this.equippedTacticalId = onlineEquipment(local.tacticalId);
      this.tacticalCharges = local.tacticalCharges ?? 0;
    }
    const clouds = snapshot.smokeClouds;
    if (!clouds) return;
    for (const [id, effect] of this.onlineSmoke) {
      if (!clouds.some(c => c.id === id)) {
        effect.life = 0; // The effect manager owns mesh and material disposal.
        this.onlineSmoke.delete(id);
      }
    }
    for (const cloud of clouds) {
      const current = this.onlineSmoke.get(cloud.id);
      if (current && current.life > 0) {
        current.life = cloud.remainingSec;
        continue;
      }
      if (cloud.remainingSec <= 0) continue;
      const pos = this.tacticalPosScratch.set(cloud.x, cloud.y, cloud.z);
      this.tacticalEffects.spawnSmokeCloud(pos, cloud.radius, cloud.remainingSec);
      const effect = this.smokeEffects.at(-1);
      if (effect) {
        effect.maxLife = TACTICAL_EQUIPMENT.smoke_grenade.durationSec;
        this.onlineSmoke.set(cloud.id, effect);
      }
      this.audio.playSmokeDeploy();
    }
  }

  private syncRemoteSounds(snapshot: LobbyRoomSnapshot): void {
    this.audio?.syncRemotePlayers(snapshot.players, snapshot.localPlayerId,
      this.soundGeometry.grounded, this.soundGeometry.blocked);
  }

  private syncSoundListener(): void {
    const camera = this.scene.activeCamera ?? this.player.camera;
    camera.getDirectionToRef(this.forwardAxis, this.soundForward);
    camera.getDirectionToRef(this.upAxis, this.soundUp);
    this.soundGeometry.eye.copyFrom(camera.globalPosition);
    this.audio.syncListener(this.soundGeometry.eye, this.soundForward, this.soundUp);
  }

  public handleRemoteFire(event: RemoteFireEvent): void {
    this.remoteRenderer.spawnRemoteFire(event);
    if (this.sessionMode === 'multiplayer' && this.mpSnapshot?.phase === 'playing') {
      this.audio.playRemoteShot(event.shooterId, event.weaponId, this.soundGeometry.blocked);
    }
  }

  public handleNetworkPing(event: NetworkPingEvent): void {
    if (this.sessionMode !== 'multiplayer' || this.mpSnapshot?.phase !== 'playing') return;
    if (this.mpSnapshot.mode === 'ffa' && event.senderId !== this.mpSnapshot.localPlayerId) {
      return;
    }
    const local = this.mpSnapshot.players.find((p) => p.id === this.mpSnapshot?.localPlayerId);
    const localTeam = local?.team ?? 'blue';
    if (event.team !== localTeam) return;

    this.pingSystem.setLocalTeam(localTeam);
    this.pingSystem.upsertPing({
      id: event.id,
      senderId: event.senderId,
      senderName: event.senderName,
      team: event.team,
      kind: event.kind,
      x: event.x,
      y: event.y,
      z: event.z,
      targetId: event.targetId,
      durationSec: Math.max(1.5, event.durationMs / 1000),
    });

    if (event.senderId !== this.mpSnapshot.localPlayerId) {
      this.audio.playPing(event.kind === 'enemy');
    }
    this.emitHudState(true);
  }

  public handleNetworkHitConfirm(event: NetworkHitConfirmEvent): void {
    this.weapons.recordNetworkHitConfirm(event.zone, event.killed);
    if (event.killed) {
      this.handlePlayerKillCredit(event.zone === 'head', null);
    }
    this.emitHudState(true);
  }

  public handleNetworkDamaged(event: NetworkDamagedEvent): void {
    this.lastDamageTimestamp = performance.now();
    this.audio.playPlayerHurt();
    const sanitizedPos = this.sanitizeAttackerPosition(
      null,
      event.attackerX,
      event.attackerY,
      event.attackerZ
    );
    if (sanitizedPos) {
      this.pushDamageIndicator(sanitizedPos);
    }
    if (!event.killed) {
      this.player.applyDamageImpact(event.damage, sanitizedPos, event.headshot === true);
    }
    if (event.killed) {
      this.playerIsAlive = false;
      this.lastKillerName = event.attackerName;
      this.lastKillerWeapon = event.weaponName;
      const dist = sanitizedPos
        ? Math.round(Vector3.Distance(this.player.collider.position, sanitizedPos) * 10) / 10
        : 0;
      const local = this.mpSnapshot?.players.find((p) => p.id === this.mpSnapshot?.localPlayerId);
      const attacker = this.mpSnapshot?.players.find((p) => p.name === event.attackerName);
      const killerTeam: TeamId = attacker?.team ?? (local?.team === 'blue' ? 'red' : 'blue');
      this.killerBanner = {
        name: event.attackerName,
        team: killerTeam,
        weaponName: event.weaponName,
        distanceMeters: dist,
        headshot: event.headshot,
        killerHpRemaining: attacker?.health,
      };
      this.onPlayerEliminatedCleanup(sanitizedPos);
    }
    this.emitHudState(true);
  }

  public handleNetworkRespawn(pos: { x: number; y: number; z: number; rotY: number }): void {
    this.resetPlayerForLife(new Vector3(pos.x, pos.y + 0.95, pos.z), pos.rotY);
    // Automatic respawns can arrive after death released the mouse, without
    // a click to regain capture. The room continues while Resume is visible.
    if (this.mpSnapshot?.phase === 'playing' && !this.player.getIsPointerLocked()) {
      this.mpPaused = true;
    }
    this.applyQueuedCharacterAndGunOnRespawn();
    this.weapons.setViewModelVisible(true);
    this.lastMoveSendTime = 0;
    this.emitHudState(true);
  }

  public handleNetworkKillFeed(event: NetworkKillFeedEvent): void {
    this.mpKillFeed = [
      {
        ...event,
        timestamp: performance.now(),
      },
      ...this.mpKillFeed.slice(0, 4),
    ];
    this.captureMultiplayerKillClip(event);
    this.emitHudState(true);
  }

  public resumeMatch(): void {
    this.closeChatInput(false);
    if (this.sessionMode === 'multiplayer') {
      if (this.mpSnapshot?.phase !== 'playing') return;
      this.mpPaused = false;
      this.player.setCanControl(true);
      this.player.requestPointerLock();
      this.emitHudState(true);
      return;
    }

    if (this.matchManager.getPhase() === 'ended') return;
    this.matchManager.setPhase('playing');
    this.player.setCanControl(true);
    this.player.requestPointerLock();
    this.emitHudState(true);
  }

  public restartMatch(): void {
    if (this.sessionMode === 'multiplayer') return;
    const currentId = this.mapManager.getCurrentMapId() ?? 'urban';
    const isCustom = this.matchManager.getIsCustomMatch();
    const snap = this.matchManager.getSnapshot();
    this.startMatch(currentId, true, {
      mode: snap.mode,
      killLimit: snap.killLimit,
      timeLimitSec: snap.timeLimitSec,
      botCount: snap.participants.length - 1,
      localTeam: this.matchManager.getLocalTeam(),
      friendlyFire: this.matchManager.allowsFriendlyFire(),
      isCustomMatch: isCustom,
      playerName: this.settings.callsign,
    });
  }

  public returnToMenu(): void {
    this.setCustomChatEnabled(false);
    this.closeChatInput(false);
    const currentId = this.mapManager.getCurrentMapId() ?? 'urban';
    this.previewMap(currentId);
  }

  public updateSettings(settings: GameSettings): void {
    this.settings = { ...settings };
    this.player.setSensitivity(settings.sensitivity);
    this.player.setAdsSensitivityMultiplier(settings.adsSensitivityMultiplier);
    this.player.setInvertY(settings.invertY);
    this.player.setBaseFov(settings.fovDeg);
    this.player.setScreenShakeScale(settings.screenShakeScale);
    this.player.setKeybindings(settings.keybindings ?? DEFAULT_KEYBINDINGS);
    this.player.setSlideSettings({
      slideEnabled: settings.slideEnabled,
      slideInputMode: settings.slideInputMode,
      slidePostStance: settings.slidePostStance,
      slideJumpCancel: settings.slideJumpCancel,
      slideCameraTilt: settings.slideCameraTilt,
      slideTrigger: settings.slideTrigger,
      postSlideStance: settings.postSlideStance,
      jumpCancelsSlide: settings.jumpCancelsSlide,
      slideCameraIntensity: settings.slideCameraIntensity,
    });
    this.audio.setVolumes(
      settings.volume,
      settings.sfxVolume,
      settings.musicVolume,
      settings.muted,
      settings.sfxEnabled ?? true
    );
    this.syncTeamColorsToScene();
    this.applyGraphicsQuality(settings.graphicsQuality);
    this.weapons.setAutoReload(settings.autoReload ?? true);
    if (settings.knifeCharmId !== this.weapons.getKnifeCharmId()) {
      this.weapons.setKnifeCharm(settings.knifeCharmId);
    }
    const nextTactical = normalizeTacticalEquipmentId(settings.tacticalEquipmentId);
    if (nextTactical !== this.queuedTacticalId) {
      const outcome = applyTacticalEquipmentSelection(
        {
          equippedTacticalId: this.equippedTacticalId,
          queuedTacticalId: this.queuedTacticalId,
        },
        nextTactical,
        this.getCurrentMatchPhase(),
        this.playerIsAlive
      );
      this.equippedTacticalId = outcome.loadout.equippedTacticalId;
      this.queuedTacticalId = outcome.loadout.queuedTacticalId;
      if (outcome.switchedImmediately) {
        this.tacticalCharges = TACTICAL_EQUIPMENT[this.equippedTacticalId].chargesPerSpawn;
      }
    }
    const nextChar = normalizeCharacterId(settings.selectedCharacterId);
    this.queuedCharacterId = nextChar;
    if (nextChar !== this.selectedCharacterId) {
      this.selectedCharacterId = nextChar;
      this.rebuildMenuShowcaseRig();
    }
    this.updateMenuShowcaseVisuals();
    this.emitHudState(true);
  }

  private syncTeamColorsToScene(overrideLocalTeam?: TeamId): void {
    const isMp = this.sessionMode === 'multiplayer';
    const mode = isMp
      ? normalizeGameMode(this.mpSnapshot?.mode, this.gameMode)
      : this.gameMode;
    const localTeam =
      overrideLocalTeam ??
      (isMp
        ? (this.mpSnapshot?.players.find(
            (p) => p.id === this.mpSnapshot?.localPlayerId
          )?.team ?? 'blue')
        : this.matchManager.getLocalTeam());
    const resolved = resolveSideColors(this.settings.teamColors, localTeam, mode);
    this.botManager?.setTeamColors(resolved.blueHex, resolved.redHex);
    this.remoteRenderer.setTeamColors(resolved.blueHex, resolved.redHex);
    this.pingSystem.setTeamColors(resolved.allyHex, resolved.enemyHex);
  }

  public setMenuShowcaseVisible(visible: boolean): void {
    this.menuShowcaseVisible = visible;
    this.updateMenuShowcaseVisuals();
  }

  public setMenuShowcaseFocus(focus: 'gun' | 'knife', offsetX = 0): void {
    this.menuShowcaseFocus = focus;
    this.showcaseTargetOffsetX = offsetX;
    this.updateMenuShowcaseVisuals();
  }

  public playUiAudioCue(cue: 'click' | 'toggle' | 'sfx_preview' = 'click'): void {
    if (cue === 'sfx_preview') {
      this.audio.playWeaponEquip();
      return;
    }
    this.audio.playUiClick(cue);
  }

  private setupMenuShowcase(): void {
    const pivot = new TransformNode('menuShowcasePivot', this.scene);
    pivot.parent = this.player.camera;
    pivot.position.set(0, -0.84, 2.38);

    const palette = createOperatorPalette(this.scene, 'blue', 'showcaseOp');

    const fill = new PointLight('menuShowcaseFillLight', new Vector3(0.85, 1.38, -0.9), this.scene);
    fill.parent = pivot;
    fill.diffuse = new Color3(1.0, 0.96, 0.9);
    fill.specular = new Color3(0.55, 0.56, 0.6);
    fill.intensity = 2.4;
    fill.range = 6.0;
    fill.shadowEnabled = false;

    const rim = new PointLight('menuShowcaseRimLight', new Vector3(-1.05, 1.48, 0.95), this.scene);
    rim.parent = pivot;
    rim.diffuse = new Color3(0.45, 0.75, 1.0);
    rim.specular = new Color3(0.35, 0.45, 0.62);
    rim.intensity = 2.1;
    rim.range = 6.0;
    rim.shadowEnabled = false;

    this.showcasePivot = pivot;
    this.showcasePalette = palette;
    this.showcaseFillLight = fill;
    this.showcaseRimLight = rim;

    this.rebuildMenuShowcaseRig();
  }

  private rebuildMenuShowcaseRig(): void {
    if (!this.showcasePivot || !this.showcasePalette) return;

    if (this.showcaseRig) {
      this.showcaseRig.root.dispose();
      this.showcaseRig.bodyMat.dispose();
      this.showcaseRig.headMat.dispose();
      this.showcaseRig = null;
    }

    const rig = buildOperatorRig(this.scene, {
      id: `menu_showcase_${this.selectedCharacterId}`,
      team: 'blue',
      palette: this.showcasePalette,
      characterId: this.selectedCharacterId,
      menu: true,
      buildAllWeapons: true,
      initialWeaponId: this.weapons.getEquippedGunId(),
      initialCharmId: this.weapons.getKnifeCharmId(),
      isPickableHitboxes: false,
      renderingGroupId: 0,
    });
    rig.root.parent = this.showcasePivot;
    rig.root.rotation.y = Math.PI - 0.34;

    const showcaseMeshes = rig.root.getChildMeshes(false);
    if (this.showcaseFillLight) {
      this.showcaseFillLight.includedOnlyMeshes = showcaseMeshes;
    }
    if (this.showcaseRimLight) {
      this.showcaseRimLight.includedOnlyMeshes = showcaseMeshes;
    }

    this.showcaseRig = rig;
  }

  private updateMenuShowcaseVisuals(): void {
    if (!this.showcasePivot || !this.showcaseRig) return;
    const active =
      this.menuShowcaseVisible &&
      this.sessionMode === 'offline' &&
      this.matchManager.getPhase() === 'menu';

    this.showcasePivot.setEnabled(active);
    this.showcaseFillLight?.setEnabled(active);
    this.showcaseRimLight?.setEnabled(active);

    if (active) {
      this.showcaseRig.motion.loadVisual();
      const displayWeapon =
        this.menuShowcaseFocus === 'knife' ? 'knife' : this.weapons.getEquippedGunId();
      this.showcaseRig.setWeapon(displayWeapon);
      this.showcaseRig.setCharm(this.weapons.getKnifeCharmId());
    }
  }

  private animateMenuShowcase(dt: number): void {
    if (!this.showcasePivot || !this.showcaseRig || !this.showcasePivot.isEnabled()) return;
    const lerp = 1 - Math.exp(-8 * dt);
    this.showcasePivot.position.x +=
      (this.showcaseTargetOffsetX - this.showcasePivot.position.x) * lerp;
    this.showcaseRig.motion.update(dt);
    this.showcaseRig.root.rotation.y =
      Math.PI - 0.34 + Math.sin(this.elapsedTime * 0.6) * 0.16;
  }

  private handlePlayerKillCredit(
    headshot: boolean,
    distanceMeters: number | null,
    victimName?: string,
    fromStreak = false
  ): void {
    const basePoints = KILL_BASE_POINTS;
    const headshotBonus = headshot ? KILL_HEADSHOT_BONUS : 0;
    const streakBonus = this.currentStreak >= KILL_STREAK_MIN_COUNT ? KILL_STREAK_BONUS : 0;
    const totalPoints = basePoints + headshotBonus + streakBonus;

    this.sessionXpEarned += totalPoints;
    const updated = addProgressionReward(totalPoints, {
      totalKills: 1,
      totalHeadshots: headshot ? 1 : 0,
    });
    this.xpTotal = updated.xp;

    const subParts: string[] = [];
    if (victimName) subParts.push(victimName);
    if (distanceMeters !== null && distanceMeters > 0) subParts.push(`${Math.round(distanceMeters)}m`);
    if (streakBonus > 0) subParts.push(`+${streakBonus} STREAK`);

    this.scorePopups = [
      ...this.scorePopups.slice(-3),
      {
        id: ++this.scorePopupSeq,
        points: totalPoints,
        label: headshot ? 'HEADSHOT' : 'ELIMINATED',
        sublabel: subParts.length > 0 ? subParts.join(' · ') : undefined,
        isHeadshot: headshot,
        timestamp: performance.now(),
      },
    ];

    if (!fromStreak && (this.sessionMode === 'offline' || ONLINE_COMBAT.killstreaks)) {
      this.currentStreak += 1;
      const kb = this.settings.keybindings ?? DEFAULT_KEYBINDINGS;
      if (this.currentStreak === KILLSTREAK_THRESHOLDS.uav && !this.unlockedStreaks.uav) {
        this.unlockedStreaks.uav = true;
        this.audio.playKillstreakReady();
        this.pushKillstreakBanner(
          `[${formatKeyCode(kb.streakUav)}] UAV SWEEP READY`,
          'Enemy positions will appear on your radar'
        );
      } else if (
        this.currentStreak === KILLSTREAK_THRESHOLDS.airstrike &&
        !this.unlockedStreaks.airstrike
      ) {
        this.unlockedStreaks.airstrike = true;
        this.audio.playKillstreakReady();
        this.pushKillstreakBanner(
          `[${formatKeyCode(kb.streakBarrage)}] PRECISION BARRAGE READY`,
          'Ordnance support is standing by'
        );
      } else if (
        this.currentStreak === KILLSTREAK_THRESHOLDS.overdrive &&
        !this.unlockedStreaks.overdrive
      ) {
        this.unlockedStreaks.overdrive = true;
        this.audio.playKillstreakReady();
        this.pushKillstreakBanner(
          `[${formatKeyCode(kb.streakOverdrive)}] TACTICAL OVERDRIVE READY`,
          'Speed, reload and armor regen boosted'
        );
      }
    }

    this.emitHudState(true);
  }

  private pushKillstreakBanner(title: string, subtitle: string): void {
    this.killstreakBanner = {
      id: ++this.killstreakBannerSeq,
      title,
      subtitle,
      timestamp: performance.now(),
    };
  }

  private activateKillstreak(slot: 4 | 5 | 6): void {
    if (this.sessionMode === 'multiplayer' && !ONLINE_COMBAT.killstreaks) return;
    if (!this.playerIsAlive || this.getCurrentMatchPhase() !== 'playing') return;

    if (slot === 4 && this.unlockedStreaks.uav) {
      this.unlockedStreaks.uav = false;
      this.uavRemainingSec = UAV_DURATION_SEC;
      this.uavPulseTimer = 0;
      this.audio.playUavSweep();
      this.pushKillstreakBanner('UAV ONLINE', 'Hostile signatures illuminated on radar (20s)');
      this.emitHudState(true);
      return;
    }

    if (slot === 5 && this.unlockedStreaks.airstrike) {
      this.unlockedStreaks.airstrike = false;
      this.audio.playAirstrikeIncoming();
      this.pushKillstreakBanner('PRECISION BARRAGE INBOUND', 'Ordnance impact on forward sector');
      this.launchPrecisionBarrage();
      this.emitHudState(true);
      return;
    }

    if (slot === 6 && this.unlockedStreaks.overdrive) {
      this.unlockedStreaks.overdrive = false;
      this.overdriveRemainingSec = OVERDRIVE_DURATION_SEC;
      this.overdriveHealAccum = 0;
      this.player.setMoveSpeedMultiplier(OVERDRIVE_SPEED_MULTIPLIER);
      this.weapons.setReloadSpeedMultiplier(OVERDRIVE_RELOAD_SPEED_MULTIPLIER);
      this.weapons.resupplyAll();
      this.audio.playOverdriveActivate();
      this.pushKillstreakBanner(
        'TACTICAL OVERDRIVE ENGAGED',
        `${OVERDRIVE_SPEED_MULTIPLIER}x Speed · ${OVERDRIVE_RELOAD_SPEED_MULTIPLIER}x Reload · Armor Regen`
      );
      this.emitHudState(true);
    }
  }

  private launchPrecisionBarrage(): void {
    const pPos = this.player.collider.position;
    this.player.camera.getDirectionToRef(this.forwardAxis, this.tacticalFwdScratch);
    const livingEnemies =
      this.sessionMode === 'offline' ? this.botManager.getLivingEnemyPositions(this.matchManager.getLocalTeam()) : [];
    this.tacticalEffects.launchBarrage(pPos, this.tacticalFwdScratch, livingEnemies);
  }

  private updateArcadeEffects(dt: number): void {
    // UAV timer + radar sweep chime
    if (this.uavRemainingSec > 0) {
      this.uavRemainingSec = Math.max(0, this.uavRemainingSec - dt);
      this.uavPulseTimer += dt;
      if (this.uavPulseTimer >= UAV_PULSE_INTERVAL_SEC && this.uavRemainingSec > 0) {
        this.uavPulseTimer -= UAV_PULSE_INTERVAL_SEC;
        this.audio.playUavSweep();
      }
    }

    // Overdrive timer + passive armor regeneration
    if (this.overdriveRemainingSec > 0) {
      this.overdriveRemainingSec = Math.max(0, this.overdriveRemainingSec - dt);
      if (this.sessionMode === 'offline' && this.playerIsAlive && this.playerHealth < this.playerMaxHealth) {
        this.overdriveHealAccum += OVERDRIVE_REGEN_PER_SEC * dt;
        if (this.overdriveHealAccum >= 1) {
          const heal = Math.floor(this.overdriveHealAccum);
          this.overdriveHealAccum -= heal;
          this.playerHealth = Math.min(this.playerMaxHealth, this.playerHealth + heal);
        }
      }
      if (this.overdriveRemainingSec === 0) {
        this.player.setMoveSpeedMultiplier(1.0);
        this.weapons.setReloadSpeedMultiplier(1.0);
      }
    }

    // Tactical throw cooldown & flash blindness decay
    if (this.tacticalThrowCooldown > 0) {
      this.tacticalThrowCooldown = Math.max(0, this.tacticalThrowCooldown - dt);
    }
    if (this.flashBlindIntensity > 0) {
      this.flashBlindIntensity = Math.max(
        0,
        this.flashBlindIntensity - dt * FLASHBANG_BLIND_DECAY_PER_SEC
      );
    }

    this.tacticalEffects.update(dt);
  }

  private detonateBarrageShell(pos: Vector3): void {
    this.audio.playExplosion();
    const distToPlayer = Vector3.Distance(this.player.collider.position, pos);
    if (distToPlayer < 35) {
      this.player.addCameraShake(Math.max(0.03, 0.16 * (1 - distToPlayer / 35)));
    }

    this.tacticalEffects.spawnBlastVisual(pos, BARRAGE_SPHERE_COLOR, BARRAGE_RING_COLOR);

    if (this.sessionMode === 'offline' && this.matchManager.getPhase() === 'playing') {
      this.botManager.applyAirstrikeDamage(
        pos,
        BARRAGE_BLAST_RADIUS_METERS,
        BARRAGE_DAMAGE,
        (kill) => {
          this.handlePlayerKillCredit(false, kill.distanceMeters, kill.victimName, true);
        }
      );
    }
  }

  private useTacticalEquipment(): void {
    if (!this.playerIsAlive || this.chatOpen) return;
    const playing =
      this.sessionMode === 'offline'
        ? this.matchManager.getPhase() === 'playing'
        : this.mpSnapshot?.phase === 'playing' && !this.mpPaused;
    if (!playing) return;
    if (this.tacticalCharges <= 0 || this.tacticalThrowCooldown > 0) return;

    if (this.sessionMode === 'multiplayer') {
      const kind = onlineEquipment(this.equippedTacticalId);
      this.player.camera.getDirectionToRef(this.forwardAxis, this.tacticalFwdScratch);
      const { x: dx, y: dy, z: dz } = this.tacticalFwdScratch.normalize();
      this.callbacks.onMultiplayerThrow?.({ kind, dx, dy, dz });
      this.tacticalThrowCooldown = TACTICAL_EQUIPMENT[kind].cooldownSec;
      return;
    }
    const cfg = TACTICAL_EQUIPMENT[this.equippedTacticalId];
    this.tacticalCharges -= 1;
    this.tacticalThrowCooldown = cfg.cooldownSec;
    this.audio.playGrenadeThrow();

    this.tacticalOriginScratch.copyFrom(this.player.camera.globalPosition);
    this.player.camera.getDirectionToRef(this.forwardAxis, this.tacticalFwdScratch);
    this.tacticalEffects.spawnProjectile(
      this.equippedTacticalId,
      this.tacticalOriginScratch,
      this.tacticalFwdScratch
    );
    this.emitHudState(true);
  }

  private detonateTacticalGrenade(kind: TacticalEquipmentId, rawPos: Vector3): void {
    const cfg = TACTICAL_EQUIPMENT[kind];
    const pos = this.tacticalPosScratch.set(rawPos.x, Math.max(0.25, rawPos.y), rawPos.z);

    if (kind === 'smoke_grenade') {
      this.audio.playSmokeDeploy();
      this.tacticalEffects.spawnSmokeCloud(pos, cfg.radiusMeters, cfg.durationSec);
      return;
    }

    if (kind === 'flashbang') {
      this.audio.playFlashbangDetonate();
      this.tacticalEffects.spawnBlastVisual(pos, FLASH_SPHERE_COLOR, FLASH_RING_COLOR, 0.34);
      const eyePos = this.player.camera.globalPosition;
      const distToPlayer = Vector3.Distance(eyePos, pos);
      if (this.playerIsAlive && distToPlayer <= cfg.radiusMeters) {
        const toFlash = this.tacticalToFlashScratch.copyFrom(pos).subtractInPlace(eyePos);
        if (toFlash.lengthSquared() > 0.001) {
          toFlash.normalize();
          this.player.camera.getDirectionToRef(this.forwardAxis, this.tacticalLookDirScratch);
          this.tacticalLookDirScratch.normalize();
          const facing = Vector3.Dot(this.tacticalLookDirScratch, toFlash);
          if (facing > -0.2 || distToPlayer < 3.5) {
            const distFactor = 1 - distToPlayer / cfg.radiusMeters;
            const viewFactor = facing > 0.15 ? 1.0 : 0.45;
            this.flashBlindIntensity = Math.min(
              1,
              Math.max(this.flashBlindIntensity, Math.max(0.25, distFactor * viewFactor * 1.2))
            );
          }
        }
        this.player.addCameraShake(0.08);
      }
      if (this.sessionMode === 'offline' && this.matchManager.getPhase() === 'playing') {
        this.botManager.applyTacticalDisruption(pos, cfg.radiusMeters, 'flash', cfg.durationSec);
      }
      this.emitHudState(true);
      return;
    }

    if (kind === 'stun_grenade') {
      this.audio.playStunDetonate();
      this.tacticalEffects.spawnBlastVisual(pos, STUN_SPHERE_COLOR, STUN_RING_COLOR, 0.4);
      const distToPlayer = Vector3.Distance(this.player.collider.position, pos);
      if (distToPlayer < 16) {
        this.player.addCameraShake(0.08 * (1 - distToPlayer / 16));
      }
      if (this.sessionMode === 'offline' && this.matchManager.getPhase() === 'playing') {
        this.botManager.applyTacticalDisruption(pos, cfg.radiusMeters, 'stun', cfg.durationSec);
      }
      return;
    }

    // M67 Frag Grenade
    this.audio.playExplosion();
    this.tacticalEffects.spawnBlastVisual(pos, BARRAGE_SPHERE_COLOR, BARRAGE_RING_COLOR, 0.48);
    const distToPlayer = Vector3.Distance(this.player.collider.position, pos);
    if (distToPlayer < 28) {
      this.player.addCameraShake(Math.max(0.03, 0.18 * (1 - distToPlayer / 28)));
    }
    if (this.sessionMode === 'offline' && this.matchManager.getPhase() === 'playing') {
      this.botManager.applyExplosiveDamage(
        pos,
        cfg.radiusMeters,
        FRAG_GRENADE_DAMAGE,
        cfg.name,
        (kill) => {
          this.handlePlayerKillCredit(false, kill.distanceMeters, kill.victimName, false);
        }
      );
    }
  }

  private awardMatchCompletionXp(won: boolean): void {
    if (this.matchEndXpAwarded) return;
    this.matchEndXpAwarded = true;
    const bonus = won ? MATCH_WIN_XP_BONUS : MATCH_LOSS_XP_BONUS;
    this.sessionXpEarned += bonus;
    const updated = addProgressionReward(bonus, {
      matchesPlayed: 1,
      matchesWon: won ? 1 : 0,
    });
    this.xpTotal = updated.xp;
  }

  private onPlayerEliminatedCleanup(attackerPos: Vector3 | null): void {
    this.closeChatInput(false);
    this.currentStreak = 0;
    this.overdriveRemainingSec = 0;
    this.overdriveHealAccum = 0;
    this.player.setMoveSpeedMultiplier(1.0);
    this.weapons.setReloadSpeedMultiplier(1.0);
    this.player.setDeathLookTarget(attackerPos);
    this.player.setDeadState(true);
    this.player.exitPointerLock();
    this.weapons.setViewModelVisible(false);
    this.weapons.cancelTransientActions();
    this.weapons.clearTransientEffects();
  }

  private resetCombatArcadeState(clearSession: boolean): void {
    this.audio.clearSpatial();
    this.soundGeometry.clear();
    this.currentStreak = 0;
    this.unlockedStreaks = { uav: false, airstrike: false, overdrive: false };
    this.uavRemainingSec = 0;
    this.uavPulseTimer = 0;
    this.overdriveRemainingSec = 0;
    this.overdriveHealAccum = 0;
    this.killstreakBanner = null;
    this.scorePopups = [];
    this.killerBanner = null;
    this.mpKillFeed = [];
    this.damageIndicators = [];
    this.lastDamageTimestamp = 0;
    this.showScoreboard = false;
    this.player.setMoveSpeedMultiplier(1.0);
    this.player.setDeathLookTarget(null);
    this.weapons.setReloadSpeedMultiplier(1.0);
    this.matchManager.clearKillFeed();
    this.tacticalEffects.clear();
    this.onlineSmoke.clear();
    this.tacticalThrowCooldown = 0;
    this.flashBlindIntensity = 0;
    this.stopHighlightReplay(false);

    if (clearSession) {
      this.sessionXpEarned = 0;
      this.matchEndXpAwarded = false;
      this.lastKillClipByKillerId.clear();
      this.latestKillClip = null;
      this.mpActorPoseCache.clear();
      this.highlightReplay.finished = false;
      this.highlightReplay.elapsedSec = 0;
      this.highlightReplay.clip = null;
    }
  }

  private setupPostProcessing(): void {
    if (this.isSoftwareGl) {
      this.scene.imageProcessingConfiguration.toneMappingEnabled = true;
      this.scene.imageProcessingConfiguration.toneMappingType =
        ImageProcessingConfiguration.TONEMAPPING_ACES;
      this.scene.imageProcessingConfiguration.exposure = 1.12;
      this.scene.imageProcessingConfiguration.contrast = 1.18;
      this.renderPipeline = null;
      return;
    }
    const pipeline = new DefaultRenderingPipeline(
      'fpsPostProcess',
      true,
      this.scene,
      [this.player.camera]
    );
    pipeline.imageProcessingEnabled = true;
    pipeline.imageProcessing.toneMappingEnabled = true;
    pipeline.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    pipeline.imageProcessing.exposure = 1.12;
    pipeline.imageProcessing.contrast = 1.18;
    pipeline.imageProcessing.vignetteColor = new Color4(0.01, 0.015, 0.025, 0);
    pipeline.fxaaEnabled = true;
    pipeline.sharpenEnabled = true;
    pipeline.sharpen.edgeAmount = 0.16;
    pipeline.sharpen.colorAmount = 0.9;
    pipeline.imageProcessing.vignetteEnabled = true;
    pipeline.imageProcessing.vignetteWeight = 0.82;
    pipeline.imageProcessing.vignetteStretch = 0.46;
    this.renderPipeline = pipeline;
  }

  private applyMapColorGrading(exposure = 1.12, contrast = 1.18): void {
    if (this.renderPipeline) {
      this.renderPipeline.imageProcessing.exposure = exposure;
      this.renderPipeline.imageProcessing.contrast = contrast;
      return;
    }
    this.scene.imageProcessingConfiguration.exposure = exposure;
    this.scene.imageProcessingConfiguration.contrast = contrast;
  }

  private static detectSoftwareWebGl(engine: Engine): boolean {
    try {
      const glInfo = engine.getGlInfo?.();
      const infoRenderer = String(glInfo?.renderer ?? '');
      if (/swiftshader|llvmpipe|softpipe|software/i.test(infoRenderer)) {
        return true;
      }
      const gl = (engine as unknown as { _gl?: WebGLRenderingContext })._gl;
      if (!gl) return false;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) {
        const unmasked = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) ?? '');
        if (/swiftshader|llvmpipe|softpipe|software/i.test(unmasked)) return true;
      }
      const renderer = String(gl.getParameter(gl.RENDERER) ?? '');
      return /swiftshader|llvmpipe|softpipe|software/i.test(renderer);
    } catch {
      return false;
    }
  }

  private applyGraphicsQuality(quality: GraphicsQuality): void {
    if (this.isSoftwareGl) {
      this.mapManager.setCloudDriftEnabled(false);
      this.engine.setHardwareScalingLevel(quality === 'LOW' ? 1.75 : 1.5);
      this.scene.shadowsEnabled = false;
      this.sunLight.shadowEnabled = false;
      this.player.camera.maxZ = quality === 'LOW' ? 180 : 240;
      if (this.renderPipeline) {
        this.renderPipeline.samples = 1;
        this.renderPipeline.fxaaEnabled = false;
        this.renderPipeline.bloomEnabled = false;
        this.renderPipeline.sharpenEnabled = false;
        this.renderPipeline.chromaticAberrationEnabled = false;
        this.renderPipeline.imageProcessing.vignetteEnabled = false;
      }
      this.weapons.setGraphicsQuality(quality);
      this.botManager.setGraphicsQuality(quality);
      this.remoteRenderer.setGraphicsQuality(quality);
      return;
    }

    const dprScale = 1 / Math.min(window.devicePixelRatio || 1, 2);
    this.mapManager.setCloudDriftEnabled(quality !== 'LOW');
    if (quality === 'LOW') {
      this.engine.setHardwareScalingLevel(1.5);
      this.scene.shadowsEnabled = false;
      this.sunLight.shadowEnabled = false;
      this.player.camera.maxZ = 180;
      if (this.renderPipeline) {
        this.renderPipeline.samples = 1;
        this.renderPipeline.fxaaEnabled = false;
        this.renderPipeline.bloomEnabled = false;
        this.renderPipeline.sharpenEnabled = false;
        this.renderPipeline.chromaticAberrationEnabled = false;
        this.renderPipeline.imageProcessing.vignetteEnabled = false;
      }
    } else if (quality === 'MEDIUM') {
      this.engine.setHardwareScalingLevel(1.0);
      this.scene.shadowsEnabled = true;
      this.sunLight.shadowEnabled = true;
      this.player.camera.maxZ = 250;
      if (this.shadowGenerator) {
        this.shadowGenerator.usePercentageCloserFiltering = true;
        this.shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_LOW;
        const shadowMap = this.shadowGenerator.getShadowMap();
        if (shadowMap) shadowMap.refreshRate = 2;
      }
      if (this.renderPipeline) {
        this.renderPipeline.samples = 1;
        this.renderPipeline.fxaaEnabled = true;
        this.renderPipeline.bloomEnabled = true;
        this.renderPipeline.bloomThreshold = 0.84;
        this.renderPipeline.bloomWeight = 0.32;
        this.renderPipeline.bloomKernel = 48;
        this.renderPipeline.bloomScale = 0.5;
        this.renderPipeline.sharpenEnabled = false;
        this.renderPipeline.chromaticAberrationEnabled = false;
        this.renderPipeline.imageProcessing.vignetteEnabled = true;
        this.renderPipeline.imageProcessing.vignetteWeight = 1.05;
        this.renderPipeline.imageProcessing.vignetteStretch = 0.5;
      }
    } else {
      this.engine.setHardwareScalingLevel(dprScale);
      this.scene.shadowsEnabled = true;
      this.sunLight.shadowEnabled = true;
      this.player.camera.maxZ = 300;
      if (this.shadowGenerator) {
        this.shadowGenerator.usePercentageCloserFiltering = true;
        this.shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
        const shadowMap = this.shadowGenerator.getShadowMap();
        if (shadowMap) shadowMap.refreshRate = 1;
      }
      if (this.renderPipeline) {
        this.renderPipeline.samples = 2;
        this.renderPipeline.fxaaEnabled = true;
        this.renderPipeline.bloomEnabled = true;
        this.renderPipeline.bloomThreshold = 0.84;
        this.renderPipeline.bloomWeight = 0.38;
        this.renderPipeline.bloomKernel = 64;
        this.renderPipeline.bloomScale = 0.5;
        this.renderPipeline.sharpenEnabled = true;
        this.renderPipeline.sharpen.edgeAmount = 0.18;
        this.renderPipeline.sharpen.colorAmount = 1.0;
        this.renderPipeline.chromaticAberrationEnabled = true;
        this.renderPipeline.chromaticAberration.aberrationAmount = 6;
        this.renderPipeline.chromaticAberration.radialIntensity = 0.55;
        this.renderPipeline.imageProcessing.vignetteEnabled = true;
        this.renderPipeline.imageProcessing.vignetteWeight = 1.25;
        this.renderPipeline.imageProcessing.vignetteStretch = 0.45;
      }
    }
    this.weapons.setGraphicsQuality(quality);
    this.botManager.setGraphicsQuality(quality);
    this.remoteRenderer.setGraphicsQuality(quality);
  }

  private getCurrentMatchPhase(): MatchPhase {
    if (this.sessionMode === 'multiplayer' && this.mpSnapshot) {
      if (this.mpSnapshot.phase === 'ended') return 'ended';
      if (this.mpSnapshot.phase === 'playing') return this.mpPaused ? 'paused' : 'playing';
      return 'menu';
    }
    return this.matchManager.getPhase();
  }

  public selectGun(id: GunId): { switchedImmediately: boolean } {
    const phase = this.getCurrentMatchPhase();
    const outcome = applyGunSelection(
      {
        equippedGunId: this.weapons.getEquippedGunId(),
        queuedGunId: this.weapons.getQueuedGunId(),
        activeSlot: this.weapons.getActiveSlot(),
      },
      normalizeGunId(id),
      phase,
      this.playerIsAlive
    );

    if (outcome.switchedImmediately) {
      this.weapons.setEquippedGun(outcome.loadout.equippedGunId);
    } else {
      this.weapons.setQueuedGun(outcome.loadout.queuedGunId);
    }
    this.updateMenuShowcaseVisuals();
    this.emitHudState(true);
    return { switchedImmediately: outcome.switchedImmediately };
  }

  public selectCharacter(
    id: CharacterId,
    equipSignatureGun = true
  ): { characterId: CharacterId; signatureGunId: GunId | null; switchedImmediately: boolean } {
    const normalized = normalizeCharacterId(id);
    this.queuedCharacterId = normalized;
    if (normalized !== this.selectedCharacterId) {
      this.selectedCharacterId = normalized;
      this.rebuildMenuShowcaseRig();
    }

    const phase = this.getCurrentMatchPhase();
    const outcome = applyCharacterSelection(
      {
        equippedGunId: this.weapons.getEquippedGunId(),
        queuedGunId: this.weapons.getQueuedGunId(),
        activeSlot: this.weapons.getActiveSlot(),
      },
      normalized,
      equipSignatureGun,
      phase,
      this.playerIsAlive
    );

    if (outcome.gunOutcome) {
      if (outcome.gunOutcome.switchedImmediately) {
        this.weapons.setEquippedGun(outcome.gunOutcome.loadout.equippedGunId);
      } else {
        this.weapons.setQueuedGun(outcome.gunOutcome.loadout.queuedGunId);
      }
    }

    this.updateMenuShowcaseVisuals();
    this.emitHudState(true);
    return {
      characterId: outcome.characterId,
      signatureGunId: outcome.signatureGunId,
      switchedImmediately: outcome.gunOutcome?.switchedImmediately ?? false,
    };
  }

  public applyQueuedCharacterAndGunOnRespawn(): void {
    const nextCharacterId = normalizeCharacterId(this.queuedCharacterId, this.selectedCharacterId);
    const resolved = resolveAtomicRespawnLoadout(nextCharacterId, {
      equippedGunId: this.weapons.getEquippedGunId(),
      queuedGunId: this.weapons.getQueuedGunId(),
      activeSlot: this.weapons.getActiveSlot(),
    });
    const nextCharacter = resolved.characterId;
    const characterChanged = nextCharacterId !== this.selectedCharacterId;
    if (characterChanged) {
      this.selectedCharacterId = nextCharacter;
      this.rebuildMenuShowcaseRig();
    }
    this.weapons.applyQueuedGunOnRespawn();
  }

  public getSelectedCharacterId(): CharacterId {
    return this.selectedCharacterId;
  }

  public selectKnifeCharm(id: KnifeCharmId): void {
    this.weapons.setKnifeCharm(normalizeKnifeCharmId(id));
    this.updateMenuShowcaseVisuals();
    this.emitHudState(true);
  }

  public selectTacticalEquipment(id: TacticalEquipmentId): { switchedImmediately: boolean } {
    const phase = this.getCurrentMatchPhase();
    const outcome = applyTacticalEquipmentSelection(
      {
        equippedTacticalId: this.equippedTacticalId,
        queuedTacticalId: this.queuedTacticalId,
      },
      normalizeTacticalEquipmentId(id),
      phase,
      this.playerIsAlive
    );

    this.equippedTacticalId = outcome.loadout.equippedTacticalId;
    this.queuedTacticalId = outcome.loadout.queuedTacticalId;
    if (outcome.switchedImmediately) {
      this.tacticalCharges = TACTICAL_EQUIPMENT[this.equippedTacticalId].chargesPerSpawn;
    }
    this.emitHudState(true);
    return { switchedImmediately: outcome.switchedImmediately };
  }

  public selectWeapon(id: WeaponId): void {
    if (id === 'knife') {
      this.weapons.selectSlot(2);
      this.emitHudState(true);
      return;
    }
    this.selectGun(id);
  }

  private handleDeadGunHotkey(gunIndex: number): void {
    const phase = this.getCurrentMatchPhase();
    if (canSwitchGunImmediately(phase, this.playerIsAlive) && gunIndex >= 1 && gunIndex <= GUN_IDS.length) {
      const nextGun = GUN_IDS[gunIndex - 1];
      this.selectGun(nextGun);
      this.callbacks.onGunPersistedChange?.(nextGun);
      this.audio.playReloadMagIn();
    }
  }

  private tickMultiplayerFrame(dt: number): void {
    const phase = this.mpSnapshot?.phase ?? 'lobby';
    if (phase === 'lobby') {
      const target = this.mapManager.getCurrentDefinition().previewCameraTarget;
      this.player.updateOrbitCamera(target, this.elapsedTime);
      return;
    }

    if (phase === 'ended' && this.highlightReplay.isPlaying) {
      this.updateHighlightReplay(dt);
      return;
    }

    const activeCfg = this.weapons.getActiveConfig();
    this.player.update(dt, activeCfg.adsFovRatio);
    this.weapons.update(dt);
    if (phase === 'playing') this.syncSoundListener();
    this.remoteRenderer.update(dt);
    this.pingSystem.update(dt, this.player.camera, this.resolveRemotePingTarget);
    this.updateArcadeEffects(dt);

    if (phase === 'playing' && this.mpSnapshot) {
      const mpMode = normalizeGameMode(this.mpSnapshot.mode, this.gameMode);
      if (!this.playerIsAlive) {
        if (mpMode === 'bomb') {
          this.playerRespawnTimer = 0;
        } else if (this.playerRespawnTimer > 0) {
          this.playerRespawnTimer = Math.max(0, this.playerRespawnTimer - dt);
        }
      }
      this.updateBombVisualsAndAudio(
        dt,
        mpMode === 'bomb' ? (this.mpSnapshot.bombState ?? null) : null
      );
      if (mpMode === 'bomb') {
        const holdingE = !this.mpPaused && this.player.isInteractHeld();
        if (holdingE !== this.lastSentBombInteract) {
          this.lastSentBombInteract = holdingE;
          this.callbacks.onMultiplayerBombInteract?.(holdingE);
        }
      } else if (this.lastSentBombInteract) {
        this.lastSentBombInteract = false;
        this.callbacks.onMultiplayerBombInteract?.(false);
      }
    } else if (this.lastSentBombInteract) {
      this.lastSentBombInteract = false;
      this.callbacks.onMultiplayerBombInteract?.(false);
    }

    const now = performance.now();
    if (this.mpKillFeed.length > 0) {
      let hasExpired = false;
      for (let i = 0; i < this.mpKillFeed.length; i++) {
        if (now - this.mpKillFeed[i].timestamp >= KILLFEED_RETENTION_MS) {
          hasExpired = true;
          break;
        }
      }
      if (hasExpired) {
        this.mpKillFeed = this.mpKillFeed.filter(
          (k) => now - k.timestamp < KILLFEED_RETENTION_MS
        );
      }
    }

    if (phase === 'playing' && this.playerIsAlive && now - this.lastMoveSendTime >= MOVE_SEND_INTERVAL_MS) {
      this.lastMoveSendTime = now;
      const pos = this.player.collider.position;
      this.callbacks.onMultiplayerMove?.(
        pos.x,
        Math.max(0, pos.y - 0.9),
        pos.z,
        this.player.camera.rotation.y,
        this.player.camera.rotation.x,
        activeCfg.id,
        this.selectedCharacterId,
        this.player.getStance()
      );
    }
  }

  private updateOfflineMatchTick(dt: number): void {
    const phase = this.matchManager.getPhase();
    if (phase !== 'playing') return;

    this.matchManager.update(dt);
    this.updateArcadeEffects(dt);

    if (this.matchManager.consumePendingRoundReset()) {
      this.tacticalEffects.clearSmoke();
      const def = this.mapManager.getCurrentDefinition();
      const side = this.matchManager.getLocalTeam();
      const spawn = (side === 'blue' ? def.blueSpawns : def.redSpawns)[0];
      this.resetPlayerForLife(spawn, side === 'blue' ? 0 : Math.PI);
      this.botManager.resetBotsForNewRound();
      this.applyQueuedCharacterAndGunOnRespawn();
      this.weapons.resetForNewMatch();
      this.weapons.setViewModelVisible(true);
      this.lastBombPhase = 'unplanted';
      this.bombBeepCooldown = 0;
      if (!this.player.getIsPointerLocked()) {
        this.matchManager.setPhase('paused');
        this.emitHudState(true);
        return;
      }
      this.emitHudState(true);
    }

    if (this.gameMode === 'bomb') {
      const pos = this.player.collider.position;
      this.matchManager.updateBombInteraction(
        {
          id: 'player',
          team: this.matchManager.getLocalTeam(),
          x: pos.x,
          y: Math.max(0, pos.y - 0.9),
          z: pos.z,
          isAlive: this.playerIsAlive,
        },
        this.player.isInteractHeld(),
        dt
      );
      this.updateBombVisualsAndAudio(dt, this.matchManager.getBombState());
    } else {
      this.updateBombVisualsAndAudio(dt, null);
    }

    // Dismiss onboarding overlay on first player movement
    if (this.showOnboarding && this.player.getHorizontalSpeed() > 0.3) {
      this.showOnboarding = false;
      this.onboardingDismissed = true;
    }

    // Low-health heartbeat audio pulse (~1Hz when alive and health ≤ 25)
    if (this.playerIsAlive && this.playerHealth <= LOW_HEALTH_THRESHOLD) {
      this.heartbeatCooldown -= dt;
      if (this.heartbeatCooldown <= 0) {
        this.audio.playHeartbeatPulse();
        this.heartbeatCooldown = LOW_HEALTH_HEARTBEAT_INTERVAL_SEC;
      }
    } else {
      this.heartbeatCooldown = 0;
    }

    if (this.matchManager.getPhase() === 'ended') {
      this.closeChatInput(false);
      const snap = this.matchManager.getSnapshot();
      const playerWon =
        snap.mode === 'ffa' ? snap.winnerParticipantId === 'player' : snap.winner === this.matchManager.getLocalTeam();
      this.awardMatchCompletionXp(playerWon);
      this.player.setCanControl(false);
      this.player.exitPointerLock();
      this.weapons.cancelTransientActions();
      this.weapons.setViewModelVisible(false);
      this.emitHudState(true);
      return;
    }

    if (this.playerSpawnProtection > 0) {
      this.playerSpawnProtection = Math.max(0, this.playerSpawnProtection - dt);
    }

    if (!this.playerIsAlive) {
      if (this.gameMode === 'bomb') {
        this.playerRespawnTimer = 0;
        this.matchManager.setParticipantAlive('player', false, 0);
        return;
      }

      this.playerRespawnTimer = Math.max(0, this.playerRespawnTimer - dt);
      this.matchManager.setParticipantAlive('player', false, this.playerRespawnTimer);
    }
  }

  public respawnLocalPlayer(): boolean {
    if (this.playerIsAlive) return false;
    const activeMode =
      this.sessionMode === 'multiplayer'
        ? normalizeGameMode(this.mpSnapshot?.mode, this.gameMode)
        : this.matchManager.getMode();
    if (activeMode === 'bomb') return false;

    if (this.sessionMode === 'multiplayer') {
      if (this.mpSnapshot?.phase !== 'playing') return false;
      if (this.playerRespawnTimer > 0.05) return false;
      this.mpPaused = false;
      const queuedGun = this.weapons.getQueuedGunId();
      this.callbacks.onMultiplayerRespawnRequest?.(queuedGun);
      this.player.setCanControl(true);
      this.player.requestPointerLock();
      this.emitHudState(true);
      return true;
    }

    const offlinePhase = this.matchManager.getPhase();
    if (offlinePhase === 'menu' || offlinePhase === 'ended') return false;
    if (this.playerRespawnTimer > 0.05) return false;
    if (offlinePhase === 'paused') {
      this.matchManager.setPhase('playing');
    }

    const spawn = this.botManager.pickBestSpawn(this.matchManager.getLocalTeam(), 'player');
    const toCenterYaw = Math.atan2(-spawn.x, -spawn.z);
    this.resetPlayerForLife(spawn, toCenterYaw);
    this.applyQueuedCharacterAndGunOnRespawn();
    this.weapons.setViewModelVisible(true);
    this.player.setCanControl(true);
    this.player.requestPointerLock();
    this.emitHudState(true);
    return true;
  }

  private handleOfflinePlayerDamaged(
    damage: number,
    attackerId: string,
    attackerName: string,
    weaponName: string,
    headshot: boolean,
    distanceMeters: number,
    attackerPos: Vector3,
    attackerHpRemaining: number
  ): void {
    if (!this.playerIsAlive || this.matchManager.getPhase() !== 'playing') return;
    if (this.playerSpawnProtection > 0) return;

    this.playerHealth = Math.max(0, this.playerHealth - damage);
    this.lastDamageTimestamp = performance.now();
    const sanitizedPos = this.sanitizeAttackerPosition(attackerPos);
    if (sanitizedPos) {
      this.pushDamageIndicator(sanitizedPos);
    }
    this.audio.playPlayerHurt();

    if (this.playerHealth > 0) {
      this.player.applyDamageImpact(damage, sanitizedPos, headshot === true);
    } else {
      const mode = this.matchManager.getMode();
      this.playerIsAlive = false;
      this.playerRespawnTimer =
        mode === 'bomb'
          ? 0
          : mode === 'ffa'
            ? FFA_RESPAWN_DELAY_SEC
            : RESPAWN_DELAY_SEC;
      this.lastKillerName = attackerName;
      this.lastKillerWeapon = weaponName;
      this.killerBanner = {
        name: attackerName,
        team: this.botManager.getActorSnapshot(attackerId)?.team ?? (this.matchManager.getLocalTeam() === 'blue' ? 'red' : 'blue'),
        weaponName,
        distanceMeters,
        headshot,
        killerHpRemaining: attackerHpRemaining,
      };
      this.onPlayerEliminatedCleanup(sanitizedPos);
      this.matchManager.recordKill(attackerId, 'player', weaponName, headshot, distanceMeters);
      this.captureOfflinePlayerDeathClip(
        attackerId,
        attackerName,
        weaponName,
        headshot,
        distanceMeters,
        sanitizedPos
      );

      if (this.matchManager.getPhase() === 'ended') {
        const snap = this.matchManager.getSnapshot();
        const playerWon =
          snap.mode === 'ffa' ? snap.winnerParticipantId === 'player' : snap.winner === this.matchManager.getLocalTeam();
        this.awardMatchCompletionXp(playerWon);
        this.player.setCanControl(false);
        this.player.exitPointerLock();
      }
      this.emitHudState(true);
    }
  }

  private sanitizeAttackerPosition(
    rawPos?: Vector3 | null,
    rawX?: number,
    rawY?: number,
    rawZ?: number
  ): Vector3 | null {
    let x: number;
    let y: number;
    let z: number;

    if (rawPos && typeof rawPos.x === 'number' && typeof rawPos.z === 'number') {
      x = rawPos.x;
      y = typeof rawPos.y === 'number' ? rawPos.y : 0;
      z = rawPos.z;
    } else if (typeof rawX === 'number' && typeof rawZ === 'number') {
      x = rawX;
      y = typeof rawY === 'number' ? rawY : 0;
      z = rawZ;
    } else {
      return null;
    }

    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      return null;
    }

    const playerPos = this.player?.collider?.position;
    if (!playerPos || !Number.isFinite(playerPos.x) || !Number.isFinite(playerPos.z)) {
      return null;
    }

    const dx = x - playerPos.x;
    const dz = z - playerPos.z;

    if (Math.abs(dx) > 2000 || Math.abs(dz) > 2000) {
      return null;
    }

    const distSq = dx * dx + dz * dz;
    if (distSq < 0.01 || distSq > 4000000) {
      return null;
    }

    return new Vector3(x, y, z);
  }

  private pushDamageIndicator(attackerPos: Vector3): void {
    const pPos = this.player.collider.position;
    const dx = attackerPos.x - pPos.x;
    const dz = attackerPos.z - pPos.z;
    if (dx * dx + dz * dz < 0.01) return;

    const attackerBearing = Math.atan2(dx, dz);
    const relativeRad = attackerBearing - this.player.getYawRad();
    const angleDeg = (relativeRad * 180) / Math.PI;

    const now = performance.now();
    this.damageIndicators = [
      ...this.damageIndicators.filter((d) => now - d.timestamp < DAMAGE_INDICATOR_DURATION_MS).slice(-4),
      { id: ++this.damageIndicatorSeq, angleDeg, timestamp: now },
    ];
  }

  private resetPlayerForLife(spawnPos: Vector3, yawRad: number): void {
    this.closeChatInput(false);
    this.playerHealth = this.playerMaxHealth;
    this.playerIsAlive = true;
    this.playerRespawnTimer = 0;
    this.playerSpawnProtection = PLAYER_SPAWN_PROTECTION_SEC;
    this.lastKillerName = null;
    this.lastKillerWeapon = null;
    this.killerBanner = null;
    this.damageIndicators = [];
    const resolvedTac = resolveRespawnTacticalEquipment({
      equippedTacticalId: this.equippedTacticalId,
      queuedTacticalId: this.queuedTacticalId,
    });
    this.equippedTacticalId = this.sessionMode === 'multiplayer'
      ? onlineEquipment(resolvedTac.equippedTacticalId)
      : resolvedTac.equippedTacticalId;
    this.queuedTacticalId = resolvedTac.queuedTacticalId;
    this.tacticalCharges = TACTICAL_EQUIPMENT[this.equippedTacticalId].chargesPerSpawn;
    this.tacticalThrowCooldown = 0;
    this.flashBlindIntensity = 0;
    this.player.setDeathLookTarget(null);
    this.player.spawnAt(spawnPos, yawRad);
    this.weapons.setViewModelVisible(true);
    if (this.sessionMode === 'offline') {
      this.matchManager.setParticipantAlive('player', true, 0);
    }
  }

  private setupLighting(): void {
    this.hemiLight = new HemisphericLight('hemiLight', new Vector3(0.15, 1, 0.2), this.scene);
    this.hemiLight.intensity = 0.62;
    this.hemiLight.diffuse = new Color3(0.84, 0.9, 0.98);
    this.hemiLight.groundColor = new Color3(0.18, 0.19, 0.22);

    this.sunLight = new DirectionalLight('sunLight', new Vector3(-0.48, -0.82, -0.32), this.scene);
    this.sunLight.position = new Vector3(24, 38, 18);
    this.sunLight.intensity = 1.72;
    this.sunLight.diffuse = new Color3(1.0, 0.94, 0.85);
    this.sunLight.shadowMinZ = 2;
    this.sunLight.shadowMaxZ = 120;
    this.sunLight.autoUpdateExtends = false;
    this.sunLight.orthoLeft = -40;
    this.sunLight.orthoRight = 40;
    this.sunLight.orthoTop = 40;
    this.sunLight.orthoBottom = -40;

    if (!this.isSoftwareGl) {
      this.shadowGenerator = new ShadowGenerator(2048, this.sunLight);
      this.shadowGenerator.usePercentageCloserFiltering = true;
      this.shadowGenerator.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
      this.shadowGenerator.bias = 0.0006;
      this.shadowGenerator.normalBias = 0.015;
    } else {
      this.sunLight.shadowEnabled = false;
      this.shadowGenerator = null;
    }

    this.rimLight = new DirectionalLight('rimLight', new Vector3(0.5, -0.4, 0.6), this.scene);
    this.rimLight.intensity = 0.34;
    this.rimLight.diffuse = new Color3(0.58, 0.76, 0.98);

    // Soft cool fill keeps operators readable in shadow while preserving
    // directional contrast and metallic edge highlights.
    this.coolFillLight = new DirectionalLight('coolFillLight', new Vector3(-0.7, -0.25, 0.55), this.scene);
    this.coolFillLight.intensity = 0.18;
    this.coolFillLight.diffuse = new Color3(0.34, 0.52, 0.82);
    this.coolFillLight.specular = new Color3(0.14, 0.22, 0.38);
  }

  private clearBombVisuals(): void {
    if (this.bombSiteVisualRoot) {
      this.bombSiteVisualRoot.dispose();
      this.bombSiteVisualRoot = null;
    }
    for (const mat of this.bombSiteVisualMaterials) {
      mat.dispose();
    }
    this.bombSiteVisualMaterials = [];

    if (this.plantedBombRoot) {
      this.plantedBombRoot.dispose();
      this.plantedBombRoot = null;
    }
    for (const mat of this.plantedBombMaterials) {
      mat.dispose();
    }
    this.plantedBombMaterials = [];
    this.plantedBombLedMat = null;
    this.lastBombPhase = 'unplanted';
    this.bombBeepCooldown = 0;
  }

  private rebuildBombVisuals(mapDef: MapDefinition, active: boolean): void {
    this.clearBombVisuals();
    if (!active || !mapDef.bombSites || mapDef.bombSites.length === 0) {
      return;
    }

    const siteRoot = new TransformNode('bombSiteVisualRoot', this.scene);
    this.bombSiteVisualRoot = siteRoot;

    for (const site of mapDef.bombSites) {
      const baseColor =
        site.id === 'A' ? new Color3(0.96, 0.62, 0.08) : new Color3(0.06, 0.78, 0.92);

      const ringMat = new StandardMaterial(`bombSiteRingMat_${site.id}`, this.scene);
      ringMat.disableLighting = true;
      ringMat.diffuseColor = Color3.Black();
      ringMat.emissiveColor = baseColor;
      ringMat.alpha = 0.72;
      this.bombSiteVisualMaterials.push(ringMat);

      const ring = MeshBuilder.CreateTorus(
        `bombSiteRing_${site.id}`,
        { diameter: site.radius * 2, thickness: 0.09, tessellation: 48 },
        this.scene
      );
      ring.parent = siteRoot;
      ring.position.set(site.position.x, site.position.y + 0.05, site.position.z);
      ring.material = ringMat;
      ring.isPickable = false;
      ring.checkCollisions = false;

      const discMat = new StandardMaterial(`bombSiteDiscMat_${site.id}`, this.scene);
      discMat.disableLighting = true;
      discMat.diffuseColor = Color3.Black();
      discMat.emissiveColor = baseColor;
      discMat.alpha = 0.09;
      discMat.backFaceCulling = false;
      this.bombSiteVisualMaterials.push(discMat);

      const disc = MeshBuilder.CreateDisc(
        `bombSiteDisc_${site.id}`,
        { radius: site.radius, tessellation: 48 },
        this.scene
      );
      disc.parent = siteRoot;
      disc.position.set(site.position.x, site.position.y + 0.025, site.position.z);
      disc.rotation.x = Math.PI * 0.5;
      disc.material = discMat;
      disc.isPickable = false;
      disc.checkCollisions = false;

      const beaconMat = new StandardMaterial(`bombSiteBeaconMat_${site.id}`, this.scene);
      beaconMat.disableLighting = true;
      beaconMat.diffuseColor = Color3.Black();
      beaconMat.emissiveColor = baseColor;
      beaconMat.alpha = 0.22;
      beaconMat.disableDepthWrite = true;
      this.bombSiteVisualMaterials.push(beaconMat);

      const beacon = MeshBuilder.CreateCylinder(
        `bombSiteBeacon_${site.id}`,
        { height: 3.4, diameterTop: 0.14, diameterBottom: 0.48, tessellation: 12 },
        this.scene
      );
      beacon.parent = siteRoot;
      beacon.position.set(site.position.x, site.position.y + 1.7, site.position.z);
      beacon.material = beaconMat;
      beacon.isPickable = false;
      beacon.checkCollisions = false;
    }

    // 3D Planted C4 Satchel Mesh
    const bombRoot = new TransformNode('plantedBombRoot', this.scene);
    const bodyMat = new StandardMaterial('plantedBombBodyMat', this.scene);
    bodyMat.diffuseColor = new Color3(0.18, 0.2, 0.17);
    bodyMat.specularColor = new Color3(0.15, 0.16, 0.16);
    this.plantedBombMaterials.push(bodyMat);

    const screenMat = new StandardMaterial('plantedBombScreenMat', this.scene);
    screenMat.disableLighting = true;
    screenMat.emissiveColor = new Color3(0.14, 0.85, 0.45);
    this.plantedBombMaterials.push(screenMat);

    const ledMat = new StandardMaterial('plantedBombLedMat', this.scene);
    ledMat.disableLighting = true;
    ledMat.emissiveColor = new Color3(1.8, 0.18, 0.12);
    this.plantedBombMaterials.push(ledMat);
    this.plantedBombLedMat = ledMat;

    const casing = MeshBuilder.CreateBox(
      'plantedBombCasing',
      { width: 0.42, height: 0.14, depth: 0.28 },
      this.scene
    );
    casing.parent = bombRoot;
    casing.position.y = 0.07;
    casing.material = bodyMat;
    casing.isPickable = false;
    casing.checkCollisions = false;

    const keypad = MeshBuilder.CreateBox(
      'plantedBombKeypad',
      { width: 0.2, height: 0.03, depth: 0.14 },
      this.scene
    );
    keypad.parent = bombRoot;
    keypad.position.set(0, 0.15, 0.02);
    keypad.material = screenMat;
    keypad.isPickable = false;
    keypad.checkCollisions = false;

    const antenna = MeshBuilder.CreateCylinder(
      'plantedBombAntenna',
      { height: 0.24, diameter: 0.025, tessellation: 8 },
      this.scene
    );
    antenna.parent = bombRoot;
    antenna.position.set(0.14, 0.22, -0.08);
    antenna.material = bodyMat;
    antenna.isPickable = false;
    antenna.checkCollisions = false;

    const led = MeshBuilder.CreateSphere(
      'plantedBombLed',
      { diameter: 0.075, segments: 8 },
      this.scene
    );
    led.parent = bombRoot;
    led.position.set(-0.12, 0.16, -0.06);
    led.material = ledMat;
    led.isPickable = false;
    led.checkCollisions = false;

    bombRoot.setEnabled(false);
    this.plantedBombRoot = bombRoot;
  }

  private updateBombVisualsAndAudio(dt: number, bombState: BombStateSnapshot | null): void {
    if (!bombState || this.gameMode !== 'bomb') {
      if (this.plantedBombRoot?.isEnabled()) {
        this.plantedBombRoot.setEnabled(false);
      }
      this.lastBombPhase = 'unplanted';
      this.bombBeepCooldown = 0;
      return;
    }

    if (bombState.phase === 'planted' && this.lastBombPhase !== 'planted') {
      this.audio.playBombPlanted();
      this.bombBeepCooldown = 0.25;
    } else if (bombState.phase === 'defused' && this.lastBombPhase !== 'defused') {
      this.audio.playBombDefused();
    } else if (bombState.phase === 'detonated' && this.lastBombPhase !== 'detonated') {
      this.audio.playBombExplosion();
      this.player.addCameraShake(0.28);
    }
    this.lastBombPhase = bombState.phase;

    if (this.plantedBombRoot) {
      if (bombState.phase === 'planted' || bombState.phase === 'detonated') {
        this.plantedBombRoot.position.set(bombState.plantX, bombState.plantY, bombState.plantZ);
        this.plantedBombRoot.setEnabled(true);
      } else {
        this.plantedBombRoot.setEnabled(false);
      }
    }

    if (bombState.phase === 'planted') {
      const urgency = Math.max(
        0,
        Math.min(1, 1 - bombState.detonateRemainingSec / BOMB_DETONATE_DURATION_SEC)
      );
      this.bombBeepCooldown -= dt;
      if (this.bombBeepCooldown <= 0) {
        this.audio.playBombBeep(urgency);
        this.bombBeepCooldown = Math.max(
          0.16,
          0.15 + (bombState.detonateRemainingSec / BOMB_DETONATE_DURATION_SEC) * 0.85
        );
      }
      if (this.plantedBombLedMat) {
        const pulse = Math.sin(this.elapsedTime * (8 + urgency * 18)) > 0 ? 2.4 : 0.25;
        this.plantedBombLedMat.emissiveColor.set(pulse, 0.12, 0.08);
      }
    }
  }

  private buildBombSiteHudMarkers(bombState: BombStateSnapshot | null): BombSiteHudMarker[] {
    if (this.gameMode !== 'bomb') return [];
    const def = this.mapManager.getCurrentDefinition();
    const sites = def.bombSites ?? [];
    if (sites.length === 0) return [];

    const viewportWidth = this.engine.getRenderWidth();
    const viewportHeight = this.engine.getRenderHeight();
    if (viewportWidth <= 0 || viewportHeight <= 0) return [];

    const transformMatrix = this.scene.getTransformMatrix();
    this.bombProjViewport.x = 0;
    this.bombProjViewport.y = 0;
    this.bombProjViewport.width = 1;
    this.bombProjViewport.height = 1;
    this.bombProjViewport.toGlobalToRef(
      viewportWidth,
      viewportHeight,
      this.bombGlobalViewport
    );

    const camPos = this.player.camera.globalPosition;
    this.player.camera.getDirectionToRef(this.forwardAxis, this.bombForwardScratch);

    const markers = sites.map((site) => {
      const isPlantedHere = Boolean(
        bombState && bombState.phase === 'planted' && bombState.siteId === site.id
      );
      const wx = isPlantedHere && bombState ? bombState.plantX : site.position.x;
      const wy = (isPlantedHere && bombState ? bombState.plantY : site.position.y) + 2.0;
      const wz = isPlantedHere && bombState ? bombState.plantZ : site.position.z;

      this.bombWorldScratch.set(wx, wy, wz);
      const distanceMeters = Math.max(1, Math.round(Vector3.Distance(camPos, this.bombWorldScratch)));

      this.bombDeltaScratch.copyFrom(this.bombWorldScratch).subtractInPlace(camPos);
      const inFront = Vector3.Dot(this.bombDeltaScratch, this.bombForwardScratch) > 0.05;

      const projected = Vector3.ProjectToRef(
        this.bombWorldScratch,
        this.bombProjIdentity,
        transformMatrix,
        this.bombGlobalViewport,
        this.bombProjectedScratch
      );

      let pctX = (projected.x / viewportWidth) * 100;
      let pctY = (projected.y / viewportHeight) * 100;

      if (!inFront) {
        pctX = 100 - pctX;
        pctY = 100 - pctY;
        const dx = pctX - 50;
        const dy = pctY - 50;
        const mag = Math.hypot(dx, dy) || 1;
        pctX = 50 + (dx / mag) * 48;
        pctY = 50 + (dy / mag) * 48;
      }

      const onScreen = inFront && pctX >= 4 && pctX <= 96 && pctY >= 5 && pctY <= 95;
      const clampedX = Math.max(5, Math.min(95, pctX));
      const clampedY = Math.max(7, Math.min(92, pctY));

      return {
        id: site.id,
        label: isPlantedHere ? `DEFUSE ${site.id}` : `SITE ${site.id}`,
        x: wx,
        y: wy - 2.0,
        z: wz,
        distanceMeters,
        screenXPct: Math.round(clampedX * 10) / 10,
        screenYPct: Math.round(clampedY * 10) / 10,
        onScreen,
        isPlantedHere,
      };
    });

    // Two sites can share an edge when the camera faces away from them.
    // Use CSS dimensions so render scaling won't change label spacing.
    const [a, b] = markers;
    if (a && b) {
      const width = this.canvas.clientWidth || viewportWidth;
      const height = this.canvas.clientHeight || viewportHeight;
      const gap = 100 * 30 / height;
      if (Math.abs(a.screenXPct - b.screenXPct) * width < 100 * 120 &&
          Math.abs(a.screenYPct - b.screenYPct) < gap) {
        b.screenYPct = a.screenYPct + (a.screenYPct < 50 ? gap : -gap);
      }
    }
    return markers;
  }

  private computeBombInteractPrompt(
    match: MatchSnapshot,
    localId: string,
    localTeam: TeamId
  ): HudState['bombInteractPrompt'] {
    if (
      this.gameMode !== 'bomb' ||
      match.phase !== 'playing' ||
      !this.playerIsAlive ||
      !match.bombState
    ) {
      return null;
    }

    const bomb = match.bombState;
    const pos = this.player.collider.position;

    if (bomb.phase === 'unplanted' && localTeam === 'blue') {
      const carrier = bomb.carrierId
        ? match.participants.find((p) => p.id === bomb.carrierId)
        : undefined;
      const canCarry = bomb.carrierId === localId || !carrier || !carrier.isAlive;
      if (!canCarry) return null;

      const def = this.mapManager.getCurrentDefinition();
      const nearSite = (def.bombSites ?? []).find(
        (site) => Math.hypot(pos.x - site.position.x, pos.z - site.position.z) <= site.radius
      );
      if (!nearSite) return null;

      const progress =
        bomb.actionPlayerId === localId && bomb.actionType === 'plant' ? bomb.actionProgress : 0;
      return {
        action: 'plant',
        siteId: nearSite.id,
        progress,
        remainingSec: Math.max(
          0,
          Math.round(BOMB_PLANT_DURATION_SEC * (1 - progress) * 10) / 10
        ),
      };
    }

    if (bomb.phase === 'planted' && localTeam === 'red') {
      const dist = Math.hypot(pos.x - bomb.plantX, pos.z - bomb.plantZ);
      if (dist > BOMB_SITE_RADIUS) return null;

      const progress =
        bomb.actionPlayerId === localId && bomb.actionType === 'defuse' ? bomb.actionProgress : 0;
      return {
        action: 'defuse',
        siteId: bomb.siteId ?? 'A',
        progress,
        remainingSec: Math.max(
          0,
          Math.round(BOMB_DEFUSE_DURATION_SEC * (1 - progress) * 10) / 10
        ),
      };
    }

    return null;
  }

  private buildRadarBlips(): RadarBlip[] {
    const actors =
      this.sessionMode === 'multiplayer'
        ? this.remoteRenderer.getRadarActors()
        : this.botManager.getRadarActors();

    const localId =
      this.sessionMode === 'multiplayer' ? (this.mpSnapshot?.localPlayerId ?? 'player') : 'player';
    const localTeam: TeamId =
      this.sessionMode === 'multiplayer'
        ? (this.mpSnapshot?.players.find((p) => p.id === this.mpSnapshot?.localPlayerId)?.team ?? 'blue')
        : this.matchManager.getLocalTeam();

    const pPos = this.player.collider.position;
    const yaw = this.player.getYawRad();
    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const uavActive = this.uavRemainingSec > 0;

    const blips: RadarBlip[] = [];
    for (const actor of actors) {
      if (!actor.isAlive) continue;
      const dx = actor.x - pPos.x;
      const dz = actor.z - pPos.z;
      const dist = Math.hypot(dx, dz);
      const isEnemy = checkActorsHostile(
        this.gameMode,
        { id: localId, team: localTeam },
        { id: actor.id, team: actor.team }
      );
      const isFriend = !isEnemy;
      if (!isFriend && !uavActive && dist > PROXIMITY_REVEAL_METERS) {
        continue;
      }

      // Transform world delta into player-local radar coordinates (Up = forward, Right = +X)
      const localRight = (dx * cosY - dz * sinY) / RADAR_RANGE_METERS;
      const localForward = (dx * sinY + dz * cosY) / RADAR_RANGE_METERS;
      const mag = Math.hypot(localRight, localForward);
      const clampedMag = mag > 0.94 ? 0.94 / mag : 1;

      blips.push({
        id: actor.id,
        relX: localRight * clampedMag,
        relZ: localForward * clampedMag,
        team: isFriend ? localTeam : localTeam === 'blue' ? 'red' : 'blue',
      });
    }

    for (const ping of this.pingSystem.getActivePings()) {
      const dx = ping.x - pPos.x;
      const dz = ping.z - pPos.z;
      const localRight = (dx * cosY - dz * sinY) / RADAR_RANGE_METERS;
      const localForward = (dx * sinY + dz * cosY) / RADAR_RANGE_METERS;
      const mag = Math.hypot(localRight, localForward);
      const clampedMag = mag > 0.94 ? 0.94 / mag : 1;

      blips.push({
        id: `ping_radar_${ping.id}`,
        relX: localRight * clampedMag,
        relZ: localForward * clampedMag,
        team: ping.team,
        pingKind: ping.kind,
      });
    }

    return blips;
  }

  private buildMinimapState(): MinimapState {
    const mapId =
      this.sessionMode === 'multiplayer' && this.mpSnapshot
        ? this.mpSnapshot.mapId
        : this.mapManager.getCurrentMapId() ?? 'urban';
    const actorsSource =
      this.sessionMode === 'multiplayer'
        ? this.remoteRenderer.getRadarActors()
        : this.botManager.getRadarActors();

    const localId =
      this.sessionMode === 'multiplayer' ? (this.mpSnapshot?.localPlayerId ?? 'player') : 'player';
    const localTeam: TeamId =
      this.sessionMode === 'multiplayer'
        ? (this.mpSnapshot?.players.find((p) => p.id === this.mpSnapshot?.localPlayerId)?.team ?? 'blue')
        : this.matchManager.getLocalTeam();

    const pPos = this.player.collider.position;
    const uavActive = this.uavRemainingSec > 0;
    const actors: MinimapActor[] = [];

    for (const actor of actorsSource) {
      if (!actor.isAlive) continue;
      const dist = Math.round(Math.hypot(actor.x - pPos.x, actor.z - pPos.z));
      const isEnemy = checkActorsHostile(
        this.gameMode,
        { id: localId, team: localTeam },
        { id: actor.id, team: actor.team }
      );
      const isFriend = !isEnemy;
      if (!isFriend && !uavActive && dist > PROXIMITY_REVEAL_METERS) {
        continue;
      }
      actors.push({
        id: actor.id,
        name: actor.name,
        x: actor.x,
        z: actor.z,
        yawRad: actor.yawRad,
        team: isFriend ? localTeam : localTeam === 'blue' ? 'red' : 'blue',
        kind: isFriend ? 'teammate' : 'enemy',
        distanceMeters: dist,
      });
    }

    for (const ping of this.pingSystem.getActivePings()) {
      const dist = Math.round(Math.hypot(ping.x - pPos.x, ping.z - pPos.z));
      actors.push({
        id: `ping_mm_${ping.id}`,
        name: ping.senderName,
        x: ping.x,
        z: ping.z,
        yawRad: 0,
        team: ping.team,
        kind: 'ping',
        pingKind: ping.kind,
        distanceMeters: dist,
      });
    }

    return {
      mapId,
      halfExtent: ARENA_HALF_EXTENT,
      playerX: pPos.x,
      playerZ: pPos.z,
      playerYawRad: this.player.getYawRad(),
      localTeam,
      actors,
    };
  }

  private placePing(): void {
    if (!this.playerIsAlive) return;
    const playing =
      this.sessionMode === 'offline'
        ? this.matchManager.getPhase() === 'playing'
        : this.mpSnapshot?.phase === 'playing' && !this.mpPaused;
    if (!playing) return;

    const now = performance.now();
    if (now - this.lastPingPlacementTime < 300) return;
    this.lastPingPlacementTime = now;

    const localPlayer =
      this.sessionMode === 'multiplayer'
        ? this.mpSnapshot?.players.find((p) => p.id === this.mpSnapshot?.localPlayerId)
        : null;
    const localTeam: TeamId = localPlayer?.team ?? this.matchManager.getLocalTeam();
    const senderId = localPlayer?.id ?? 'player';
    const senderName = localPlayer?.name ?? (this.settings.callsign || 'Operator');

    const origin = this.player.camera.globalPosition;
    const dir = this.player.camera.getDirection(Vector3.Forward());
    const hit = resolvePingRaycast(
      this.scene,
      origin,
      dir,
      localTeam,
      this.player.collider,
      180,
      this.gameMode
    );

    const pingId = `${senderId}_ping_${++this.localPingSeq}`;
    this.pingSystem.setLocalTeam(localTeam);
    this.pingSystem.upsertPing({
      id: pingId,
      senderId,
      senderName,
      team: localTeam,
      kind: hit.kind,
      x: hit.x,
      y: hit.y,
      z: hit.z,
      targetId: hit.targetId,
    });
    this.audio.playPing(hit.kind === 'enemy');

    if (this.sessionMode === 'multiplayer') {
      this.callbacks.onMultiplayerPing?.({
        id: pingId,
        kind: hit.kind,
        x: hit.x,
        y: hit.y,
        z: hit.z,
        targetId: hit.targetId,
      });
    }

    this.emitHudState(true);
  }

  private buildMultiplayerMatchSnapshot(): MatchSnapshot {
    const snap = this.mpSnapshot!;
    const mapDef = MAP_REGISTRY[snap.mapId] ?? MAP_REGISTRY.urban;

    const phase =
      snap.phase === 'ended'
        ? 'ended'
        : snap.phase === 'playing'
          ? this.mpPaused
            ? 'paused'
            : 'playing'
          : 'menu';

    const participants = sortFfaParticipants(
      snap.players.map((p) => ({
        id: p.id,
        name: p.name,
        team: p.team,
        isPlayer: p.id === snap.localPlayerId,
        kills: p.kills,
        deaths: p.deaths,
        isAlive: p.isAlive,
        respawnTimer: p.respawnTimer,
      }))
    );

    const resolvedMode = snap.mode ?? 'tdm';
    return {
      phase,
      mode: resolvedMode,
      mapId: snap.mapId,
      mapName: mapDef.name,
      blueScore: snap.blueScore,
      redScore: snap.redScore,
      killLimit: snap.killLimit,
      roundNumber: snap.roundNumber ?? 1,
      roundsToWin: snap.roundsToWin ?? (resolvedMode === 'bomb' ? 5 : 1),
      timeRemainingSec: snap.timeRemaining,
      timeLimitSec: snap.timeLimit,
      elapsedSec: Math.max(0, Math.round(snap.timeLimit - snap.timeRemaining)),
      winner: snap.winner === '' ? null : snap.winner,
      winnerParticipantId: snap.winnerId || null,
      winnerName: snap.winnerName || null,
      bombState: snap.bombState ?? null,
      participants,
      killFeed: [...this.mpKillFeed],
    };
  }

  private emitHudState(force: boolean): void {
    const now = performance.now();
    if (!force && now - this.lastHudEmitTime < HUD_EMIT_INTERVAL_MS) return;
    this.lastHudEmitTime = now;

    if (this.damageIndicators.length > 0) {
      let hasExpiredIndicator = false;
      for (let i = 0; i < this.damageIndicators.length; i++) {
        if (now - this.damageIndicators[i].timestamp >= DAMAGE_INDICATOR_DURATION_MS) {
          hasExpiredIndicator = true;
          break;
        }
      }
      if (hasExpiredIndicator) {
        this.damageIndicators = this.damageIndicators.filter(
          (d) => now - d.timestamp < DAMAGE_INDICATOR_DURATION_MS
        );
      }
    }
    if (this.scorePopups.length > 0) {
      let hasExpiredPopup = false;
      for (let i = 0; i < this.scorePopups.length; i++) {
        if (now - this.scorePopups[i].timestamp >= SCORE_POPUP_DURATION_MS) {
          hasExpiredPopup = true;
          break;
        }
      }
      if (hasExpiredPopup) {
        this.scorePopups = this.scorePopups.filter(
          (p) => now - p.timestamp < SCORE_POPUP_DURATION_MS
        );
      }
    }
    if (
      this.killstreakBanner &&
      now - this.killstreakBanner.timestamp > KILLSTREAK_BANNER_DURATION_MS
    ) {
      this.killstreakBanner = null;
    }

    const stats = this.weapons.getStats();
    const match =
      this.sessionMode === 'multiplayer' && this.mpSnapshot
        ? this.buildMultiplayerMatchSnapshot()
        : this.matchManager.getSnapshot();

    const localId =
      this.sessionMode === 'multiplayer' && this.mpSnapshot
        ? this.mpSnapshot.localPlayerId
        : 'player';
    const localTeam: TeamId =
      this.sessionMode === 'multiplayer' && this.mpSnapshot
        ? (this.mpSnapshot.players.find((p) => p.id === localId)?.team ?? 'blue')
        : this.matchManager.getLocalTeam();

    const rank = getRankSummary(this.xpTotal);
    const kb = this.settings.keybindings ?? DEFAULT_KEYBINDINGS;
    const killstreaks: KillstreakSlotState[] = [
      {
        id: 'uav',
        key: formatKeyCode(kb.streakUav),
        name: 'UAV Sweep',
        requiredKills: KILLSTREAK_THRESHOLDS.uav,
        unlocked: this.unlockedStreaks.uav,
        active: this.uavRemainingSec > 0,
        remainingSec: Math.ceil(this.uavRemainingSec),
      },
      {
        id: 'airstrike',
        key: formatKeyCode(kb.streakBarrage),
        name: 'Barrage',
        requiredKills: KILLSTREAK_THRESHOLDS.airstrike,
        unlocked: this.unlockedStreaks.airstrike,
        active: this.tacticalEffects.hasActiveBarrage(),
        remainingSec: 0,
      },
      {
        id: 'overdrive',
        key: formatKeyCode(kb.streakOverdrive),
        name: 'Overdrive',
        requiredKills: KILLSTREAK_THRESHOLDS.overdrive,
        unlocked: this.unlockedStreaks.overdrive,
        active: this.overdriveRemainingSec > 0,
        remainingSec: Math.ceil(this.overdriveRemainingSec),
      },
    ];

    const isGunSwitchLocked = !canSwitchGunImmediately(match.phase, this.playerIsAlive);
    const ffaIdx =
      match.mode === 'ffa'
        ? match.participants.findIndex((p) => p.id === localId)
        : -1;
    const ffaLeader = match.mode === 'ffa' ? match.participants[0] : undefined;

    const localParticipant = match.participants.find((p) => p.id === localId);
    const playerAccuracy =
      stats.shotsFired > 0 ? Math.round((stats.shotsHit / stats.shotsFired) * 100) : 0;
    const mvpSummary =
      match.phase === 'ended'
        ? selectMatchMvp(match.participants, {
            kills: stats.eliminations,
            deaths: localParticipant?.deaths ?? 0,
            accuracyPct: playerAccuracy,
            headshots: stats.headshots,
          })
        : null;
    const resolvedClip = this.highlightReplay.isPlaying
      ? this.highlightReplay.clip
      : resolveMvpHighlightClip(
          mvpSummary?.id,
          this.lastKillClipByKillerId,
          this.latestKillClip
        );
    const highlightReel: HighlightReelState = {
      available: Boolean(resolvedClip),
      isPlaying: this.highlightReplay.isPlaying,
      finished: this.highlightReplay.finished,
      progress:
        this.highlightReplay.durationSec > 0
          ? Math.min(1, this.highlightReplay.elapsedSec / this.highlightReplay.durationSec)
          : 0,
      elapsedSec: Math.round(this.highlightReplay.elapsedSec * 10) / 10,
      durationSec: this.highlightReplay.durationSec,
      timeScale: this.highlightReplay.timeScale,
      clip: resolvedClip,
    };

    this.callbacks.onHudUpdate({
      isMultiplayer: this.sessionMode === 'multiplayer',
      isPointerLocked: this.player.getIsPointerLocked(),
      pointerLockFailed: this.player.pointerLockFailed,
      health: this.playerHealth,
      maxHealth: this.playerMaxHealth,
      isAlive: this.playerIsAlive,
      respawnTimer: Math.max(0, this.playerRespawnTimer),
      lastDamageTimestamp: this.lastDamageTimestamp,
      damageIndicators: [...this.damageIndicators],
      lastKillerName: this.lastKillerName,
      lastKillerWeapon: this.lastKillerWeapon,
      killerBanner: this.killerBanner,
      stance: this.player.getStance(),
      isGrounded: this.player.getIsGrounded(),
      isAds: this.player.getIsAds(),
      adsBlend: this.player.getAdsBlend(),
      speed: Math.round(this.player.getHorizontalSpeed() * 10) / 10,
      headingDeg: Math.round(this.player.getHeadingDeg()),
      activeWeapon: this.weapons.getActiveConfig(),
      selectedCharacterId: this.selectedCharacterId,
      equippedGunId: this.weapons.getEquippedGunId(),
      queuedGunId: this.weapons.getQueuedGunId(),
      knifeCharmId: this.weapons.getKnifeCharmId(),
      tacticalEquipmentId: this.equippedTacticalId,
      queuedTacticalEquipmentId: this.queuedTacticalId,
      tacticalCharges: this.tacticalCharges,
      tacticalMaxCharges: TACTICAL_EQUIPMENT[this.equippedTacticalId].chargesPerSpawn,
      flashBlindIntensity: Math.round(this.flashBlindIntensity * 1000) / 1000,
      isGunSwitchLocked,
      gunLockMessage: isGunSwitchLocked ? GUN_LOCKED_WHILE_ALIVE_MESSAGE : null,
      weaponSlots: this.weapons.getWeaponSlots(),
      isReloading: this.weapons.getIsReloading(),
      reloadProgress: this.weapons.getReloadProgress(),
      crosshairSpreadPx: this.weapons.getCrosshairSpreadPx(),
      hitMarker: stats.hitMarker,
      shotsFired: stats.shotsFired,
      shotsHit: stats.shotsHit,
      headshots: stats.headshots,
      eliminations: stats.eliminations,
      currentStreak: this.currentStreak,
      killstreaks: this.sessionMode === 'multiplayer' && !ONLINE_COMBAT.killstreaks ? [] : killstreaks,
      uavActive: this.uavRemainingSec > 0,
      uavPulseProgress: (this.uavPulseTimer % UAV_PULSE_INTERVAL_SEC) / UAV_PULSE_INTERVAL_SEC,
      overdriveActive: this.overdriveRemainingSec > 0,
      overdriveRemainingSec: Math.ceil(this.overdriveRemainingSec),
      killstreakBanner: this.killstreakBanner,
      scorePopups: [...this.scorePopups],
      radarBlips: match.phase === 'playing' || match.phase === 'paused' ? this.buildRadarBlips() : [],
      minimap: this.buildMinimapState(),
      pings:
        match.phase === 'playing' || match.phase === 'paused'
          ? this.pingSystem.getHudMarkers(
              this.player.camera,
              this.engine.getRenderWidth(),
              this.engine.getRenderHeight()
            )
          : [],
      xp: rank.xp,
      sessionXpEarned: this.sessionXpEarned,
      rankLevel: rank.level,
      rankTitle: rank.title,
      rankProgressPct: rank.progressPct,
      rangeDistanceMeters: stats.rangeDistanceMeters,
      targetingEnemy: stats.targetingEnemy,
      scopeMagnification: this.weapons.getScopeMagnification(),
      showScoreboard: this.showScoreboard,
      showOnboarding: this.showOnboarding,
      lowHealthPulse: this.playerIsAlive && this.playerHealth <= LOW_HEALTH_THRESHOLD,
      fps: Math.round(this.engine.getFps()),
      gameMode: match.mode,
      localTeam,
      bombSites:
        match.phase === 'playing' || match.phase === 'paused'
          ? this.buildBombSiteHudMarkers(match.bombState ?? null)
          : [],
      bombInteractPrompt: this.computeBombInteractPrompt(match, localId, localTeam),
      ffaRank: ffaIdx >= 0 ? ffaIdx + 1 : null,
      ffaLeaderName: ffaLeader ? ffaLeader.name : null,
      ffaLeaderKills: ffaLeader ? ffaLeader.kills : 0,
      highlightReel,
      match,
    });
  }

  private captureOfflineBotKillClip(info: {
    killerId: string;
    victimId: string;
    weaponName: string;
    headshot: boolean;
    distanceMeters: number;
    victimPos: { x: number; y: number; z: number };
    victimYaw: number;
  }): void {
    const victimSnap = this.botManager.getActorSnapshot(info.victimId);
    const resolvedWeaponId = resolveWeaponIdFromName(info.weaponName);

    let killerName = this.settings.callsign || 'Operator';
    let killerTeam: TeamId = this.matchManager.getLocalTeam();
    let killerCharId = this.selectedCharacterId;
    let killerPos = {
      x: this.player.collider.position.x,
      y: Math.max(0, this.player.collider.position.y - 0.9),
      z: this.player.collider.position.z,
    };
    let killerYaw = this.player.getYawRad();
    let killerWeaponId = resolvedWeaponId ?? this.weapons.getEquippedGunId();

    if (info.killerId !== 'player') {
      const killerSnap = this.botManager.getActorSnapshot(info.killerId);
      if (!killerSnap) return;
      killerName = killerSnap.name;
      killerTeam = killerSnap.team;
      killerCharId = killerSnap.characterId;
      killerPos = { x: killerSnap.x, y: killerSnap.y, z: killerSnap.z };
      killerYaw = killerSnap.yaw;
      killerWeaponId = resolvedWeaponId ?? killerSnap.weaponId;
    }

    const clip: KillHighlightClip = {
      id: `hl_${++this.highlightClipSeq}`,
      killerId: info.killerId,
      killerName,
      killerTeam,
      killerCharacterId: killerCharId,
      victimId: info.victimId,
      victimName: victimSnap?.name ?? info.victimId,
      victimTeam: victimSnap?.team ?? 'red',
      victimCharacterId: victimSnap?.characterId ?? 'assault',
      weaponId: killerWeaponId,
      weaponName: info.weaponName,
      headshot: info.headshot,
      distanceMeters: Math.round(info.distanceMeters * 10) / 10,
      killerPos,
      killerYaw,
      victimPos: info.victimPos,
      victimYaw: info.victimYaw,
    };

    this.lastKillClipByKillerId.set(clip.killerId, clip);
    this.latestKillClip = clip;
  }

  private captureOfflinePlayerDeathClip(
    attackerId: string,
    attackerName: string,
    weaponName: string,
    headshot: boolean,
    distanceMeters: number,
    fallbackPos: Vector3 | null
  ): void {
    const killerSnap = this.botManager.getActorSnapshot(attackerId);
    const killerWeaponId = resolveWeaponIdFromName(weaponName) ?? killerSnap?.weaponId ?? 'ak47';
    const playerPos = this.player.collider.position;

    const clip: KillHighlightClip = {
      id: `hl_${++this.highlightClipSeq}`,
      killerId: attackerId,
      killerName: killerSnap?.name ?? attackerName,
      killerTeam: killerSnap?.team ?? 'red',
      killerCharacterId: killerSnap?.characterId ?? 'assault',
      victimId: 'player',
      victimName: this.settings.callsign || 'Operator',
      victimTeam: this.matchManager.getLocalTeam(),
      victimCharacterId: this.selectedCharacterId,
      weaponId: killerWeaponId,
      weaponName,
      headshot,
      distanceMeters: Math.round(distanceMeters * 10) / 10,
      killerPos: killerSnap
        ? { x: killerSnap.x, y: killerSnap.y, z: killerSnap.z }
        : fallbackPos
          ? { x: fallbackPos.x, y: Math.max(0, fallbackPos.y), z: fallbackPos.z }
          : { x: playerPos.x + 6, y: Math.max(0, playerPos.y - 0.9), z: playerPos.z + 6 },
      killerYaw: killerSnap?.yaw ?? 0,
      victimPos: {
        x: playerPos.x,
        y: Math.max(0, playerPos.y - 0.9),
        z: playerPos.z,
      },
      victimYaw: this.player.getYawRad(),
    };

    this.lastKillClipByKillerId.set(clip.killerId, clip);
    this.latestKillClip = clip;
  }

  private captureMultiplayerKillClip(event: NetworkKillFeedEvent): void {
    const snap = this.mpSnapshot;
    const localId = snap?.localPlayerId ?? 'player';
    const killerInfo = snap?.players.find((p) => p.name === event.killerName);
    const victimInfo = snap?.players.find((p) => p.name === event.victimName);

    const resolvePose = (
      playerId: string | undefined,
      fallbackTeam: TeamId
    ): {
      id: string;
      team: TeamId;
      characterId: CharacterId;
      weaponId: WeaponId;
      x: number;
      y: number;
      z: number;
      yaw: number;
    } | null => {
      if (!playerId) return null;
      if (playerId === localId) {
        return {
          id: localId,
          team: fallbackTeam,
          characterId: this.selectedCharacterId,
          weaponId: this.weapons.getEquippedGunId(),
          x: this.player.collider.position.x,
          y: Math.max(0, this.player.collider.position.y - 0.9),
          z: this.player.collider.position.z,
          yaw: this.player.getYawRad(),
        };
      }
      const remoteSnap = this.remoteRenderer.getActorSnapshot(playerId);
      if (remoteSnap) return remoteSnap;
      const cached = this.mpActorPoseCache.get(playerId);
      if (cached) return cached;
      const mpPlayer = snap?.players.find((p) => p.id === playerId);
      if (!mpPlayer) return null;
      return {
        id: mpPlayer.id,
        team: mpPlayer.team,
        characterId: mpPlayer.characterId,
        weaponId: mpPlayer.weaponId,
        x: mpPlayer.x,
        y: mpPlayer.y,
        z: mpPlayer.z,
        yaw: mpPlayer.rotY,
      };
    };

    const killerPose = resolvePose(killerInfo?.id, event.killerTeam);
    const victimPose = resolvePose(victimInfo?.id, event.victimTeam);
    const weaponId = resolveWeaponIdFromName(event.weaponName) ?? killerPose?.weaponId ?? 'ak47';

    const distFallback = Math.max(4, event.distanceMeters || 10);
    const vPos = victimPose
      ? { x: victimPose.x, y: victimPose.y, z: victimPose.z }
      : killerPose
        ? {
            x: killerPose.x + Math.sin(killerPose.yaw) * distFallback,
            y: killerPose.y,
            z: killerPose.z + Math.cos(killerPose.yaw) * distFallback,
          }
        : { x: 0, y: 0, z: 6 };
    const kPos = killerPose
      ? { x: killerPose.x, y: killerPose.y, z: killerPose.z }
      : { x: vPos.x, y: vPos.y, z: vPos.z - distFallback };

    const clip: KillHighlightClip = {
      id: `hl_${++this.highlightClipSeq}`,
      killerId: killerInfo?.id ?? event.killerName,
      killerName: event.killerName,
      killerTeam: event.killerTeam,
      killerCharacterId: killerPose?.characterId ?? 'assault',
      victimId: victimInfo?.id ?? event.victimName,
      victimName: event.victimName,
      victimTeam: event.victimTeam,
      victimCharacterId: victimPose?.characterId ?? 'vanguard',
      weaponId,
      weaponName: event.weaponName,
      headshot: event.headshot,
      distanceMeters: Math.round((event.distanceMeters || distFallback) * 10) / 10,
      killerPos: kPos,
      killerYaw: killerPose?.yaw ?? Math.atan2(vPos.x - kPos.x, vPos.z - kPos.z),
      victimPos: vPos,
      victimYaw: victimPose?.yaw ?? 0,
    };

    this.lastKillClipByKillerId.set(clip.killerId, clip);
    this.latestKillClip = clip;
  }

  public startHighlightReplay(mvpId?: string): boolean {
    if (this.getCurrentMatchPhase() !== 'ended') return false;
    const clip = resolveMvpHighlightClip(mvpId, this.lastKillClipByKillerId, this.latestKillClip);
    if (!clip) return false;

    this.cleanupHighlightReplayActors();
    this.botManager.setBotsVisible(false);
    this.remoteRenderer.setAvatarsVisible(false);
    this.weapons.setViewModelVisible(false);
    this.player.setOrbitPreview(false);
    this.player.setCanControl(false);
    this.setMenuShowcaseVisible(false);

    const localId =
      this.sessionMode === 'multiplayer' && this.mpSnapshot
        ? this.mpSnapshot.localPlayerId
        : 'player';
    const localTeam: TeamId =
      this.sessionMode === 'multiplayer' && this.mpSnapshot
        ? (this.mpSnapshot.players.find((p) => p.id === localId)?.team ?? 'blue')
        : this.matchManager.getLocalTeam();
    const sideColors = resolveSideColors(this.settings.teamColors, localTeam, this.gameMode);

    const killerPalette = createOperatorPalette(this.scene, clip.killerTeam, 'hlKillerPal');
    const victimPalette = createOperatorPalette(this.scene, clip.victimTeam, 'hlVictimPal');
    updateOperatorPaletteTeamColor(
      killerPalette,
      clip.killerTeam === 'blue' ? sideColors.blueHex : sideColors.redHex
    );
    updateOperatorPaletteTeamColor(
      victimPalette,
      clip.victimTeam === 'blue' ? sideColors.blueHex : sideColors.redHex
    );

    const killerRig = buildOperatorRig(this.scene, {
      id: `hl_killer_${Date.now()}`,
      team: clip.killerTeam,
      palette: killerPalette,
      characterId: clip.killerCharacterId,
      initialWeaponId: clip.weaponId,
      buildAllWeapons: false,
      isPickableHitboxes: false,
    });
    killerRig.root.position.set(clip.killerPos.x, clip.killerPos.y, clip.killerPos.z);

    const victimRig = buildOperatorRig(this.scene, {
      id: `hl_victim_${Date.now()}`,
      team: clip.victimTeam,
      palette: victimPalette,
      characterId: clip.victimCharacterId,
      initialWeaponId: 'ak47',
      buildAllWeapons: false,
      isPickableHitboxes: false,
    });
    victimRig.root.position.set(clip.victimPos.x, clip.victimPos.y, clip.victimPos.z);
    victimRig.root.rotation.y = clip.victimYaw;

    const tracerMat = new StandardMaterial(`hlTracerMat_${Date.now()}`, this.scene);
    tracerMat.disableLighting = true;
    tracerMat.emissiveColor = new Color3(2.4, 1.65, 0.45);
    tracerMat.alpha = 0.95;

    const tracerMesh = MeshBuilder.CreateCylinder(
      `hlTracer_${Date.now()}`,
      { height: 1.0, diameter: 0.065, tessellation: 8 },
      this.scene
    );
    tracerMesh.material = tracerMat;
    tracerMesh.isPickable = false;
    tracerMesh.checkCollisions = false;
    tracerMesh.isVisible = false;

    const flashMat = new StandardMaterial(`hlFlashMat_${Date.now()}`, this.scene);
    flashMat.disableLighting = true;
    flashMat.emissiveColor = new Color3(2.4, 1.3, 0.35);
    flashMat.alpha = 0.85;

    const flashMesh = MeshBuilder.CreateSphere(
      `hlFlash_${Date.now()}`,
      { diameter: 0.65, segments: 10 },
      this.scene
    );
    flashMesh.material = flashMat;
    flashMesh.isPickable = false;
    flashMesh.checkCollisions = false;
    flashMesh.isVisible = false;

    this.highlightReplay = {
      isPlaying: true,
      finished: false,
      elapsedSec: 0,
      durationSec: HIGHLIGHT_DURATION_SEC,
      timeScale: HIGHLIGHT_TIME_SCALE,
      clip,
      shotCuePlayed: false,
      impactCuePlayed: false,
      killerPalette,
      victimPalette,
      killerRig,
      victimRig,
      tracerMesh,
      tracerMat,
      flashMesh,
      flashMat,
      baseFovRad: (this.settings.fovDeg * Math.PI) / 180,
    };

    this.applyHighlightReplayFrame(0);
    this.emitHudState(true);
    return true;
  }

  public stopHighlightReplay(emitHud = true): void {
    const wasActive = this.highlightReplay.isPlaying || Boolean(this.highlightReplay.killerRig);
    this.cleanupHighlightReplayActors();
    this.highlightReplay.isPlaying = false;
    if (wasActive) {
      this.botManager.setBotsVisible(true);
      this.remoteRenderer.setAvatarsVisible(true);
      this.player.camera.fov = (this.settings.fovDeg * Math.PI) / 180;
    }
    if (emitHud) {
      this.emitHudState(true);
    }
  }

  private cleanupHighlightReplayActors(): void {
    if (this.highlightReplay.killerRig) {
      this.highlightReplay.killerRig.root.dispose();
      this.highlightReplay.killerRig.bodyMat.dispose();
      this.highlightReplay.killerRig.headMat.dispose();
      this.highlightReplay.killerRig = null;
    }
    if (this.highlightReplay.victimRig) {
      this.highlightReplay.victimRig.root.dispose();
      this.highlightReplay.victimRig.bodyMat.dispose();
      this.highlightReplay.victimRig.headMat.dispose();
      this.highlightReplay.victimRig = null;
    }
    this.highlightReplay.killerPalette?.dispose();
    this.highlightReplay.killerPalette = null;
    this.highlightReplay.victimPalette?.dispose();
    this.highlightReplay.victimPalette = null;
    this.highlightReplay.tracerMesh?.dispose();
    this.highlightReplay.tracerMesh = null;
    this.highlightReplay.tracerMat?.dispose();
    this.highlightReplay.tracerMat = null;
    this.highlightReplay.flashMesh?.dispose();
    this.highlightReplay.flashMesh = null;
    this.highlightReplay.flashMat?.dispose();
    this.highlightReplay.flashMat = null;
  }

  private updateHighlightReplay(dt: number): void {
    if (!this.highlightReplay.isPlaying || !this.highlightReplay.clip) return;
    this.highlightReplay.elapsedSec += dt;
    const elapsed = this.highlightReplay.elapsedSec;
    const timeline = evaluateHighlightTimeline(
      elapsed,
      this.highlightReplay.durationSec,
      this.highlightReplay.timeScale
    );

    if (timeline.hasFired && !this.highlightReplay.shotCuePlayed) {
      this.highlightReplay.shotCuePlayed = true;
      if (this.highlightReplay.clip.weaponId === 'knife') {
        this.audio.playKnifeSlash();
      } else {
        this.audio.playGunshot(this.highlightReplay.clip.weaponId);
      }
    }
    if (timeline.hasImpacted && !this.highlightReplay.impactCuePlayed) {
      this.highlightReplay.impactCuePlayed = true;
      this.audio.playHitMarker(this.highlightReplay.clip.headshot);
      this.audio.playKillConfirmation();
    }

    this.applyHighlightReplayFrame(elapsed);

    if (elapsed >= this.highlightReplay.durationSec) {
      this.highlightReplay.isPlaying = false;
      this.highlightReplay.finished = true;
      this.highlightReplay.elapsedSec = this.highlightReplay.durationSec;
      this.cleanupHighlightReplayActors();
      this.botManager.setBotsVisible(true);
      this.remoteRenderer.setAvatarsVisible(true);
      this.player.camera.fov = (this.settings.fovDeg * Math.PI) / 180;
      this.emitHudState(true);
    }
  }

  private applyHighlightReplayFrame(elapsedSec: number): void {
    const clip = this.highlightReplay.clip;
    if (!clip) return;
    const timeline = evaluateHighlightTimeline(
      elapsedSec,
      this.highlightReplay.durationSec,
      this.highlightReplay.timeScale
    );
    const sample = computeHighlightPoseVectors(clip, timeline);

    this.player.camera.position.set(sample.cameraPos.x, sample.cameraPos.y, sample.cameraPos.z);
    this.hlTargetScratch.set(sample.cameraTarget.x, sample.cameraTarget.y, sample.cameraTarget.z);
    this.player.camera.setTarget(this.hlTargetScratch);
    this.player.camera.fov = this.highlightReplay.baseFovRad * sample.fovScale;

    const killerRig = this.highlightReplay.killerRig;
    if (killerRig) {
      killerRig.root.rotation.y = sample.aimYaw;
      const recoilKick = timeline.hasFired && timeline.progress < 0.25
        ? Math.sin(((timeline.progress - 0.1) / 0.15) * Math.PI) * 0.14
        : 0;
      killerRig.upperBodyPivot.rotation.x = sample.aimPitch - recoilKick;
      killerRig.muzzleFlash.isVisible = timeline.hasFired && timeline.progress < 0.18;
    }

    const tracer = this.highlightReplay.tracerMesh;
    if (tracer) {
      if (timeline.hasFired && !timeline.hasImpacted && clip.weaponId !== 'knife') {
        tracer.isVisible = true;
        this.hlMuzzleScratch.set(sample.muzzlePos.x, sample.muzzlePos.y, sample.muzzlePos.z);
        this.hlImpactScratch.set(sample.impactPos.x, sample.impactPos.y, sample.impactPos.z);
        this.hlBulletScratch.set(
          sample.projectilePos.x,
          sample.projectilePos.y,
          sample.projectilePos.z
        );
        this.hlDirScratch.copyFrom(this.hlImpactScratch).subtractInPlace(this.hlMuzzleScratch);
        const totalLen = Math.max(0.5, this.hlDirScratch.length());
        const segLen = Math.min(2.6, Math.max(0.65, totalLen * 0.24));
        tracer.scaling.set(1, segLen, 1);
        tracer.position.copyFrom(this.hlBulletScratch);
        tracer.lookAt(this.hlImpactScratch);
        tracer.rotate(HIGHLIGHT_X_AXIS, Math.PI * 0.5);
      } else {
        tracer.isVisible = false;
      }
    }

    const flashMesh = this.highlightReplay.flashMesh;
    const flashMat = this.highlightReplay.flashMat;
    if (flashMesh && flashMat) {
      if (timeline.hasImpacted && timeline.impactProgress < 0.45) {
        const burstT = timeline.impactProgress / 0.45;
        flashMesh.isVisible = true;
        flashMesh.position.set(sample.impactPos.x, sample.impactPos.y, sample.impactPos.z);
        flashMesh.scaling.setAll(0.35 + burstT * 1.45);
        flashMat.alpha = Math.max(0, 0.85 * (1 - burstT));
      } else {
        flashMesh.isVisible = false;
      }
    }

    const victimRig = this.highlightReplay.victimRig;
    if (victimRig) {
      if (timeline.hasImpacted) {
        const fallT = Math.min(1, timeline.impactProgress * 1.35);
        const easedFall = 1 - Math.pow(1 - fallT, 2);
        victimRig.pivot.rotation.x = easedFall * Math.PI * 0.46;
        victimRig.pivot.rotation.z = easedFall * 0.24;
        victimRig.pivot.position.y = -easedFall * 0.08;
        victimRig.legLPivot.rotation.x = -0.35 * easedFall;
        victimRig.legRPivot.rotation.x = 0.28 * easedFall;
        const glowDecay = Math.max(0, 1 - timeline.impactProgress * 2.2);
        victimRig.bodyMat.emissiveColor.set(0.9 * glowDecay, 0.35 * glowDecay, 0.15 * glowDecay);
        victimRig.headMat.emissiveColor.set(1.1 * glowDecay, 0.3 * glowDecay, 0.18 * glowDecay);
      } else {
        victimRig.pivot.rotation.set(0, 0, 0);
        victimRig.pivot.position.set(0, 0, 0);
      }
    }
  }

  private onResize = (): void => {
    this.engine.resize();
  };

  private clearInitTimers(): void {
    if (this.initFallbackTimer !== null) {
      window.clearTimeout(this.initFallbackTimer);
      this.initFallbackTimer = null;
    }
    if (this.initRafId !== null) {
      window.cancelAnimationFrame(this.initRafId);
      this.initRafId = null;
    }
  }

  private onWebGLContextLost = (e: Event): void => {
    e.preventDefault();
    this.weapons.cancelTransientActions();
    this.player.exitPointerLock();
    this.callbacks.onContextLost(true);
  };

  private onWebGLContextRestored = (): void => {
    if (this.disposed) return;
    if (this.highlightReplay.isPlaying || this.highlightReplay.killerRig || this.highlightReplay.victimRig) {
      this.stopHighlightReplay(false);
    }
    this.engine.resize(true);
    this.scene.setRenderingAutoClearDepthStencil(1, false, true, false);
    this.scene.resetCachedMaterial();
    this.scene.markAllMaterialsAsDirty(Constants.MATERIAL_AllDirtyFlag);

    if (this.renderPipeline) {
      this.renderPipeline.dispose();
      this.renderPipeline = null;
    }
    this.setupPostProcessing();

    this.applyGraphicsQuality(this.settings.graphicsQuality);

    const def = this.mapManager.getCurrentDefinition();
    this.applyMapColorGrading(def.exposure, def.contrast);
    this.syncTeamColorsToScene();
    this.updateMenuShowcaseVisuals();

    this.callbacks.onContextLost(false);
    this.emitHudState(true);
  };

  private bindLifecycleEvents(): void {
    window.addEventListener('resize', this.onResize);
    this.canvas.addEventListener('webglcontextlost', this.onWebGLContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.onWebGLContextRestored);
  }

  public dispose(): void {
    this.disposed = true;
    this.clearInitTimers();
    window.removeEventListener('resize', this.onResize);
    this.canvas.removeEventListener('webglcontextlost', this.onWebGLContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onWebGLContextRestored);

    this.resetCombatArcadeState(true);
    this.onlineSmoke.clear();
    this.tacticalEffects.dispose();
    this.clearBombVisuals();
    ModelAssetManager.clearScene(this.scene);
    if (this.showcaseRig) {
      this.showcaseRig.root.dispose();
      this.showcaseRig.bodyMat.dispose();
      this.showcaseRig.headMat.dispose();
      this.showcaseRig = null;
    }
    this.showcaseFillLight?.dispose();
    this.showcaseFillLight = null;
    this.showcaseRimLight?.dispose();
    this.showcaseRimLight = null;
    this.showcasePivot?.dispose();
    this.showcasePivot = null;
    this.showcasePalette?.dispose();
    this.showcasePalette = null;
    this.weapons.dispose();
    this.pingSystem.dispose();
    this.remoteRenderer.dispose();
    this.botManager.dispose();
    this.player.dispose();
    this.mapManager.dispose();
    this.audio.dispose();
    this.renderPipeline?.dispose();
    this.renderPipeline = null;
    this.shadowGenerator?.dispose();
    this.coolFillLight?.dispose();
    this.sunLight?.dispose();
    this.hemiLight?.dispose();
    this.rimLight?.dispose();
    this.scene.dispose();
    this.engine.dispose();
  }
}
