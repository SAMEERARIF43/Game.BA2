import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CHARACTER_IDS,
  CHARACTER_REGISTRY,
  GUN_IDS,
  WEAPON_IDS,
  WEAPON_REGISTRY,
  getCharacterForWeaponId,
  getScopeZoomSteps,
  resolveWeaponId,
  type CharacterId,
  type WeaponId,
} from '../src/shared/loadoutRegistry.ts';
import { WEAPONS } from '../src/game/types.ts';
import { SERVER_WEAPONS } from '../server/mapSpawns.ts';
import { getInitialMagSize } from '../server/validation/ammoValidation.ts';

test('Loadout registry keeps client and server weapon authority in parity', () => {
  for (const weaponId of WEAPON_IDS) {
    const registry = WEAPON_REGISTRY[weaponId];
    const client = WEAPONS[weaponId];
    const server = SERVER_WEAPONS[weaponId];

    assert.equal(client.damage, registry.damage);
    assert.equal(server.damage, registry.damage);
    assert.equal(client.headshotMultiplier, registry.headshotMultiplier);
    assert.equal(server.headshotMultiplier, registry.headshotMultiplier);
    assert.equal(client.rpm, registry.rpm);
    assert.equal(server.rpm, registry.rpm);
    assert.equal(server.minFireIntervalMs, registry.minFireIntervalMs);
    assert.equal(client.magSize, registry.magSize);
    assert.equal(server.magSize, registry.magSize);
    assert.equal(getInitialMagSize(weaponId), registry.magSize);
    assert.equal(client.range, registry.range);
    assert.equal(server.range, registry.range);
  }

  assert.deepEqual(
    GUN_IDS.map((weaponId) => [weaponId, WEAPONS[weaponId].magSize]),
    [
      ['shotgun', 8],
      ['ak47', 30],
      ['smg', 36],
      ['sniper', 6],
      ['pistol', 12],
    ]
  );
});

test('Loadout registry resolves classes, names, aliases, and scope steps deterministically', () => {
  assert.deepEqual([...CHARACTER_IDS], ['assault', 'vanguard', 'breacher', 'marksman']);
  assert.equal(CHARACTER_REGISTRY.assault.classLabel, 'Brick');
  assert.equal(CHARACTER_REGISTRY.vanguard.classLabel, 'Specter');
  assert.equal(CHARACTER_REGISTRY.breacher.classLabel, 'Razor');
  assert.equal(CHARACTER_REGISTRY.marksman.classLabel, 'Viper');

  const expected: Record<WeaponId, CharacterId> = {
    ak47: 'assault',
    pistol: 'assault',
    knife: 'assault',
    smg: 'vanguard',
    shotgun: 'breacher',
    sniper: 'marksman',
  };
  for (const weaponId of WEAPON_IDS) {
    assert.equal(getCharacterForWeaponId(weaponId), expected[weaponId]);
  }

  assert.equal(resolveWeaponId('M870 Combat Shotgun'), 'shotgun');
  assert.equal(resolveWeaponId('Vector-9 SMG'), 'smg');
  assert.equal(resolveWeaponId('AWP-50 Sniper'), 'sniper');
  assert.equal(resolveWeaponId('USP-45 Tactical'), 'pistol');
  assert.equal(resolveWeaponId('unknown-name'), null);
  assert.deepEqual([...getScopeZoomSteps('sniper')], [4, 6, 8]);
  assert.deepEqual([...getScopeZoomSteps('ak47')], []);
});
