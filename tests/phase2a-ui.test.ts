import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { INITIAL_HUD } from '../src/match/matchMachine.ts';
import { DEFAULT_SETTINGS } from '../src/settings/settingsStorage.ts';
import { DEFAULT_KEYBINDINGS } from '../src/settings/keybindings.ts';
import { TACTICAL_EQUIPMENT, WEAPONS } from '../src/game/types.ts';
import { ONLINE_COMBAT, onlineEquipment } from '../src/multiplayer/types.ts';
import { MainMenu } from '../src/ui/MainMenu.tsx';
import { GameHUD } from '../src/ui/GameHUD.tsx';
import { PauseMenu } from '../src/ui/PauseMenu.tsx';
import { DeathScreen } from '../src/ui/DeathScreen.tsx';

const noop = () => {};
const actions = {
  onSelectGun: noop, onSelectKnifeCharm: noop, onSelectTacticalEquipment: noop,
  onUpdateSettings: noop, onSelectCharacter: noop,
};
const saved = { ...DEFAULT_SETTINGS, tacticalEquipmentId: 'flashbang' as const };

test('main menu retains solo equipment and describes the online fallback and streak restriction', () => {
  const html = renderToStaticMarkup(React.createElement(MainMenu, {
    ...actions, selectedMapId: 'urban', selectedCharacterId: 'assault', selectedGunId: 'ak47',
    knifeCharmId: 'tactical_tag', settings: saved, xp: 0,
    onPlayOfflineTdm: noop, onOpenCustomMatch: noop, onOpenMapSelect: noop,
  }));
  assert.match(html, /Online gear · Smoke and Frag · No killstreaks/);
  assert.match(html, /Online loadout · Smoke/);
  assert.match(html, /data-tactical-preview="flashbang"/);
  for (const bad of [null, undefined, 'flashbang', 'stun_grenade', 'bogus']) {
    assert.equal(onlineEquipment(bad), 'smoke_grenade');
  }
  assert.equal(onlineEquipment('frag_grenade'), 'frag_grenade');
  assert.deepEqual(ONLINE_COMBAT.equipment, ['smoke_grenade', 'frag_grenade']);
});

for (const isMultiplayer of [true, false]) {
  test((isMultiplayer ? 'online' : 'solo') + ' HUD, pause and death pickers honor mode restrictions', () => {
    const hud = {
      ...INITIAL_HUD, isMultiplayer, isPointerLocked: true, isAlive: true, activeWeapon: WEAPONS.ak47,
      showOnboarding: true, overdriveActive: true, uavActive: true, tacticalEquipmentId: 'flashbang' as const,
      queuedTacticalEquipmentId: 'stun_grenade' as const, isGunSwitchLocked: true,
      killstreaks: [{ id: 'airstrike' as const, key: 'F2', name: 'Barrage', requiredKills: 5,
        unlocked: true, active: false, remainingSec: 0 }],
      match: { ...INITIAL_HUD.match, phase: 'playing' as const },
    };
    const game = renderToStaticMarkup(React.createElement(GameHUD, { hud, keybindings: DEFAULT_KEYBINDINGS }));
    assert.equal(game.includes('Barrage'), !isMultiplayer);
    assert.equal(game.includes('OVERDRIVE'), !isMultiplayer);
    assert.equal(game.includes('UAV SWEEP'), !isMultiplayer);
    assert.equal(game.includes('>Streaks<'), !isMultiplayer);
    assert.equal(game.includes('data-tactical-slot-hud="smoke_grenade"'), isMultiplayer);
    const pause = renderToStaticMarkup(React.createElement(PauseMenu, {
      ...actions, hud: { ...hud, pointerLockFailed: true }, settings: saved, isMultiplayer,
      onResume: noop, onLeaveToMenu: noop, onRestartMatch: noop,
    }));
    assert.match(pause, /Mouse capture was blocked/);
    assert.match(pause, /Resume/);
    const death = renderToStaticMarkup(React.createElement(DeathScreen, {
      ...actions, hud: { ...hud, isAlive: false, respawnTimer: 0 }, onRespawn: noop,
    }));
    for (const html of [pause, death]) {
      for (const cfg of Object.values(TACTICAL_EQUIPMENT)) {
        assert.equal(html.includes(cfg.name), !isMultiplayer || cfg.id === 'smoke_grenade' ||
          cfg.id === 'frag_grenade', cfg.id);
      }
      assert.equal(html.includes('data-tactical-tooltip="smoke_grenade"'), isMultiplayer);
    }
    assert.equal(saved.tacticalEquipmentId, 'flashbang');
  });
}
