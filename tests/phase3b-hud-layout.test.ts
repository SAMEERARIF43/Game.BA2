import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { INITIAL_HUD } from '../src/match/matchMachine.ts';
import { WEAPONS } from '../src/game/types.ts';
import { GameHUD } from '../src/ui/GameHUD.tsx';

for (const mode of ['tdm', 'ffa', 'bomb'] as const) {
  for (const isMultiplayer of [false, true]) {
    test(`${mode} ${isMultiplayer ? 'online' : 'solo'} keeps compact slots, mode objectives and streak gating`, () => {
      const name = 'W'.repeat(20);
      const hud = {
        ...INITIAL_HUD, gameMode: mode, isMultiplayer, isPointerLocked: true, isAlive: true,
        showOnboarding: true, activeWeapon: WEAPONS.ak47, tacticalEquipmentId: 'stun_grenade' as const,
        ffaLeaderName: name, ffaLeaderKills: 999,
        killstreaks: [{ id: 'airstrike' as const, key: 'F2', name: 'Barrage', requiredKills: 5,
          unlocked: true, active: false, remainingSec: 0 }],
        match: { ...INITIAL_HUD.match, mode, phase: 'playing' as const, redScore: 999,
          bombState: mode === 'bomb' ? { phase: 'planted' as const, siteId: 'A' as const,
            detonateRemainingSec: 18.5, carrierId: null, carrierName: null, plantedBy: 'blue',
            plantX: -8, plantY: 0, plantZ: 8, actionPlayerId: 'red', actionType: 'defuse' as const,
            actionProgress: 0.4, roundWinner: null, roundEndReason: null, roundTransitionTimerSec: 0 } : null,
        },
        bombSites: (['A', 'B'] as const).map(id => ({ id, label: 'SITE ' + id, x: 0, y: 0, z: 0,
          distanceMeters: 12, screenXPct: 95, screenYPct: 45, onScreen: id === 'A', isPlantedHere: id === 'A' })),
        bombInteractPrompt: mode === 'bomb' ? { action: 'defuse' as const, siteId: 'A' as const,
          progress: 0.4, remainingSec: 2.5 } : null,
      };
      const html = renderToStaticMarkup(React.createElement(GameHUD, { hud }));
      assert.doesNotMatch(html, /First-spawn control hints|FIELD CONTROLS|Dismiss control hints/);
      for (const id of ['radar', 'score', 'loadout', 'vitals']) {
        assert.equal(html.split('data-hud-panel="' + id + '"').length, 2);
      }
      assert.equal(html.includes('Barrage'), !isMultiplayer);
      assert.equal(html.includes('>Streaks<'), !isMultiplayer);
      assert.ok(html.includes('data-tactical-slot-hud="' + (isMultiplayer ? 'smoke_grenade' : 'stun_grenade') + '"'));
      assert.equal(html.includes(name), mode === 'ffa');
      assert.equal(html.includes('data-bomb-marker="A"'), mode === 'bomb');
      if (mode === 'bomb') {
        assert.match(html, /data-bomb-marker="B"/);
        assert.match(html, /rotate\(.+rad\)/);
        assert.match(html, /BOMB PLANTED AT SITE A · 18.5s/);
        assert.match(html, /HOLD \[E\] TO DEFUSE BOMB/);
        assert.match(html, /width:40%/);
      }
    });
  }
}
