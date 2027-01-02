import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { DirectionalLight, HemisphericLight, Mesh, NullEngine, Ray, Scene, Vector3 } from '@babylonjs/core';
import { SceneLoader } from '@babylonjs/core/Loading/sceneLoader';
import { ModelAssetManager } from '../src/game/ModelAssetManager.ts';
import { modelManifest, isModelUrl, type UrbanPropId } from '../src/game/assetManifest.ts';
import { MapManager } from '../src/maps/MapManager.ts';

const sizes: Record<UrbanPropId, number[]> = {
  armoredTruck: [2.1, 2.03, 4.4],
  patrolVan: [2.1, 2.03, 4.4],
  jersey36: [3.6, 1.16, 0.72],
  checkpoint34: [3.4, 1.16, 0.72],
};
const ids = Object.keys(sizes) as UrbanPropId[];
const read = (url: string) => new Uint8Array(readFileSync(new URL('../public' + url, import.meta.url)));
const rounded = (v: Vector3) => v.asArray().map((x) => Math.round(x * 1e4) / 1e4 || 0);

function fixture(t: TestContext) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const maps = new MapManager(
    scene,
    new DirectionalLight('sun', Vector3.Down(), scene),
    new HemisphericLight('hemi', Vector3.Up(), scene),
    new DirectionalLight('rim', Vector3.Down(), scene),
    null,
  );
  t.after(() => {
    maps.dispose();
    scene.dispose();
    engine.dispose();
  });
  return { scene, maps };
}

function checkBounds(scene: Scene) {
  // Captured from 09882a4 before mounting. Includes rotation, full world matrix,
  // parent, min/max bounds and both flags for every pickable or colliding mesh.
  const shapes = scene.meshes
    .filter((m) => m.checkCollisions || m.isPickable)
    .map((m) => {
      const matrix = Array.from(m.computeWorldMatrix(true).m);
      const b = m.getBoundingInfo().boundingBox;
      return [
        m.name,
        m.checkCollisions,
        m.isPickable,
        m.parent?.name ?? null,
        m.position.asArray(),
        m.rotation.asArray(),
        m.scaling.asArray(),
        matrix,
        b.minimumWorld.asArray(),
        b.maximumWorld.asArray(),
      ];
    });
  assert.deepEqual(
    [
      shapes.filter((r) => r[1] && !r[3]).length,
      shapes.filter((r) => r[1]).length,
      shapes.filter((r) => r[2] && !r[3]).length,
      shapes.filter((r) => r[2]).length,
    ],
    [61, 64, 125, 128],
  );
  assert.equal(
    createHash('sha256').update(JSON.stringify(shapes)).digest('hex'),
    'ef879eb0942ec754fa7d210945ccf730b1da7dfd7d935ca029016504fbec33ab',
  );
}

test('Urban exports are self-contained Blender GLB 2.0 models within per-asset and combined budgets', () => {
  let bytes = 0;
  for (const id of ids) {
    const spec = modelManifest[id];
    assert.ok(isModelUrl(spec.glbUrl));
    assert.match(spec.glbUrl, /^\/models\/urban-[a-z0-9-]+\.glb$/);
    const b = Buffer.from(read(spec.glbUrl));
    const vehicle = sizes[id][1] === 2.03;
    bytes += b.length;
    assert.ok(b.length <= (vehicle ? 350000 : 150000));
    assert.equal(b.toString('ascii', 0, 4), 'glTF');
    assert.equal(b.readUInt32LE(4), 2);
    assert.equal(b.readUInt32LE(8), b.length);
    assert.equal(b.toString('ascii', 16, 20), 'JSON');
    const end = 20 + b.readUInt32LE(12);
    assert.equal(b.readUInt32LE(end + 4), 0x004e4942);
    assert.equal(end + 8 + b.readUInt32LE(end), b.length);
    const gltf = JSON.parse(b.toString('utf8', 20, end), (key, value) => {
      assert.doesNotMatch(key, /^(uri|url|script|extras|__proto__)$/i);
      if (typeof value === 'string') assert.doesNotMatch(value, /https?:|javascript:|data:/i);
      return value;
    });
    assert.equal(gltf.asset.version, '2.0');
    assert.match(gltf.asset.generator, /Blender/);
    assert.deepEqual(gltf.extensionsUsed ?? [], vehicle ? ['KHR_materials_emissive_strength'] : []);
    assert.equal(gltf.buffers.length, 1);
    assert.equal(gltf.images?.length ?? 0, 0);
    assert.equal(gltf.meshes.length, 1);
    const primitives = gltf.meshes[0].primitives;
    assert.ok(primitives.length <= (vehicle ? 6 : 4));
    assert.ok(gltf.materials.length <= (vehicle ? 6 : 4));
    let triangles = 0;
    for (const p of primitives) {
      assert.equal(p.mode ?? 4, 4);
      triangles += gltf.accessors[p.indices].count / 3;
    }
    assert.ok(triangles > 0 && triangles <= (vehicle ? 6000 : 2000));
    assert.equal(spec.height, sizes[id][1]);
  }
  assert.ok(bytes <= 1000000);
});

test('each real GLB shares geometry and materials across independent grounded instances', async (t) => {
  const { scene } = fixture(t);
  const requests: string[] = [];
  const assets = ModelAssetManager.forNullEngineTests(
    scene,
    async (url) => {
      requests.push(url);
      return read(url);
    },
    {},
  );
  const original = scene.materials.length;
  for (const id of ids) {
    const [a, b] = await Promise.all([assets.instantiate(id), assets.instantiate(id)]);
    assert.ok(a && b && a.root !== b.root);
    const { min, max } = a.root.getHierarchyBoundingVectors();
    assert.deepEqual(rounded(max.subtract(min)), sizes[id]);
    assert.ok(Math.abs(min.y) < 1e-5 && Math.abs(min.x + max.x) < 1e-5 && Math.abs(min.z + max.z) < 1e-5);
    const parts = (root: typeof a.root) => root.getChildMeshes().filter((m) => m.getTotalVertices()) as Mesh[];
    const left = parts(a.root),
      right = parts(b.root);
    assert.equal(left.length, sizes[id][1] === 2.03 ? 6 : 4);
    left.forEach((m, i) => {
      assert.ok(!m.isPickable && !m.checkCollisions && m.renderingGroupId === 0);
      assert.ok(m.geometry && m.geometry === right[i].geometry);
      assert.ok(m.material && m.material === right[i].material);
    });
    a.dispose();
    assert.ok(right.every((m) => !m.isDisposed()));
    b.dispose();
  }
  assert.equal(requests.length, 4);
  assert.equal(assets.cachedCount, 4);
  assets.clear();
  await Promise.resolve();
  assert.deepEqual(
    [
      assets.instanceCount,
      assets.cachedCount,
      scene.meshes.length,
      scene.transformNodes.length,
      scene.materials.length - original,
      scene.geometries.length,
    ],
    [0, 0, 0, 0, 0, 0],
  );
});

test('clearing a map during Babylon loader activation releases the late container', async (t) => {
  const { scene } = fixture(t);
  const assets = ModelAssetManager.forNullEngineTests(scene, async (url) => read(url), {});
  const counts = () => [
    scene.meshes.length,
    scene.transformNodes.length,
    scene.geometries.length,
    scene.materials.length,
    // Babylon initializes one scene-wide lighting lookup on the first PBR material.
    scene.textures.filter((texture) => texture !== scene.environmentBRDFTexture).length,
  ];
  const initial = counts();
  let activated = false;
  const observer = SceneLoader.OnPluginActivatedObservable.addOnce(() => {
    activated = true;
    assets.clear();
  });
  t.after(() => {
    SceneLoader.OnPluginActivatedObservable.remove(observer);
  });
  assert.equal(await assets.instantiate('armoredTruck'), null);
  assert.ok(activated);
  assert.equal(assets.cachedCount + assets.instanceCount, 0);
  assert.deepEqual(counts(), initial);
});

test('NullEngine previews and matches retain the procedural map without network requests', async (t) => {
  const { scene, maps } = fixture(t);
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('unexpected network');
  });
  maps.loadMatchMap('urban');
  await Promise.resolve();
  checkBounds(scene);
  assert.equal(scene.getMeshByName('truck_mid_s_chassis')?.visibility, 1);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(ModelAssetManager.forScene(scene).cachedCount, 0);
});

test('live mounts preserve every collider and ray target, survive rematch and release on Desert swap', async (t) => {
  const { scene, maps } = fixture(t);
  let reads = 0;
  const assets = ModelAssetManager.forNullEngineTests(
    scene,
    async (url) => {
      reads++;
      return read(url);
    },
    {},
  );
  t.mock.method(ModelAssetManager, 'forScene', () => assets);
  maps.loadMap('urban');
  checkBounds(scene);
  assert.equal(reads, 0);
  const probe = () => {
    const names = [
      'truck_mid_s_chassis',
      'truck_mid_s_cabin',
      'van_center_cabin',
      'barrier_c1_mid',
      'barrier_n1_foot',
    ];
    return names.map((name) => {
      const m = scene.getMeshByName(name)!;
      const center = m.getBoundingInfo().boundingBox.centerWorld;
      const hit = scene.pickWithRay(new Ray(center.add(new Vector3(0, 0, 4)), new Vector3(0, 0, -1), 6));
      assert.equal(hit?.pickedMesh?.name, name);
      return hit?.distance;
    });
  };
  const before = probe();
  const counts = () => [
    scene.meshes.length,
    scene.materials.length,
    scene.transformNodes.length,
    scene.textures.length,
  ];
  const baseline = counts();
  for (let pass = 1; pass <= 2; pass++) {
    maps.loadMatchMap('urban');
    assert.equal(scene.getMeshByName('truck_mid_s_chassis')?.visibility, 1);
    for (let i = 0; i < 300 && assets.instanceCount !== 7; i++) await delay(10);
    assert.equal(assets.instanceCount, 7);
    assert.equal(assets.cachedCount, 4);
    assert.equal(reads, pass * 4);
    checkBounds(scene);
    assert.deepEqual(probe(), before);
    for (const m of scene.meshes.filter((m) => /^(truck_mid_|van_center|barrier_)/.test(m.name))) {
      assert.ok(m.isEnabled() && m.isVisible && m.visibility === 0, m.name);
    }
    const models = scene.meshes.filter((m) => m.name.startsWith('model_'));
    assert.equal(models.length, 41);
    assert.ok(models.every((m) => !m.isPickable && !m.checkCollisions));
    const mounted = counts();
    maps.loadMatchMap('urban');
    await Promise.resolve();
    assert.deepEqual(counts(), mounted);
    assert.equal(reads, pass * 4);
    maps.loadMatchMap('desert');
    await Promise.resolve();
    assert.ok(models.every((m) => m.isDisposed()));
    assert.equal(assets.instanceCount + assets.cachedCount, 0);
    assert.equal(reads, pass * 4);
    maps.loadMap('urban');
    assert.deepEqual(counts(), baseline);
  }
});

test('slow and failed Urban requests leave cover visible and never mount after exit', async (t) => {
  const { scene, maps } = fixture(t);
  const gate = Promise.withResolvers<void>();
  const signals: AbortSignal[] = [];
  const assets = ModelAssetManager.forNullEngineTests(
    scene,
    async (url, signal) => {
      signals.push(signal);
      if (url.includes('van')) throw Error('404');
      await gate.promise;
      return read(url);
    },
    {},
  );
  t.mock.method(ModelAssetManager, 'forScene', () => assets);
  maps.loadMatchMap('urban');
  await delay(1);
  assert.equal(scene.getMeshByName('van_center_chassis')?.visibility, 1);
  assert.equal(scene.getMeshByName('barrier_c2_top')?.visibility, 1);
  assert.equal(signals.length, 4);
  maps.loadMatchMap('desert');
  assert.ok(signals.every((s) => s.aborted));
  gate.resolve();
  await delay(5);
  assert.equal(assets.cachedCount + assets.instanceCount, 0);
  assert.ok(!scene.meshes.some((m) => m.name.startsWith('model_')));
});
