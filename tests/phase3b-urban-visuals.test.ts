import test from 'node:test';
import assert from 'node:assert/strict';
import { Color3, DirectionalLight, FreeCamera, HemisphericLight, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { MapManager } from '../src/maps/MapManager.ts';
import { TacticalEffectsManager, type SmokeCloudEffect } from '../src/game/tacticalEffects.ts';
import { MAX_VISIBLE_CLOUDS, PUFFS_PER_CLOUD } from '../src/game/SmokeCloudRenderer.ts';
import { TACTICAL_EQUIPMENT } from '../src/game/types.ts';

function fixture(t: test.TestContext) {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('eye', new Vector3(0, 1.7, 0), scene);
  camera.minZ = 0.05;
  camera.getViewMatrix(true);
  const sun = new DirectionalLight('key', Vector3.Down(), scene);
  const hemi = new HemisphericLight('fill', Vector3.Up(), scene);
  const rim = new DirectionalLight('rim', Vector3.Down(), scene);
  const maps = new MapManager(scene, sun, hemi, rim, null);
  let clouds: SmokeCloudEffect[] = [];
  const effects = new TacticalEffectsManager(scene, {
    onBarrageImpact() {}, onTacticalDetonate() {},
    onSmokeCloudsChanged: next => { clouds = next; },
  });
  const counts = () => [scene.meshes.length, scene.materials.length, scene.textures.length, scene.lights.length];
  const puffs = () => scene.meshes.filter(m => m.name === 'smokePuff');
  const smoke = TACTICAL_EQUIPMENT.smoke_grenade;
  const deploy = (remaining = smoke.durationSec) =>
    effects.spawnSmokeCloud(Vector3.Zero(), smoke.radiusMeters, remaining);
  t.after(() => {
    effects.dispose();
    maps.dispose();
    scene.dispose();
    engine.dispose();
  });
  return { scene, sun, hemi, maps, effects, counts, puffs, deploy, smoke, clouds: () => clouds };
}

test('Urban dusk, noninteractive site dressing and the original colliders survive a Desert round trip', t => {
  const { scene, sun, hemi, maps, effects, counts, deploy, puffs } = fixture(t);
  const urban = maps.loadMap('urban');
  const baseline = counts();
  const collision = () => scene.meshes.filter(m => m.checkCollisions).map(m =>
    [m.name, ...m.computeWorldMatrix(true).asArray()]).sort();
  const original = collision();
  // Vehicle cabins are children of the three tracked chassis.
  assert.equal(scene.meshes.filter(m => m.checkCollisions && !m.parent).length, 61);
  assert.equal(original.length, 64);
  assert.equal(scene.meshes.filter(m => m.isPickable && !m.parent).length, 125);
  assert.equal(scene.meshes.filter(m => m.isPickable).length, 128);
  assert.equal(scene.fogMode, Scene.FOGMODE_EXP2);
  assert.equal(scene.fogDensity, 0.009);
  assert.ok(sun.diffuse.r > sun.diffuse.b && hemi.diffuse.b > hemi.diffuse.r);
  const accents = scene.lights.filter(l => l.name.startsWith('urbanSite'));
  assert.equal(accents.length, 2);
  for (const light of accents) {
    assert.equal(light.shadowEnabled, false);
    assert.equal(light.includedOnlyMeshes.length, 1);
  }
  for (const site of urban.bombSites) {
    const prefix = 'urbanSite' + site.id;
    const paint = scene.getMeshByName(prefix + 'Paint')!;
    assert.equal(paint.position.x, site.position.x);
    assert.equal(paint.position.z, site.position.z);
    assert.ok(scene.meshes.some(m => m.material?.name === prefix + 'Sign'));
  }
  const dressing = scene.meshes.filter(m => m.material?.name.startsWith('urbanSite') ||
    m.material?.name === 'urbanGantrySteel');
  assert.ok(dressing.length >= 7);
  for (const m of dressing) {
    assert.equal(m.checkCollisions, false);
    assert.equal(m.isPickable, false);
  }
  deploy();
  effects.clearSmoke();
  assert.deepEqual(counts(), baseline);
  deploy();
  effects.clear();
  assert.deepEqual(counts(), baseline);
  deploy();
  effects.clear();
  const desert = maps.loadMap('desert');
  assert.equal(puffs().length, 0);
  assert.ok(dressing.every(m => m.isDisposed()));
  assert.ok(accents.every(l => l.isDisposed()));
  assert.ok(!scene.materials.some(m => m.name.startsWith('urbanSite')));
  assert.equal(scene.fogDensity, desert.fogDensity);
  assert.notEqual(scene.fogDensity, urban.fogDensity);
  assert.ok(hemi.diffuse.equals(Color3.FromHexString(desert.skyHorizonHex)));
  maps.loadMap('urban');
  assert.deepEqual(counts(), baseline);
  assert.deepEqual(collision(), original);
});

test('Smoke expands to the authoritative radius, obscures the camera and fades on the gameplay clock', t => {
  const { effects, counts, puffs, deploy, clouds, smoke } = fixture(t);
  const baseline = counts();
  deploy();
  const [core, ...layers] = puffs();
  assert.equal(layers.length + 1, PUFFS_PER_CLOUD);
  const first = [core.visibility, core.scaling.x];
  const cloud = clouds()[0];
  assert.equal(cloud.radius, smoke.radiusMeters);
  assert.equal(cloud.life, smoke.durationSec);
  assert.equal(cloud.y, 1.2);
  effects.update(1);
  assert.ok(core.visibility > first[0] && core.scaling.x > first[1]);
  assert.equal(core.scaling.x, 2 * smoke.radiusMeters);
  assert.ok(layers.at(-1)!.isVisible);
  for (const puff of puffs()) {
    assert.equal(puff.checkCollisions, false);
    assert.equal(puff.isPickable, false);
    assert.equal(puff.renderingGroupId, 0);
    assert.equal(puff.material?.disableDepthWrite, true);
    assert.equal(puff.material, core.material);
  }
  for (const puff of layers.slice(0, -1)) {
    assert.ok(Vector3.Distance(core.position, puff.position) + puff.scaling.x / 2 <= cloud.radius + 1e-6);
  }
  const sustained = core.visibility;
  const position = layers[0].position.clone();
  effects.update(smoke.durationSec - 1.5);
  assert.ok(core.visibility > 0 && core.visibility < sustained);
  assert.ok(!position.equals(layers[0].position));
  effects.update(0.5);
  assert.equal(clouds().length, 0);
  assert.deepEqual(counts(), baseline);
});

test('Late snapshot uses remaining time, overlapping clouds share one texture and stay bounded', t => {
  const { effects, counts, puffs, deploy, clouds, smoke } = fixture(t);
  const baseline = counts();
  deploy(4);
  clouds()[0].maxLife = smoke.durationSec;
  effects.update(0.01);
  assert.equal(puffs()[0].scaling.x, 2 * smoke.radiusMeters);
  const texture = puffs()[0].material!.getActiveTextures()[0];
  assert.ok(texture.hasAlpha);
  for (let i = 0; i < MAX_VISIBLE_CLOUDS + 2; i++) deploy();
  assert.equal(clouds().length, MAX_VISIBLE_CLOUDS + 3);
  assert.equal(puffs().length, MAX_VISIBLE_CLOUDS * PUFFS_PER_CLOUD);
  assert.equal(counts()[2], baseline[2] + 1);
  effects.update(4);
  assert.equal(puffs()[0].material!.getActiveTextures()[0], texture);
  effects.clear();
  assert.deepEqual(counts(), baseline);
});
