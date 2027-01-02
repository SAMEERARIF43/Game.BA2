import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { NullEngine, Ray, Scene, Vector3, DynamicTexture } from '@babylonjs/core';
import { modelManifest, isModelUrl } from '../src/game/assetManifest.ts';
import { ModelAssetManager } from '../src/game/ModelAssetManager.ts';
import { buildOperatorRig, createOperatorPalette, type OperatorRig } from '../src/game/OperatorMeshBuilder.ts';
import { CHARACTERS, CHARACTER_IDS } from '../src/game/types.ts';
import { RemotePlayerRenderer } from '../src/multiplayer/RemotePlayerRenderer.ts';
import type { LobbyPlayerInfo } from '../src/multiplayer/types.ts';

function setup(t: TestContext) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  t.after(() => {
    scene.dispose();
    engine.dispose();
  });
  return scene;
}

// glTF 2.0 skinned triangle, one joint, two translation keys. All views are
// four-byte aligned and use the embedded BIN chunk. No filesystem/network I/O.
function triangle(external = false) {
  const positions = new Float32Array([-1, 1, 0, 1, 1, 0, 0, 3, 0]);
  const joints = new Uint8Array(12);
  const weights = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
  const times = new Float32Array([0, 1]);
  const keys = new Float32Array([0, 0, 0, 0, 0.1, 0]);
  const blocks = [positions, joints, weights, times, keys];
  let size = 0;
  const bufferViews = blocks.map((b) => {
    const byteOffset = size;
    size += b.byteLength;
    return { buffer: 0, byteOffset, byteLength: b.byteLength };
  });
  const data = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [{ mesh: 0, skin: 0, name: 'suit' }, { name: 'bone' }],
    skins: [{ joints: [1], skeleton: 1 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, JOINTS_0: 1, WEIGHTS_0: 2 } }] }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [-1, 1, 0], max: [1, 3, 0] },
      { bufferView: 1, componentType: 5121, count: 3, type: 'VEC4' },
      { bufferView: 2, componentType: 5126, count: 3, type: 'VEC4' },
      { bufferView: 3, componentType: 5126, count: 2, type: 'SCALAR', min: [0], max: [1] },
      { bufferView: 4, componentType: 5126, count: 2, type: 'VEC3' },
    ],
    animations: ['Idle', 'Running', 'Crouch', 'Fire', 'Reload', 'Death'].map((name) => ({
      name,
      samplers: [{ input: 3, output: 4 }],
      channels: [{ sampler: 0, target: { node: 1, path: 'translation' } }],
    })),
    bufferViews,
    buffers: [{ byteLength: size }],
    images: external ? [{ uri: 'https://evil.example/out.png' }] : [],
  };
  const json = new TextEncoder().encode(JSON.stringify(data));
  const len = (json.length + 3) & ~3;
  const bytes = new Uint8Array(28 + len + size);
  const view = new DataView(bytes.buffer);
  [0x46546c67, 2, bytes.length, len, 0x4e4f534a].forEach((n, i) => view.setUint32(i * 4, n, true));
  bytes.fill(32, 20, 20 + len);
  bytes.set(json, 20);
  view.setUint32(20 + len, size, true);
  view.setUint32(24 + len, 0x004e4942, true);
  blocks.forEach((b, i) => bytes.set(new Uint8Array(b.buffer), 28 + len + bufferViews[i].byteOffset));
  return bytes;
}

const enabled = { glbUrl: '/models/soldier.glb', height: 1.85, offsetY: 0.04 };

test('model manifest defaults to no requests and rejects traversal and external URLs', async (t) => {
  assert.ok(isModelUrl('/models/soldier.glb') && isModelUrl('/models/operators/rig-01.glb'));
  for (const value of [
    null,
    undefined,
    '/models/',
    '/models//x.glb',
    'https://evil.example/x.glb',
    'http://example.org/a.glb',
    '//host/x.glb',
    '/models/../secret.glb',
    '/models/%2e%2e/x.glb',
    '/models/..\\secret.glb',
    '/models/a.glb?x=1',
    '/models/x.gltf',
    'javascript:alert(1)',
    'data:foo',
  ]) {
    assert.equal(isModelUrl(value), false);
  }
  const scene = setup(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('unexpected request');
  });
  const manager = ModelAssetManager.forScene(scene);
  assert.equal(ModelAssetManager.forScene(scene), manager);
  for (const id of CHARACTER_IDS) {
    assert.equal(modelManifest[id].glbUrl, null);
    assert.equal(await manager.instantiate(id), null);
  }
  assert.equal(await manager.instantiate('__proto__' as never), null);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(manager.cachedCount, 0);
});

test('real GLB load deduplicates requests and preserves independent animated skins and handedness', async (t) => {
  const scene = setup(t);
  let requests = 0;
  const manager = ModelAssetManager.forNullEngineTests(
    scene,
    async () => {
      requests++;
      return triangle();
    },
    { assault: enabled },
  );
  const [a, b] = await Promise.all([manager.instantiate('assault'), manager.instantiate('assault')]);
  assert.ok(a && b);
  assert.equal(requests, 1);
  assert.equal(manager.cachedCount, 1);
  assert.equal(manager.instanceCount, 2);
  assert.notEqual(a.root, b.root);
  assert.equal(scene.skeletons.length, 2);
  assert.notEqual(scene.skeletons[0], scene.skeletons[1]);
  for (const key of ['idle', 'run', 'crouch', 'fire', 'reload', 'death'] as const) {
    assert.ok(a.animations[key] && b.animations[key]);
    assert.notEqual(a.animations[key], b.animations[key]);
  }
  assert.notEqual(
    a.animations.idle!.targetedAnimations[0].target,
    b.animations.idle!.targetedAnimations[0].target,
  );
  assert.ok(a.root.getChildMeshes().some((m) => m.name.endsWith('__root__') && m.scaling.z < 0));
  assert.ok(a.root.getChildMeshes().every((m) => !m.isPickable && !m.checkCollisions));
  const { min, max } = a.root.getHierarchyBoundingVectors();
  assert.ok(Math.abs(min.y - 0.04) < 0.0001 && Math.abs(max.y - min.y - 1.85) < 0.0001);
  a.root.position.x = 7;
  assert.equal(b.root.position.x, 0);
  a.play('reload');
  b.play('run');
  assert.ok(a.animations.reload?.isPlaying && b.animations.run?.isPlaying);
  a.dispose();
  assert.equal(manager.instanceCount, 1);
  assert.equal(scene.skeletons.length, 1);
  manager.dispose();
  await Promise.resolve();
  assert.deepEqual(
    [
      manager.instanceCount,
      manager.cachedCount,
      scene.meshes.length,
      scene.transformNodes.length,
      scene.skeletons.length,
      scene.animationGroups.length,
    ],
    [0, 0, 0, 0, 0, 0],
  );
});

test('missing, corrupt, embedded external data and disallowed GLB all fall back without retries', async (t) => {
  const scene = setup(t);
  let requests = 0;
  const manager = ModelAssetManager.forNullEngineTests(
    scene,
    async (url) => {
      requests++;
      if (url.endsWith('missing.glb')) throw new Error('404');
      return url.endsWith('external.glb') ? triangle(true) : new Uint8Array(28);
    },
    {
      assault: enabled,
      vanguard: { ...enabled, glbUrl: '/models/missing.glb' },
      breacher: { ...enabled, glbUrl: '/models/external.glb' },
      marksman: { ...enabled, glbUrl: '/models/../private.glb' },
    },
  );
  for (let round = 0; round < 2; round++)
    for (const id of CHARACTER_IDS) assert.equal(await manager.instantiate(id), null);
  assert.equal(requests, 3);
  assert.equal(scene.meshes.length, 0);
  scene.dispose();
  assert.equal(manager.cachedCount, 0);
});

test('scene reset aborts in-flight requests and discards late completions', async (t) => {
  const scene = setup(t);
  const { promise, resolve } = Promise.withResolvers<Uint8Array>();
  let signal: AbortSignal | undefined;
  const manager = ModelAssetManager.forNullEngineTests(
    scene,
    async (_, s) => {
      signal = s;
      return promise;
    },
    { assault: enabled },
  );
  const request = manager.instantiate('assault');
  manager.clear();
  assert.ok(signal?.aborted);
  resolve(triangle());
  assert.equal(await request, null);
  assert.equal(scene.meshes.length, 0);
  assert.equal(manager.cachedCount, 0);
});

test('a burst of joins is bounded and releasing a parent returns the instance slot', async (t) => {
  const scene = setup(t);
  const manager = ModelAssetManager.forNullEngineTests(scene, async () => triangle(), { assault: enabled });
  const models = await Promise.all(Array.from({ length: 34 }, () => manager.instantiate('assault')));
  assert.equal(models.filter(Boolean).length, 32);
  assert.equal(manager.cachedCount, 1);
  models[0]!.root.dispose();
  assert.equal(manager.instanceCount, 31);
  assert.ok(await manager.instantiate('assault'));
  manager.clear();
  await Promise.resolve();
  assert.deepEqual(
    [
      manager.instanceCount,
      manager.cachedCount,
      scene.meshes.length,
      scene.transformNodes.length,
      scene.skeletons.length,
      scene.animationGroups.length,
    ],
    [0, 0, 0, 0, 0, 0],
  );
});

test('4v4 gear preserves original hit volumes, shares materials and resets finite poses across rounds', (t) => {
  const scene = setup(t);
  const gear = { assault: 'boomMic', vanguard: 'ponytailMid', breacher: 'shellLoop', marksman: 'opticGlow' };
  for (let round = 0; round < 2; round++) {
    const squad: OperatorRig[] = [];
    const palettes = ['blue', 'red'].map((color) => {
      const team = color as 'red' | 'blue';
      const palette = createOperatorPalette(scene, team, 'squad_' + team);
      for (const characterId of CHARACTER_IDS) {
        const id = team + '_' + characterId;
        const hitboxMetadata = { isBot: true, botId: id, team };
        const rig = buildOperatorRig(scene, {
          id,
          team,
          palette,
          characterId,
          hitboxMetadata,
          initialWeaponId: CHARACTERS[characterId].signatureGunId,
        });
        const x = squad.length * 3;
        rig.root.position.x = x;
        squad.push(rig);
        const parts = rig.root.getChildMeshes();
        if (!round && team === 'blue')
          t.diagnostic(
            characterId + ' meshes ' + parts.length + ', materials ' + new Set(parts.map((m) => m.material)).size,
          );
        assert.ok(parts.length <= 48);
        assert.ok(parts.some((m) => m.name === 'op_' + gear[characterId] + '_' + id));
        assert.equal(parts.find((m) => m.name === 'op_belt_' + id)?.material, palette.shellMat);
        for (const mesh of parts) {
          assert.equal(mesh.checkCollisions, false);
          assert.equal(mesh.isPickable, mesh === rig.bodyMesh || mesh === rig.headMesh);
          mesh.computeWorldMatrix(true);
        }
        assert.deepEqual(rig.headMesh.metadata, { ...hitboxMetadata, zone: 'head' });
        assert.deepEqual(rig.bodyMesh.metadata, { ...hitboxMetadata, zone: 'body' });
        const hit = (dx: number, y: number, back = false) =>
          scene.pickWithRay(new Ray(new Vector3(x + dx, y, back ? -4 : 4), new Vector3(0, 0, back ? 1 : -1), 6))
            ?.pickedMesh?.name;
        assert.equal(hit(0, 1.7), rig.headMesh.name);
        assert.equal(hit(0, 1.16), rig.bodyMesh.name);
        assert.equal(hit(0, 1.28, true), rig.bodyMesh.name);
        assert.equal(hit(0.266, 1.481), rig.bodyMesh.name);
        assert.equal(hit(0.16, 1.7), undefined);
        assert.equal(hit(0.28, 1.16), undefined);

        const { motion, pivot, weaponAssembly } = rig;
        motion.update(0.05, 5, 'sprint', 0.1);
        assert.notEqual(rig.legLPivot.rotation.x, rig.legRPivot.rotation.x);
        rig.muzzlePoint.computeWorldMatrix(true);
        const firingPose = rig.muzzlePoint.getAbsolutePosition().clone();
        motion.fire();
        motion.update(0, 0, 'stand', 0.1);
        rig.muzzlePoint.computeWorldMatrix(true);
        assert.ok(rig.muzzlePoint.getAbsolutePosition().equalsWithEpsilon(firingPose, 0.0001));
        motion.update(0.05);
        assert.ok(weaponAssembly.rotation.x < 0);
        const hand = scene.getTransformNodeByName('op_hand_L_' + id)!;
        const rest = hand.position.clone();
        motion.update(0.05, 0, 'stand', 0, true, 0.5);
        assert.ok(Vector3.Distance(hand.position, rest) > 0.1);
        for (let i = 0; i < 25; i++) motion.update(0.05, 0, 'crouch');
        assert.ok(Math.abs(pivot.position.y + 0.24) < 0.001);
        motion.update(2, 0, 'stand', NaN, false);
        assert.ok(pivot.rotation.x > 0.4 && pivot.rotation.x < 0.6);
        for (let i = 0; i < 10; i++) motion.update(0.05, 0, 'stand', 0, false);
        assert.ok(pivot.rotation.x > 1.4);
        motion.update(NaN, Infinity, 'stand', NaN, true);
        assert.equal(pivot.rotation.x, 0);
        assert.ok(parts.every((m) => m.computeWorldMatrix(true).m.every(Number.isFinite)));
      }
      return palette;
    });
    assert.equal(squad.length, 8);
    t.diagnostic(
      '4v4 meshes ' +
        scene.meshes.length +
        ', materials ' +
        scene.materials.length +
        ', textures ' +
        scene.textures.length,
    );
    assert.ok(scene.materials.length <= 54);
    for (const rig of squad) {
      rig.root.dispose();
      rig.headMat.dispose();
      rig.bodyMat.dispose();
    }
    palettes.forEach((p) => p.dispose());
    assert.deepEqual([scene.meshes.length, scene.materials.length, scene.transformNodes.length], [0, 0, 0]);
    assert.ok(scene.textures.length <= 1);
  }
});

test('remote stance and respawn preserve nameplate uploads and leave no avatars on disconnect', (t) => {
  const canvas = Object.getOwnPropertyDescriptor(globalThis, 'OffscreenCanvas');
  class Canvas {
    constructor(
      public width: number,
      public height: number,
    ) {}
    getContext() {
      return new Proxy(
        {
          createLinearGradient: () => ({ addColorStop() {} }),
          createRadialGradient: () => ({ addColorStop() {} }),
          measureText: () => ({ width: 48 }),
        },
        { get: (target, key) => Reflect.get(target, key) ?? (() => {}) },
      );
    }
  }
  Object.defineProperty(globalThis, 'OffscreenCanvas', { configurable: true, value: Canvas });
  t.after(() => {
    if (canvas) Object.defineProperty(globalThis, 'OffscreenCanvas', canvas);
    else Reflect.deleteProperty(globalThis, 'OffscreenCanvas');
  });

  const scene = setup(t);
  const renderer = new RemotePlayerRenderer(scene);
  const uploads: string[] = [];
  const original = DynamicTexture.prototype.update;
  t.mock.method(
    DynamicTexture.prototype,
    'update',
    function (this: DynamicTexture, ...args: Parameters<typeof original>) {
      if (this.name.startsWith('rem_np_tex_')) uploads.push(this.name);
      return original.apply(this, args);
    },
  );

  const player = {
    id: 'remote',
    name: 'Falcon',
    team: 'blue',
    characterId: 'vanguard',
    weaponId: 'smg',
    x: 1,
    y: 0,
    z: 2,
    rotY: 0,
    pitch: 0,
    isAlive: true,
    stance: 'crouch',
  } as LobbyPlayerInfo;
  const sync = () => {
    renderer.syncPlayers([player], 'me');
    renderer.update(0.05);
  };
  const counts = () => [
    scene.meshes.length,
    scene.materials.length,
    scene.textures.length,
    scene.transformNodes.length,
  ];
  let disconnected: number[] | undefined;
  for (let cycle = 0; cycle < 3; cycle++) {
    player.stance = 'crouch';
    for (let i = 0; i < 100; i++) sync();
    assert.deepEqual(uploads.splice(0), ['rem_np_tex_remote']);
    const plate = scene.getMeshByName('rem_np_remote')!;
    const head = scene.getMeshByName('op_head_rem_remote')!;
    const pivot = scene.getTransformNodeByName('op_pivot_rem_remote')!;
    assert.equal(plate.parent?.name, 'op_root_rem_remote');
    assert.equal(plate.position.y, 2.22);
    assert.equal(head.metadata.playerId, 'remote');
    assert.equal(head.metadata.zone, 'head');
    assert.ok(pivot.position.y < -0.23);
    player.isAlive = false;
    for (let i = 0; i < 10; i++) sync();
    assert.ok(!plate.isVisible && !head.isPickable && pivot.rotation.x > 1.4);
    player.stance = 'stand';
    player.isAlive = true;
    sync();
    assert.ok(plate.isVisible && head.isPickable);
    assert.equal(pivot.rotation.x, 0);
    assert.equal(uploads.length, 0);
    renderer.syncPlayers([], 'me');
    assert.ok(head.isDisposed() && plate.isDisposed() && pivot.isDisposed());
    disconnected ??= counts();
    assert.deepEqual(counts(), disconnected);
  }
  renderer.dispose();
  assert.equal(scene.meshes.length, 0);
  assert.equal(scene.materials.length, 0);
});
