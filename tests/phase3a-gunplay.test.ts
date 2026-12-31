import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { MeshBuilder, NullEngine, Scene, UniversalCamera, Vector3 } from '@babylonjs/core';
import { AudioEngine } from '../src/game/AudioEngine.ts';
import { WeaponSystem } from '../src/game/WeaponSystem.ts';
import type { PlayerController } from '../src/game/PlayerController.ts';
import type { BotManager } from '../src/bots/BotManager.ts';
import { GUN_IDS, WEAPONS } from '../src/game/types.ts';
import { WEAPON_REGISTRY } from '../src/shared/loadoutRegistry.ts';

function setup(t: TestContext) {
  const noop = () => {};
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'OffscreenCanvas');
  class Canvas {
    constructor(public width: number, public height: number) {}
    getContext() { return { clearRect: noop }; }
  }
  Object.assign(globalThis, { OffscreenCanvas: Canvas });
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new UniversalCamera('eyes', new Vector3(0, 1.6, 0), scene);
  camera.minZ = .05;
  camera.getViewMatrix(true);
  const audio = new AudioEngine();
  const cues: string[] = [];
  audio.playMagRelease = () => cues.push('out');
  audio.playMagSeat = () => cues.push('in');
  audio.playBoltRack = () => cues.push('rack');
  audio.playDryFire = () => cues.push('dry');
  const motion = { ads: 0, speed: 0, right: 0, yaw: 0, ground: true, dip: 0, stance: 'stand' };
  const player = {
    camera, collider: { position: Vector3.Zero() },
    getStance: () => motion.stance, getIsGrounded: () => motion.ground,
    getIsAds: () => motion.ads > .5, getAdsBlend: () => motion.ads,
    getYawRad: () => motion.yaw, getLandDip: () => motion.dip,
    getHorizontalSpeed: () => motion.speed, getIsFireHeld: () => false,
    getLocalMoveAxes: (v: { right: number }) => { v.right = motion.right; },
    setWeaponSpeedMultiplier: noop, setAdsEnabled: noop,
    addRecoil: noop, addFovKick: noop, resetTransientMotion: noop,
  } as unknown as PlayerController;
  const guns = new WeaponSystem(scene, camera, player, {} as BotManager, audio);
  guns.setViewModelVisible(true);
  const node = (name: string) => scene.getTransformNodeByName(name)!;
  const mag = node('ak_magazine');
  const bolt = node('ak_bolt');
  const pivot = node('weaponPivot');
  const ak = node('vm_ak47');
  const slot = guns['slots'].ak47;
  function step(count: number, hz = 100) {
    for (let i = 0; i < count; i++) guns.update(1 / hz);
  }
  t.after(() => {
    if (!ak.isDisposed()) guns.dispose();
    audio.dispose();
    scene.dispose();
    engine.dispose();
    if (previous) Object.defineProperty(globalThis, 'OffscreenCanvas', previous);
    else Reflect.deleteProperty(globalThis, 'OffscreenCanvas');
  });
  return { guns, cues, scene, camera, motion, ak, node, mag, bolt, pivot, slot, step };
}

test('AK reloads use the shared duration and play each mechanical cue at its pose milestone', t => {
  const { guns, slot, step, cues, mag, bolt, node } = setup(t);
  const duration = WEAPONS.ak47.reloadTimeSec;
  assert.equal(duration * 1000, WEAPON_REGISTRY.ak47.reloadTimeMs);
  const ticks = duration * 100;
  for (const rounds of [15, 0]) {
    guns.resetForNewMatch();
    cues.length = 0;
    slot.ammoInMag = rounds;
    guns.startReload();
    const grip = node('ak_support_hand');
    const rest = grip.position.clone();
    let elapsed = 0;
    const advance = (to: number) => {
      step(to - elapsed);
      elapsed = to;
    };
    advance(Math.ceil(.19 * ticks) - 1);
    assert.deepEqual(cues, []);
    advance(elapsed + 1);
    assert.deepEqual(cues, ['out']);
    advance(Math.round(.4 * ticks));
    assert.ok(mag.position.y < -.25 && grip.position.y < mag.position.y);
    advance(Math.ceil(.59 * ticks));
    assert.deepEqual(cues, ['out', 'in']);
    assert.equal(mag.position.y, -.028);
    advance(Math.round(.81 * ticks));
    assert.equal(bolt.position.z < 0, rounds === 0);
    advance(Math.ceil(.84 * ticks));
    const expected = rounds ? ['out', 'in'] : ['out', 'in', 'rack'];
    assert.deepEqual(cues, expected);
    advance(ticks - 1);
    assert.equal(slot.ammoInMag, rounds);
    assert.equal(guns.getIsReloading(), true);
    advance(ticks);
    assert.equal(slot.ammoInMag, WEAPONS.ak47.magSize);
    assert.equal(guns.getIsReloading(), false);
    assert.deepEqual(cues, expected);
    assert.ok(grip.position.equalsWithEpsilon(rest));
    assert.equal(bolt.position.z, .03);
  }
  slot.ammoInMag = slot.reserveAmmo = 0;
  guns.onFirePress();
  assert.equal(cues.at(-1), 'dry');
});

test('switch, quick melee, elimination, respawn and rematch cancel the swap and rack immediately', t => {
  const { guns, slot, step, cues, mag, bolt, ak } = setup(t);
  const interrupts = [
    () => guns.selectSlot(2), () => guns.triggerQuickMelee(),
    () => { guns.setViewModelVisible(false); guns.cancelTransientActions(); },
    () => guns.applyQueuedGunOnRespawn(), () => guns.resetForNewMatch(),
  ];
  guns.setAutoReload(false);
  for (const interrupt of interrupts) {
    for (const ticks of [71, 150]) {
      guns.resetForNewMatch();
      guns.setViewModelVisible(true);
      slot.ammoInMag = 0;
      guns.startReload();
      step(ticks);
      assert.ok(ticks === 71 ? mag.position.y < -.25 : bolt.position.z < 0);
      const count = cues.length;
      interrupt();
      assert.equal(mag.parent, ak);
      assert.equal(mag.position.y, -.028);
      assert.ok(Math.abs(mag.rotation.x) < 1e-8);
      assert.equal(bolt.position.z, .03);
      assert.equal(guns.getIsReloading(), false);
      step(200);
      assert.equal(cues.length, count);
    }
  }
});

test('online pose follows server time, rejects stale acknowledgements and grants no ammo', t => {
  const { guns, slot, step, cues, mag } = setup(t);
  guns.setMultiplayerContext(true, 'blue', false);
  let sequence = 0;
  guns.onReloadIntent = intent => { sequence = intent.sequence; };
  slot.ammoInMag = 0;
  guns.startReload();
  const reply = (remaining: number, ammo = 0, seq = sequence) => guns.reconcileAmmo({
    weaponId: 'ak47', sequence: seq, ammoInMag: ammo, reserveAmmo: 90, reloadRemainingMs: remaining,
  });
  step(70);
  assert.ok(mag.position.y < -.25);
  reply(0);
  assert.equal(mag.position.y, -.028);
  assert.equal(guns.getIsReloading(), false);
  cues.length = 0;
  guns.startReload();
  reply(0, 30, sequence - 1);
  reply(1100);
  assert.ok(Math.abs(guns.getReloadProgress() - .75 / 1.85) < .001);
  step(1);
  reply(1650);
  step(230);
  assert.deepEqual(cues, ['out', 'in', 'rack']);
  assert.equal(mag.position.y, -.028);
  assert.equal(slot.ammoInMag, 0);
  assert.equal(guns.getIsReloading(), true);
  reply(0, 30);
  assert.equal(slot.ammoInMag, 30);
  assert.equal(guns.getIsReloading(), false);
});

test('spring kick, turn inertia, movement, landing and ADS remain bounded across frame rates', t => {
  const { guns, pivot, bolt, step, motion, scene } = setup(t);
  const dot = scene.getMeshByName('ak_red_dot_reticle')!;
  const samples = [];
  for (const hz of [30, 60, 120, 144, 240]) {
    Object.assign(motion, { speed: 0, right: 0, yaw: 0, dip: 0, ads: 0, ground: true, stance: 'stand' });
    guns.resetForNewMatch();
    step(1, hz);
    const rest = pivot.position.clone();
    guns.onFirePress();
    step(1, hz);
    assert.ok(pivot.position.z < rest.z && bolt.position.z < .03);
    step(hz / 6 - 1, hz);
    samples.push(pivot.position.z);
    step(hz, hz);
    assert.ok(pivot.position.equalsWithEpsilon(rest, .00001));
    motion.speed = motion.right = 5;
    motion.stance = 'sprint';
    for (let i = 0; i < hz; i++) {
      motion.yaw += 1 / hz;
      guns.update(1 / hz);
    }
    assert.ok(pivot.position.y < rest.y - .025 && pivot.rotation.y < -.3);
    motion.stance = 'slide';
    motion.speed = motion.right = 0;
    step(hz, hz);
    assert.ok(pivot.rotation.z > .15);
    motion.stance = 'crouch';
    motion.ground = false;
    step(hz, hz);
    assert.ok(pivot.position.y > rest.y && pivot.rotation.z < -.09);
    motion.ground = true;
    motion.dip = .1;
    step(hz / 6, hz);
    assert.ok(pivot.position.y < rest.y - .03);
    motion.ads = .5;
    step(1, hz);
    assert.ok(pivot.position.x > .04 && pivot.position.x < rest.x);
    motion.ads = 1;
    step(1, hz);
    dot.computeWorldMatrix(true);
    assert.ok(Math.abs(dot.absolutePosition.x) < 1e-6);
    assert.ok(Math.abs(dot.absolutePosition.y - 1.6) < 1e-6);
    assert.equal(dot.isEnabled(), false, 'HUD alone draws the ADS dot');
  }
  assert.ok(Math.max(...samples) - Math.min(...samples) < 1e-5);
  Object.assign(motion, { yaw: Infinity, right: NaN, speed: 1e30, ads: NaN, dip: NaN });
  for (const dt of [2, NaN, Infinity, -1]) {
    guns.update(dt);
    assert.ok([...pivot.position.asArray(), ...pivot.rotation.asArray()].every(n => Number.isFinite(n) && Math.abs(n) < 1));
  }
});

test('visual recoil and bob move the rig without changing the camera ray, spread or shot budget', t => {
  const { guns, motion, pivot, slot, step, camera } = setup(t);
  t.mock.method(Math, 'random', () => .42);
  const sample = (sway: boolean) => {
    guns.resetForNewMatch();
    motion.right = sway ? 5 : 0;
    motion.speed = 5;
    motion.yaw = 0;
    step(12);
    if (sway) {
      motion.yaw = .4;
      guns['akAnimator']!.fire();
    }
    step(1);
    guns.onFirePress();
    step(3);
    const pose = pivot.position.clone();
    const ray = guns['shootRay'];
    assert.ok(ray.origin.equalsWithEpsilon(camera.globalPosition));
    return { pose, aim: ray.direction.clone(), mag: slot.ammoInMag, cooldown: guns['gunFireCooldown'] };
  };
  const a = sample(false);
  const b = sample(true);
  assert.notEqual(a.pose.x, b.pose.x);
  assert.notEqual(a.pose.z, b.pose.z);
  assert.ok(a.aim.equalsWithEpsilon(b.aim));
  assert.equal(a.mag, 29);
  assert.equal(b.mag, a.mag);
  assert.equal(a.cooldown, b.cooldown);
});

test('AK meshes and hands render over cover, switch cleanly and dispose across rematches', t => {
  const { guns, ak, node, scene, step, motion } = setup(t);
  const cover = MeshBuilder.CreateBox('nearWall', { width: 4, height: 4, depth: .05 }, scene);
  cover.position.set(0, 1.6, .36);
  scene.render();
  assert.equal(cover.renderingGroupId, 0);
  const parts = ak.getChildMeshes();
  assert.ok(parts.every(m => m.renderingGroupId === 2 && !m.isPickable));
  const depth = scene.getAutoClearDepthStencilSetup(2);
  assert.ok(depth.autoClear && depth.depth);
  for (const joint of ['ak_magazine', 'ak_bolt', 'ak_support_hand', 'ak_firing_hand', 'ak_left_sleeve', 'ak_right_sleeve']) {
    assert.ok(node(joint).getChildMeshes().length > 0);
  }
  for (const name of ['ak_receiver', 'ak_optic', 'ak_red_dot_reticle']) {
    assert.ok(parts.some(p => p.name.startsWith(name)));
  }
  assert.ok(parts.length <= 36 && new Set(parts.map(m => m.material)).size <= 11);
  const counts = () => [scene.meshes.length, scene.materials.length, scene.lights.length, scene.textures.length];
  const before = counts();
  for (const gun of GUN_IDS) {
    guns.setEquippedGun(gun);
    step(1);
    assert.equal(ak.isEnabled(), gun === 'ak47');
    if (gun === 'sniper') {
      const zoom = new Set<number>();
      for (let i = 0; i < 3; i++) {
        guns.cycleScopeMagnification();
        zoom.add(guns.getScopeMagnification());
      }
      assert.deepEqual(zoom, new Set([4, 6, 8]));
      motion.ads = 1;
      step(1);
      assert.ok(!guns['models'].get('sniper')!.root.isEnabled());
      motion.ads = 0;
    }
    guns.selectSlot(2);
    assert.equal(ak.isEnabled(), false);
    assert.ok(guns.getKnifeViewmodelState().hasForearmAndHand);
    guns.resetForNewMatch();
    assert.deepEqual(counts(), before);
  }
  const materials = new Set(parts.map(p => p.material));
  guns.dispose();
  assert.ok(parts.every(p => p.isDisposed()));
  assert.ok(scene.materials.every(m => !materials.has(m)));
  assert.equal(scene.meshes.length, 1);
  assert.equal(scene.lights.length, 0);
});

test('finite surface-specific impact bursts recycle capped pools, then clear and dispose', t => {
  const { guns, scene, step } = setup(t);
  const count = () => [scene.meshes.length, scene.materials.length, scene.textures.length];
  const before = count();
  const point = new Vector3(1, 1, 2);
  const normal = new Vector3(3, 0, 0);
  const impact = guns['spawnImpact'].bind(guns);
  impact(point, 'environment', Vector3.Zero());
  impact(new Vector3(NaN, 1, 0), 'environment', normal);
  assert.equal(guns.getVfxPoolStats().activeImpacts, 0);
  impact(point, 'environment', normal, false, false, 'urbanTruckBody');
  const sparks = guns['impactPool'];
  assert.ok(sparks.some(s => s.active && s.stretch > 1));
  assert.equal(guns.getVfxPoolStats().activeDust, 0);
  assert.ok(sparks.filter(s => s.active).every(s => s.vel.x > 0 && s.mesh.position.x > 1));
  impact(point, 'character', normal, true);
  assert.ok(sparks.some(s => s.active && s.mesh.material?.name === 'impactMatHeadshot'));
  for (let i = 0; i < 500; i++) {
    impact(point, 'environment', normal, false, false, 'urbanConcrete');
    guns['spawnBulletDecal'](point, normal);
  }
  const stats = guns.getVfxPoolStats();
  assert.deepEqual([stats.activeImpacts, stats.activeDust, stats.activeDecals], [64, 24, 48]);
  assert.deepEqual(count(), before);
  guns.setGraphicsQuality('LOW');
  assert.ok(guns.getVfxPoolStats().activeImpacts <= 16);
  assert.equal(guns.getVfxPoolStats().activeDust, 0);
  step(50);
  assert.equal(guns.getVfxPoolStats().activeImpacts, 0);
  guns.resetForNewMatch();
  assert.equal(guns.getVfxPoolStats().activeDecals, 0);
  const pooled = scene.meshes.filter(m => /Pool/.test(m.name));
  assert.ok(pooled.length >= 64);
  guns.dispose();
  assert.ok(pooled.every(m => m.isDisposed()));
});

test('mechanical and hit cues are silent without Web Audio or with a locked or muted bus', () => {
  const audio = new AudioEngine();
  const play = () => {
    audio.playMagRelease();
    audio.playMagSeat();
    audio.playBoltRack();
    audio.playDryFire();
    audio.playHitMarker(true);
  };
  assert.doesNotThrow(play);
  let tones = 0;
  const ctx = { currentTime: NaN, state: 'suspended' };
  Object.assign(audio, { ctx, sfxGain: {}, unlock() {}, triggerTone() { tones++; }, triggerNoiseBurst() {} });
  play();
  ctx.state = 'running';
  play();
  assert.equal(tones, 0);
  ctx.currentTime = 1;
  Object.assign(audio, { muted: true });
  play();
  assert.equal(tones, 0);
  Object.assign(audio, { muted: false });
  for (let i = 0; i < 100; i++) play();
  assert.equal(tones, 3);
});
