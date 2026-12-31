import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { MeshBuilder, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { AudioEngine } from '../src/game/AudioEngine.ts';
import { SpatialAudioGeometry } from '../src/game/EngineManager.ts';
import type { LobbyPlayerInfo } from '../src/multiplayer/types.ts';

class Param {
  value = 0;
  setValueAtTime(n: number) { assert.ok(Number.isFinite(n)); this.value = n; }
  setTargetAtTime(n: number) { this.setValueAtTime(n); }
  exponentialRampToValueAtTime() {}
}

class MockNode {
  type = '';
  gain = new Param(); frequency = new Param(); Q = new Param();
  threshold = new Param(); knee = new Param(); ratio = new Param(); attack = new Param(); release = new Param();
  positionX = new Param(); positionY = new Param(); positionZ = new Param();
  forwardX = new Param(); forwardY = new Param(); forwardZ = new Param();
  upX = new Param(); upY = new Param(); upZ = new Param();
  output: MockNode | null = null;
  onended: (() => void) | null = null;
  constructor(readonly kind: string) {}
  connect(node: MockNode) { this.output = node; }
  disconnect() { this.output = null; }
  start() {}
  stop() {}
}

class Context {
  state = 'running';
  currentTime = 0;
  sampleRate = 8000;
  listener: any = new MockNode('listener');
  destination = new MockNode('destination');
  nodes: MockNode[] = [];
  add(kind: string) { const node = new MockNode(kind); this.nodes.push(node); return node; }
  createGain() { return this.add('gain'); }
  createBufferSource() { return this.add('noise'); }
  createOscillator() { return this.add('osc'); }
  createBiquadFilter() { return this.add('filter'); }
  createDynamicsCompressor() { return this.add('compressor'); }
  createPanner() { return this.add('panner'); }
  createBuffer(_: number, length: number) { return { getChannelData: () => new Float32Array(length) }; }
  async close() { this.state = 'closed'; }
  async resume() { throw new Error('gesture required'); }
}

const clear = () => false;
const ground = () => true;
const origin = { x: 0, y: 1.5, z: 0 };
const forward = { x: 0, y: 0, z: 1 };
const up = { x: 0, y: 1, z: 0 };
const actor = (id: string, x = 0, z = 5) => ({
  id, x, y: 0, z, isAlive: true, stance: 'stand', isBot: id === 'bot',
} as LobbyPlayerInfo);

function setup(t: TestContext, suspended = false) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const ctx = new Context();
  const audio = new AudioEngine();
  if (suspended) ctx.state = 'suspended';
  const env: any = {};
  Object.defineProperty(globalThis, 'window', { value: env, configurable: true });
  t.after(() => {
    audio.dispose();
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  audio.unlock(); // No Web Audio available yet.
  assert.equal(ctx.nodes.length, 0);
  env.AudioContext = function () { return ctx; };
  audio.unlock();
  audio.syncListener(origin, forward, up);
  const base = ctx.nodes.length;
  const panners = () => ctx.nodes.filter(n => n.kind === 'panner') as any[];
  const sync = (...players: LobbyPlayerInfo[]) => audio.syncRemotePlayers(players, 'me', ground, clear);
  const live = () => ctx.nodes.slice(base).filter(n => n.output !== null).length;
  return { audio, ctx, panners, sync, live };
}

test('camera and emitter coordinates share handedness, rolloff, SFX routing and legacy fallbacks', t => {
  const { audio, ctx, sync, panners } = setup(t);
  const listener = ctx.listener;
  audio.syncListener({ ...origin, z: 3 }, forward, up);
  assert.deepEqual([listener.positionY.value, listener.positionZ.value, listener.forwardZ.value,
    listener.upY.value], [1.5, -3, -1, 1]);
  sync(actor('left', -5), actor('right', 10), actor('far', 100));
  for (const id of ['left', 'right', 'far']) audio.playRemoteShot(id, 'ak47', clear);
  assert.equal(panners().length, 2);
  const [left, right] = panners();
  assert.deepEqual([left.positionX.value, right.positionX.value, left.positionZ.value], [-5, 10, -5]);
  assert.deepEqual([left.panningModel, left.distanceModel, left.refDistance, left.rolloffFactor, left.maxDistance],
    ['HRTF', 'inverse', 3, 1, 75]);
  assert.equal(left.output.output, (audio as any).sfxGain);
  assert.equal(left.output.output.output, (audio as any).masterGain);
  audio.syncListener(origin, { x: 1, y: 0, z: 0 }, up);
  assert.equal(listener.forwardX.value, 1);
  const legacy: number[][] = [];
  ctx.listener = { setPosition: (...v: number[]) => legacy.push(v), setOrientation: (...v: number[]) => legacy.push(v) };
  audio.syncListener(origin, forward, up);
  assert.deepEqual(legacy, [[0, 1.5, -0], [0, 0, -1, 0, 1, -0]]);
});

test('real Babylon solids filter a blocked gunshot only, ground rejects jumping, and map cleanup removes geometry', t => {
  const { audio, ctx, sync, panners } = setup(t);
  const engine = new NullEngine();
  const scene = new Scene(engine);
  t.after(() => { scene.dispose(); engine.dispose(); });
  const geometry = new SpatialAudioGeometry();
  const box = (name: string, width: number, height: number, depth: number, y: number, z: number) => {
    const m = MeshBuilder.CreateBox(name, { width, height, depth }, scene);
    m.position.set(0, y, z);
    m.checkCollisions = true;
    return m;
  };
  box('wall', 3, 4, 0.5, 2, 3);
  box('floor', 40, 1, 40, -0.5, 0);
  const local = box('player', 1, 2, 1, 1, 0);
  geometry.eye.copyFromFloats(0, 1.5, 0);
  geometry.load(scene, local);
  assert.equal(geometry.grounded(0, 0, 1), true);
  assert.equal(geometry.grounded(0, 1, 1), false);
  assert.equal(geometry.blocked(0, 1, 1), false, 'cover beyond the source');
  sync(actor('clear', 7), actor('behind', 0));
  audio.playRemoteShot('clear', 'smg', geometry.blocked);
  assert.equal(ctx.nodes.some(n => n.type === 'lowpass'), false);
  audio.playRemoteShot('behind', 'smg', geometry.blocked);
  const filters = ctx.nodes.filter(n => n.type === 'lowpass');
  assert.equal(filters.length, 1);
  assert.equal(filters[0].frequency.value, 1100);
  assert.equal(filters[0].output, panners()[1]);
  const gainFor = (target: MockNode) => ctx.nodes.find(n => n.output === target)!.gain.value;
  assert.equal(gainFor(filters[0]), gainFor(panners()[0]) * 0.35);
  geometry.clear();
  assert.equal(geometry.blocked(0, 1, 5), false);
});

test('distance-paced walk, sprint and crouch suppress local, stationary, airborne, slide, dead and teleported actors', t => {
  const { audio, ctx, panners } = setup(t);
  const p = actor('bot');
  const step = (dx: number) => {
    ctx.currentTime += 0.05;
    p.x += dx;
    audio.syncRemotePlayers([p, actor('me', p.x)], 'me', (_x, y) => y === 0, clear);
  };
  const gains: number[] = [];
  for (const [stance, speed, count] of [['stand', 6.2, 7], ['sprint', 9.1, 6], ['crouch', 3.5, 10]] as const) {
    p.stance = stance;
    ctx.currentTime += 0.3;
    step(0);
    const before = panners().length;
    for (let i = 1; i < count; i++) {
      step(speed / 20);
      if (i % 3 === 0) step(0); // A room patch without a new movement packet.
    }
    assert.equal(panners().length, before);
    step(speed / 20 + 0.001);
    assert.equal(panners().length, before + 1);
    gains.push(ctx.nodes.filter(n => n.kind === 'gain').at(-2)!.gain.value);
  }
  assert.ok(gains[1] > gains[0] && gains[0] > gains[2]);
  step(0);
  step(-15);
  p.y = 1;
  for (let i = 0; i < 9; i++) step(0.5);
  p.y = 0;
  p.stance = 'slide';
  for (let i = 0; i < 8; i++) step(0.6);
  p.isAlive = false;
  p.stance = 'stand';
  for (let i = 0; i < 8; i++) step(0.6);
  p.isAlive = true;
  step(12);
  assert.equal(panners().length, 3);
});

test('seven 960 RPM shooters respect per-emitter rates, global burst budget, voice cap and cleanup', t => {
  const { audio, ctx, sync, panners, live } = setup(t);
  const players = Array.from({ length: 7 }, (_, i) => actor('r' + i, i));
  sync(...players);
  const burst = () => players.forEach(p => audio.playRemoteShot(p.id, 'smg', clear));
  burst();
  burst();
  assert.equal(panners().length, 7);
  for (let i = 0; i < 20; i++) { ctx.currentTime += 0.0625; burst(); }
  assert.equal(panners().length, 16);
  sync(...players.slice(1));
  assert.ok(panners().filter(p => p.output).length < 16);
  audio.clearSpatial();
  assert.equal(live(), 0);
  burst();
  assert.equal(panners().length, 16);
  audio.syncListener(origin, forward, up);
  const group = Array.from({ length: 12 }, (_, i) => actor('r' + i, i));
  sync(...group);
  group.forEach(p => audio.playRemoteShot(p.id, 'sniper', clear));
  assert.equal(panners().length, 26);
  audio.setAmbientEnvironment('urban');
  assert.equal(live(), 0);
  audio.syncListener(origin, forward, up);
  sync(...players);
  burst();
  audio.dispose();
  assert.equal(live(), 0);
  assert.equal(ctx.state, 'closed');
  t.diagnostic('16 peak spatial voices, 0 connected spatial nodes after rematch, map change and disposal');
});

test('natural completion, suspended-clock timeout, mute and SFX toggle release spatial sources', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { audio, ctx, sync, panners } = setup(t);
  sync(actor('remote'));
  const shot = () => { ctx.currentTime += 0.1; audio.playRemoteShot('remote', 'shotgun', clear); };
  shot();
  const sources = ctx.nodes.filter(n => n.onended);
  assert.equal(sources.length, 5);
  sources.slice(0, 4).forEach(n => n.onended!());
  assert.ok(panners()[0].output);
  sources[4].onended!();
  assert.equal(panners()[0].output, null);
  shot();
  t.mock.timers.tick(601);
  assert.equal(panners()[1].output, null);
  shot();
  audio.setVolumes(1, 1, 1, true);
  assert.equal(panners()[2].output, null);
  shot();
  audio.setVolumes(1, 1, 1, false, false);
  shot();
  assert.equal(panners().length, 3);
});

test('rejected resume, missing audio, non-finite coordinates and malformed levels degrade silently', async t => {
  const { audio, ctx, sync, panners } = setup(t, true);
  await new Promise(resolve => setImmediate(resolve));
  sync(actor('remote'));
  audio.playRemoteShot('remote', 'ak47', clear);
  assert.equal(panners().length, 0);
  ctx.state = 'running';
  audio.syncListener(origin, forward, up);
  for (const invalid of [Infinity, NaN, 1e20]) {
    sync(actor('remote', invalid));
    audio.playRemoteShot('remote', 'ak47', clear);
    sync(actor('remote'));
    audio.syncListener(origin, { ...forward, x: invalid }, up);
    audio.playRemoteShot('remote', 'ak47', clear);
  }
  assert.equal(panners().length, 0);
  audio.setVolumes(NaN, Infinity, -1, false);
  assert.equal(audio.getVolumeState().effectiveSfxGain, 0);
});
