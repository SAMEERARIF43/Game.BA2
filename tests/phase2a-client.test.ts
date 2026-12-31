import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from '@babylonjs/core';
import { WeaponSystem } from '../src/game/WeaponSystem.ts';
import { EngineManager } from '../src/game/EngineManager.ts';

test('a predicted online reload waits for the latest server reply and ignores stale shots', () => {
  let completed = 0;
  const requests: unknown[] = [];
  const slot = { ammoInMag: 4, reserveAmmo: 21 };
  const weapon = Object.assign(Object.create(WeaponSystem.prototype), {
    slots: { ak47: slot }, equippedGunId: 'ak47', activeId: 'ak47', ammoSequence: 4,
    multiplayerMode: true, viewModelVisible: true, reloadSpeedMultiplier: 1,
    player: { getIsFireHeld: () => false },
    audio: { playReloadStart() {}, playReloadMagIn() {}, playReloadComplete() { completed++; } },
    onReloadIntent: (data: unknown) => requests.push(data),
    hideKnifeTrail() {}, updateRangefinder() {}, updateTransients() {}, updateViewModelTransform() {},
  });
  weapon.startReload();
  assert.deepEqual(requests, [{ action: 'player_reload', weaponId: 'ak47', sequence: 5 }]);
  const reply = { weaponId: 'ak47', sequence: 5, ammoInMag: 25, reserveAmmo: 0, reloadRemainingMs: 0 };
  weapon.reconcileAmmo({ ...reply, sequence: 4 });
  for (let i = 0; i < 50; i++) weapon.update(0.05);
  assert.equal(slot.ammoInMag, 4);
  assert.equal(weapon.isReloading, true);
  weapon.reconcileAmmo(reply);
  assert.deepEqual(slot, { ammoInMag: 25, reserveAmmo: 0 });
  assert.equal(completed, 1);
  assert.equal(weapon.isReloading, false);
});

test('multiplayer throws send only a supported intent and cannot locally resolve a streak', () => {
  const intents: unknown[] = [];
  const engine = Object.assign(Object.create(EngineManager.prototype), {
    sessionMode: 'multiplayer', mpSnapshot: { phase: 'playing' }, tacticalCharges: 2,
    equippedTacticalId: 'flashbang', tacticalThrowCooldown: 0, playerIsAlive: true,
    tacticalFwdScratch: Vector3.Zero(), forwardAxis: Vector3.Forward(),
    player: { camera: { getDirectionToRef: (dir: Vector3, out: Vector3) => out.copyFrom(dir) } },
    callbacks: { onMultiplayerThrow: (intent: unknown) => intents.push(intent) },
    unlockedStreaks: { airstrike: true, overdrive: true, uav: true },
  });
  for (const slot of [4, 5, 6]) engine.activateKillstreak(slot);
  engine.useTacticalEquipment();
  assert.deepEqual(intents, [{ kind: 'smoke_grenade', dx: 0, dy: 0, dz: 1 }]);
  assert.equal(engine.tacticalCharges, 2);
});

test('a late smoke snapshot creates one visual, corrects its lifetime, then releases it', () => {
  const smokeEffects: { life: number }[] = [];
  const engine = Object.assign(Object.create(EngineManager.prototype), {
    tacticalPosScratch: Vector3.Zero(), smokeEffects, onlineSmoke: new Map(),
    tacticalEffects: { spawnSmokeCloud(_p: Vector3, _r: number, life: number) { smokeEffects.push({ life }); } },
    audio: { playSmokeDeploy() {} },
  });
  const cloud = { x: 0, y: 0.25, z: 8, id: 'a', remainingSec: 4, radius: 6.5 };
  engine.syncEquipment({ players: [], smokeClouds: [cloud] });
  engine.syncEquipment({ players: [], smokeClouds: [{ ...cloud, remainingSec: 3.5 }] });
  assert.equal(smokeEffects.length, 1);
  assert.equal(smokeEffects[0].life, 3.5);
  engine.syncEquipment({ players: [], smokeClouds: [] });
  assert.equal(smokeEffects[0].life, 0);
  assert.equal(engine.onlineSmoke.size, 0);
});
