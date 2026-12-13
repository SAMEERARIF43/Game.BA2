import test from 'node:test';
import assert from 'node:assert/strict';
import { NullEngine, Scene } from '@babylonjs/core';
import {
  buildOperatorRig,
  createOperatorPalette,
} from '../src/game/OperatorMeshBuilder.ts';
import {
  CHARACTER_IDS,
  CHARACTERS,
  WEAPONS,
} from '../src/game/types.ts';
import {
  resolveAtomicRespawnLoadout,
  type LoadoutSelectionState,
} from '../src/game/loadoutRules.ts';
import {
  getScopeZoomSteps,
  WEAPON_REGISTRY,
} from '../src/shared/loadoutRegistry.ts';

test('Procedural operator rigs build distinct class parts and dispose cleanly', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const palette = createOperatorPalette(scene, 'blue', 'graphics_lifecycle');

  try {
    const rigMarkers: Record<(typeof CHARACTER_IDS)[number], string[]> = {
      assault: ['op_shoulderArmor_', 'op_shoulderStrap_', 'op_scarf_'],
      vanguard: ['op_vPlate_', 'op_vVisorRail_', 'op_vCollar_'],
      breacher: ['op_breacherCollar_', 'op_visorGlint_', 'op_faceplateReinforcement_'],
      marksman: ['op_ghillieLayer_', 'op_opticGlint_', 'op_cowlMantle_'],
    };

    for (const characterId of CHARACTER_IDS) {
      const rig = buildOperatorRig(scene, {
        id: `graphics_${characterId}`,
        team: 'blue',
        palette,
        characterId,
        initialWeaponId: CHARACTERS[characterId].signatureGunId,
        buildAllWeapons: true,
        isPickableHitboxes: true,
        hitboxMetadata: { isBot: false, botId: `bot_${characterId}`, team: 'blue' },
      });

      const names = rig.root.getChildMeshes(false).map((mesh) => mesh.name);
      for (const marker of rigMarkers[characterId]) {
        assert.ok(
          names.some((name) => name.startsWith(marker)),
          `${characterId} rig must include ${marker}`
        );
      }

      assert.equal(rig.characterId, characterId);
      assert.equal(rig.root.isEnabled(), true);
      rig.root.dispose();
      rig.bodyMat.dispose();
      rig.headMat.dispose();
    }
  } finally {
    palette.dispose();
    scene.dispose();
    engine.dispose();
  }
});

test('Viewmodel scope steps and atomic respawn loadout resolve deterministically', () => {
  assert.deepEqual([...getScopeZoomSteps('sniper')], [4, 6, 8]);
  assert.deepEqual(WEAPON_REGISTRY.sniper.scopeZoomRatios, { 4: 0.25, 6: 0.165, 8: 0.125 });
  assert.equal(WEAPONS.ak47.adsFovRatio, 0.74);
  assert.equal(WEAPONS.sniper.adsFovRatio, 0.25);

  const loadout: LoadoutSelectionState = {
    equippedGunId: 'ak47',
    queuedGunId: 'sniper',
    activeSlot: 1,
  };
  const resolved = resolveAtomicRespawnLoadout('marksman', loadout);
  assert.equal(resolved.characterId, 'marksman');
  assert.equal(resolved.loadout.equippedGunId, 'sniper');
  assert.equal(resolved.loadout.queuedGunId, 'sniper');
  assert.equal(resolved.loadout.activeSlot, 1);

  const invalid = resolveAtomicRespawnLoadout('unknown' as never, loadout);
  assert.equal(invalid.characterId, 'assault');
});
