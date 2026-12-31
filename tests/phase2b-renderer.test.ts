import test from 'node:test';
import assert from 'node:assert/strict';
import { DynamicTexture, NullEngine, Scene } from '@babylonjs/core';
import { RemotePlayerRenderer } from '../src/multiplayer/RemotePlayerRenderer.ts';
import { EngineManager } from '../src/game/EngineManager.ts';
import { DEFAULT_SETTINGS } from '../src/settings/settingsStorage.ts';

test('100 stationary playing snapshots need no nameplate uploads and each changed plate uploads once', t => {
  const canvas = Object.getOwnPropertyDescriptor(globalThis, 'OffscreenCanvas');
  const labels: string[] = [];
  class Canvas {
    constructor(public width: number, public height: number) {}
    getContext() {
      return new Proxy({
        fillText: (text: string) => labels.push(text),
        createLinearGradient: () => ({ addColorStop() {} }),
        createRadialGradient: () => ({ addColorStop() {} }),
        measureText: () => ({ width: 48 }),
      }, { get: (target, key) => Reflect.get(target, key) ?? (() => {}) });
    }
  }
  Object.defineProperty(globalThis, 'OffscreenCanvas', { configurable: true, value: Canvas });
  t.after(() => {
    if (canvas) Object.defineProperty(globalThis, 'OffscreenCanvas', canvas);
    else Reflect.deleteProperty(globalThis, 'OffscreenCanvas');
  });

  const engine = new NullEngine();
  const scene = new Scene(engine);
  const renderer = new RemotePlayerRenderer(scene);
  t.after(() => { renderer.dispose(); scene.dispose(); engine.dispose(); });
  const uploads: string[] = [];
  const original = DynamicTexture.prototype.update;
  t.mock.method(DynamicTexture.prototype, 'update', function (this: DynamicTexture, ...args: Parameters<typeof original>) {
    if (this.name.startsWith('rem_np_tex_')) uploads.push(this.name);
    return original.apply(this, args);
  });

  const first = { id: 'a', name: 'Alpha', team: 'blue', characterId: 'assault', weaponId: 'ak47',
    x: 1, y: 0, z: 2, rotY: 0, pitch: 0, isAlive: true };
  const second = { ...first, id: 'b', name: 'Bravo', team: 'red', x: 4 };
  const snapshot = { phase: 'playing', mode: 'tdm', mapId: 'urban', localPlayerId: 'me', players: [first, second] };
  const game = Object.assign(Object.create(EngineManager.prototype), {
    sessionMode: 'multiplayer', gameMode: 'tdm', mpSnapshot: snapshot,
    settings: { teamColors: { ...DEFAULT_SETTINGS.teamColors } },
    mpActorPoseCache: new Map(), mapManager: { getCurrentMapId: () => 'urban' },
    remoteRenderer: renderer, pingSystem: { setTeamColors() {} },
    setCustomChatEnabled() {}, emitHudState() {},
  });
  const sync = () => game.syncMultiplayerState({ ...snapshot });
  const expect = (...ids: string[]) => assert.deepEqual(uploads.splice(0), ids.map(id => 'rem_np_tex_' + id));
  sync();
  expect('a', 'b');
  for (let i = 0; i < 100; i++) sync();
  expect();
  game.settings.teamColors.ally = '#123456';
  sync();
  expect('a');
  first.name = 'Charlie';
  sync();
  expect('a');
  assert.equal(labels.at(-1), 'Charlie');
  first.team = 'red';
  sync();
  expect('a');
  snapshot.players.shift();
  sync();
  expect();
  snapshot.players.unshift({ ...first, name: 'Delta' });
  sync();
  expect('a');
  assert.equal(labels.at(-1), 'Delta');
  sync();
  expect();
});
