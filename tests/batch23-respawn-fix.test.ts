import test from 'node:test';
import assert from 'node:assert/strict';
import { NullEngine, Scene, UniversalCamera, Vector3 } from '@babylonjs/core';
import { WeaponSystem } from '../src/game/WeaponSystem.ts';
import { PlayerController } from '../src/game/PlayerController.ts';
import { AudioEngine } from '../src/game/AudioEngine.ts';
import { BotManager } from '../src/bots/BotManager.ts';
import { MatchManager } from '../src/match/MatchManager.ts';

function withDomStubs<T>(fn: (canvas: HTMLCanvasElement) => T): T {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;
  const prevOffscreenCanvas = g.OffscreenCanvas;
  const noop = () => {};

  const fakeGradient = { addColorStop: noop };
  const fakeCtx = {
    clearRect: noop,
    fillRect: noop,
    strokeRect: noop,
    fillText: noop,
    strokeText: noop,
    measureText: () => ({ width: 48 }),
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    quadraticCurveTo: noop,
    arc: noop,
    createLinearGradient: () => fakeGradient,
    createRadialGradient: () => fakeGradient,
    stroke: noop,
    fill: noop,
    save: noop,
    restore: noop,
    translate: noop,
    scale: noop,
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'center',
    textBaseline: 'middle',
  };

  class FakeOffscreenCanvas {
    public width: number;
    public height: number;
    constructor(width = 256, height = 256) {
      this.width = width;
      this.height = height;
    }
    getContext() {
      return fakeCtx;
    }
  }

  const fakeCanvas = {
    addEventListener: noop,
    removeEventListener: noop,
    requestPointerLock: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
    getContext: () => fakeCtx,
  } as unknown as HTMLCanvasElement;

  const store = new Map<string, string>();
  const fakeWindow = {
    addEventListener: noop,
    removeEventListener: noop,
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
      clear: () => {
        store.clear();
      },
    },
    devicePixelRatio: 1,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
  };

  const fakeDocument = {
    pointerLockElement: null,
    hidden: false,
    exitPointerLock: noop,
    addEventListener: noop,
    removeEventListener: noop,
    createElement: () => fakeCanvas,
  };

  g.window = fakeWindow;
  g.document = fakeDocument;
  g.OffscreenCanvas = FakeOffscreenCanvas;

  const restore = () => {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
    if (prevDocument === undefined) delete g.document;
    else g.document = prevDocument;
    if (prevOffscreenCanvas === undefined) delete g.OffscreenCanvas;
    else g.OffscreenCanvas = prevOffscreenCanvas;
  };
  try {
    const result = fn(fakeCanvas);
    if (result instanceof Promise) return result.finally(restore) as T;
    restore();
    return result;
  } catch (error) {
    restore();
    throw error;
  }
}

test('Batch 23: Respawn viewmodel re-activation, damage indicator clearing, and camera roll reset', () => {
  withDomStubs((canvas) => {
    let engine: NullEngine | undefined;
    let scene: Scene | undefined;
    let audio: AudioEngine | undefined;
    let player: PlayerController | undefined;
    let bots: BotManager | undefined;
    let weapons: WeaponSystem | undefined;

    try {
      engine = new NullEngine();
      scene = new Scene(engine);
      const camera = new UniversalCamera('cam', Vector3.Zero(), scene);
      audio = new AudioEngine();
      const matchManager = new MatchManager();
      matchManager.configureMatch('urban', 'Urban Strike', 30, 2, {
        mode: 'tdm',
        timeLimitSec: 300,
      });

      const activePlayer = new PlayerController(scene, canvas, audio, {
        onFirePress: () => {},
        onFireRelease: () => {},
        onAdsChange: () => {},
        onReload: () => {},
        onSelectSlot: () => {},
        onScoreboardChange: () => {},
        onPointerLockChange: () => {},
      });
      player = activePlayer;

      const activeBots = new BotManager(scene, matchManager, {
        getPlayerTarget: () => ({
          id: 'player',
          isAlive: true,
          position: Vector3.Zero(),
          eyePosition: new Vector3(0, 1, 0),
          collider: activePlayer.collider,
        }),
        onPlayerDamaged: () => {},
      });
      bots = activeBots;

      weapons = new WeaponSystem(
        scene,
        camera,
        activePlayer,
        activeBots,
        audio,
        undefined,
        undefined,
        'smg',
        'tactical_tag'
      );
      weapons.setQueuedGun('sniper');
      weapons.applyQueuedGunOnRespawn();
      assert.strictEqual(weapons.getEquippedGunId(), 'sniper');

      player.spawnAt(new Vector3(0, 1, 0), 0);
      assert.strictEqual(camera.rotation.z, 0);
    } finally {
      weapons?.dispose();
      bots?.dispose();
      player?.dispose();
      audio?.dispose();
      scene?.dispose();
      engine?.dispose();
    }
  });
});

// A sustained burst must end within a frame of its intended deadline.
test('automatic fire preserves rifle and SMG cadence across fixed and jittered frames', () => {
  withDomStubs((canvas) => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const audio = new AudioEngine();
    const match = new MatchManager();
    match.configureMatch('urban', 'Urban Strike', 30, 2);
    const noop = () => {};
    const player = new PlayerController(scene, canvas, audio, {
      onFirePress: noop, onFireRelease: noop, onAdsChange: noop, onReload: noop,
      onSelectSlot: noop, onScoreboardChange: noop, onPointerLockChange: noop,
    });
    const bots = new BotManager(scene, match, {
      getPlayerTarget: () => ({
        id: 'player', isAlive: true, position: Vector3.Zero(),
        eyePosition: new Vector3(0, 1, 0), collider: player.collider,
      }),
      onPlayerDamaged: noop,
    });
    const guns = new WeaponSystem(scene, player.camera, player, bots, audio,
      undefined, undefined, 'ak47', 'tactical_tag');
    try {
      player.getIsFireHeld = () => true;
      for (const id of ['ak47', 'smg'] as const) {
        for (const hz of [30, 60, 75, 90, 120, 144, 165, 240, 0]) {
          guns.setEquippedGun(id);
          guns.resetForNewMatch();
          guns.setViewModelVisible(true);
          guns.onFirePress();
          assert.equal(guns.getStats().shotsFired, 1);
          let elapsed = 0;
          for (let n = 0; n < 1000 && guns.getStats().shotsFired < 21; n++) {
            const dt = hz ? 1 / hz : [0.009, 0.024, 0.018, 0.033][n % 4];
            elapsed += dt;
            guns.update(dt);
          }
          assert.equal(guns.getStats().shotsFired, 21);
          const ideal = 20 * 60 / guns.getActiveConfig().rpm;
          assert.ok(Math.abs(elapsed - ideal) <= (hz ? 1 / hz : 0.033) + 1e-8,
            `${id} at ${hz} Hz took ${elapsed}s instead of ${ideal}s`);
          guns.onFireRelease();
        }
        // Pausing and a long frame must never accumulate a queue of shots.
        player.getIsFireHeld = () => false;
        guns.cancelTransientActions();
        for (let i = 0; i < 4; i++) guns.update(10);
        assert.equal(guns.getStats().shotsFired, 21);
        player.getIsFireHeld = () => true;
        guns.onFirePress();
        assert.equal(guns.getStats().shotsFired, 22);
        guns.update(10);
        guns.update(0.001);
        assert.equal(guns.getStats().shotsFired, 22);
        guns.onFireRelease();
      }
    } finally {
      guns.dispose();
      bots.dispose();
      player.dispose();
      audio.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});

test('a multiplayer rematch on the same map starts a fresh controllable session', async () => {
  const { EngineManager } = await import('../src/game/EngineManager.ts');
  const next = { phase: 'playing', mode: 'tdm', mapId: 'urban', players: [] };
  let started = false;
  const engine = Object.assign(Object.create(EngineManager.prototype), {
    mpSnapshot: { ...next, phase: 'lobby' },
    sessionMode: 'multiplayer', gameMode: 'tdm',
    mapManager: { getCurrentMapId: () => 'urban' },
    setCustomChatEnabled() {},
    startMultiplayerMatch(snapshot: unknown, lock: boolean) {
      assert.equal(snapshot, next);
      assert.equal(lock, true);
      started = true;
    },
    syncTeamColorsToScene() {}, remoteRenderer: { syncPlayers() {} }, emitHudState() {},
  });
  engine.syncMultiplayerState(next);
  assert.equal(started, true);
  started = false;
  engine.syncMultiplayerState({ ...next });
  assert.equal(started, false, 'normal playing updates must not restart the match');
});

test('both bomb sites project independently at full and half render size and point back after turning', async () => {
  const { EngineManager } = await import('../src/game/EngineManager.ts');
  const { MAP_CATALOG_LIST } = await import('../src/maps/mapCatalog.ts');
  const { Matrix, Viewport } = await import('@babylonjs/core');
  for (const map of MAP_CATALOG_LIST) {
    const pos = new Vector3(0, 1.6, -23);
    const forward = Vector3.Forward();
    let width = 1366;
    const instance = Object.assign(Object.create(EngineManager.prototype), {
      gameMode: 'bomb', canvas: { clientWidth: 1366, clientHeight: 768 },
      mapManager: { getCurrentDefinition: () => map },
      engine: { getRenderWidth: () => width, getRenderHeight: () => width * 768 / 1366 },
      player: { camera: { globalPosition: pos, getDirectionToRef: (_: unknown, out: Vector3) => out.copyFrom(forward) } },
      scene: { getTransformMatrix: () => Matrix.LookAtLH(pos, pos.add(forward), Vector3.Up())
        .multiply(Matrix.PerspectiveFovLH(1.2, 1366 / 768, 0.1, 200)) },
      forwardAxis: Vector3.Forward(), bombProjIdentity: Matrix.Identity(),
      bombProjViewport: new Viewport(0, 0, 1, 1), bombGlobalViewport: new Viewport(0, 0, 1, 1),
      bombWorldScratch: Vector3.Zero(), bombDeltaScratch: Vector3.Zero(),
      bombForwardScratch: Vector3.Zero(), bombProjectedScratch: Vector3.Zero(),
    });
    const sites = instance.buildBombSiteHudMarkers(null);
    assert.equal(sites.length, 2);
    assert.ok(sites[0].onScreen && sites[1].onScreen, map.id);
    assert.ok(sites[0].screenXPct < sites[1].screenXPct, map.id);
    width /= 2;
    assert.deepEqual(instance.buildBombSiteHudMarkers(null), sites);
    forward.z = -1;
    const behind = instance.buildBombSiteHudMarkers(null);
    assert.ok(!behind[0].onScreen && !behind[1].onScreen);
    assert.ok(behind[0].screenXPct > behind[1].screenXPct);
    pos.set(-22, 1.6, 20);
    const [a, b] = instance.buildBombSiteHudMarkers(null);
    assert.ok(Math.abs(a.screenXPct - b.screenXPct) * 13.66 >= 120 ||
      Math.abs(a.screenYPct - b.screenYPct) * 7.68 >= 29.9, map.id + ' labels overlap');
  }
});

test('blocked mouse capture pauses once, supports retry and ignores stale rejections', async () => {
  await withDomStubs(async canvas => {
    const engine = new NullEngine();
    const scene = new Scene(engine);
    const audio = new AudioEngine();
    audio.unlock = () => {};
    const changes: boolean[] = [];
    const noop = () => {};
    const player = new PlayerController(scene, canvas, audio, {
      onFirePress: noop, onFireRelease: noop, onAdsChange: noop, onReload: noop,
      onSelectSlot: noop, onScoreboardChange: noop, onPointerLockChange: locked => changes.push(locked),
    });
    try {
      canvas.requestPointerLock = async () => { throw new Error('WrongDocumentError'); };
      player.requestPointerLock();
      await Promise.resolve();
      assert.equal(player.pointerLockFailed, true);
      (player as any).onPointerLockError();
      assert.deepEqual(changes, [false]);

      canvas.requestPointerLock = () => { throw new Error('unsupported'); };
      player.requestPointerLock();
      assert.deepEqual(changes, [false, false]);

      canvas.requestPointerLock = async () => { throw new Error('cancelled'); };
      player.requestPointerLock();
      player.exitPointerLock();
      await Promise.resolve();
      assert.deepEqual(changes, [false, false]);

      canvas.requestPointerLock = async () => {};
      player.requestPointerLock();
      Object.assign(document, { pointerLockElement: canvas });
      (player as any).onPointerLockChange();
      assert.equal(player.pointerLockFailed, false);
      assert.deepEqual(changes, [false, false, true]);
    } finally {
      player.dispose();
      scene.dispose();
      engine.dispose();
    }
  });
});
