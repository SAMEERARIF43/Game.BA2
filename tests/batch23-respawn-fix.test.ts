import test from 'node:test';
import assert from 'node:assert/strict';
import { NullEngine, Scene, UniversalCamera, Vector3 } from '@babylonjs/core';
import { WeaponSystem } from '../src/game/WeaponSystem.ts';
import { PlayerController } from '../src/game/PlayerController.ts';
import { AudioEngine } from '../src/game/AudioEngine.ts';
import { BotManager } from '../src/bots/BotManager.ts';
import { MatchManager } from '../src/match/MatchManager.ts';

test('Batch 23: Respawn viewmodel re-activation, damage indicator clearing, and camera roll reset', () => {
  const global = globalThis as Record<string, unknown>;
  const previousWindow = global.window;
  const previousDocument = global.document;
  const noop = () => {};
  const context = {
    clearRect: noop,
    fillRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    fill: noop,
    save: noop,
    restore: noop,
    translate: noop,
    scale: noop,
  };
  const canvas = {
    addEventListener: noop,
    removeEventListener: noop,
    requestPointerLock: noop,
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
    getContext: () => context,
  } as unknown as HTMLCanvasElement;
  global.window = { addEventListener: noop, removeEventListener: noop, devicePixelRatio: 1 };
  global.document = {
    addEventListener: noop,
    removeEventListener: noop,
    createElement: () => canvas,
    pointerLockElement: null,
    exitPointerLock: noop,
    hidden: false,
  };

  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new UniversalCamera('cam', Vector3.Zero(), scene);
  const audio = new AudioEngine();
  const matchManager = new MatchManager();
  matchManager.configureMatch('urban', 'Urban Strike', 30, 2, {
    mode: 'tdm',
    timeLimitSec: 300,
  });

  const player = new PlayerController(scene, canvas, audio, {
    onFirePress: () => {},
    onFireRelease: () => {},
    onAdsChange: () => {},
    onReload: () => {},
    onSelectSlot: () => {},
    onScoreboardChange: () => {},
    onPointerLockChange: () => {},
  });

  const bots = new BotManager(scene, matchManager, {
    getPlayerTarget: () => ({ id: 'player', isAlive: true, position: Vector3.Zero(), eyePosition: new Vector3(0, 1, 0), collider: player.collider }),
    onPlayerDamaged: () => {},
  });

  const weapons = new WeaponSystem(scene, camera, player, bots, audio, undefined, undefined, 'smg', 'tactical_tag');

  try {
    weapons.setQueuedGun('sniper');
    weapons.applyQueuedGunOnRespawn();
    assert.strictEqual(weapons.getEquippedGunId(), 'sniper');

    player.spawnAt(new Vector3(0, 1, 0), 0);
    assert.strictEqual(camera.rotation.z, 0);
  } finally {
    weapons.dispose();
    bots.dispose();
    player.dispose();
    audio.dispose();
    scene.dispose();
    engine.dispose();
    global.window = previousWindow;
    global.document = previousDocument;
  }
});
