import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchManager } from '../src/match/MatchManager.ts';
import { GAME_MODE_IDS } from '../src/game/gameModeRules.ts';

test('solo lobby roster sizes and sides survive launch and defender round reset', () => {
  const match = new MatchManager();
  for (const mode of GAME_MODE_IDS) for (const localTeam of ['blue', 'red'] as const) {
    for (let botCount = 0; botCount <= 10; botCount++) {
      match.initMatch({ mapId: 'industrial', mode, botCount, localTeam, isCustomMatch: true, timeLimit: 60 });
      const participants = match.getSnapshot().participants;
      assert.equal(participants.length, botCount + 1, mode + ' bots ' + botCount);
      const player = participants.find(p => p.isPlayer)!;
      if (mode === 'ffa') {
        assert.equal(match.getSnapshot().killLimit, 20);
        continue;
      }
      assert.equal(player.team, localTeam);
      assert.equal(participants.filter(p => p.team === 'blue').length, botCount === 0 ? Number(localTeam === 'blue') : Math.ceil((botCount + 1) / 2));
      if (mode === 'bomb' && botCount > 0) {
        const carrier = match.getBombState()!.carrierId;
        assert.equal(participants.find(p => p.id === carrier)?.team, 'blue');
        match.setPhase('playing');
        match.update(61);
        match.update(4);
        assert.equal(match.getSnapshot().roundNumber, 2);
        assert.equal(match.getSnapshot().timeRemainingSec, 60);
        assert.equal(match.getBombState()?.carrierId, carrier);
      }
    }
  }
});

test('a Red player can interrupt, retry, defuse and win on the selected side', () => {
  const match = new MatchManager();
  match.initMatch({
    mapId: 'industrial', mode: 'bomb', localTeam: 'red', botCount: 1,
    killLimit: 1, bombSites: [{ id: 'A', x: 0, y: 0, z: 0, radius: 4.5 }],
  });
  match.setPhase('playing');
  const carrier = match.getBombState()!.carrierId!;
  const position = { x: 0, y: 0, z: 0, isAlive: true };
  const attacker = { ...position, id: carrier, team: 'blue' as const };
  const defender = { ...position, id: 'player', team: 'red' as const };
  for (let i = 0; i < 70; i++) match.updateBombInteraction(attacker, true, 0.05);
  assert.equal(match.getBombState()?.phase, 'planted');
  match.updateBombInteraction(defender, true, 1);
  match.updateBombInteraction(defender, false, 0.05);
  assert.equal(match.getBombState()?.actionProgress, 0);
  for (let i = 0; i < 89; i++) match.updateBombInteraction(defender, true, 0.05);
  assert.equal(match.getBombState()?.phase, 'planted');
  match.updateBombInteraction(defender, true, 0.05);
  assert.equal(match.getSnapshot().redScore, 1);
  assert.equal(match.getSnapshot().winner, 'red');
  assert.equal(match.getPhase(), 'ended');
});

test('solo friendly fire changes damage eligibility without awarding team kills', () => {
  const match = new MatchManager();
  for (const friendlyFire of [true, false]) {
    match.initMatch({ mapId: 'urban', mode: 'tdm', botCount: 4, localTeam: 'red', friendlyFire });
    match.setPhase('playing');
    const teammate = match.getRedBotParticipants()[0];
    assert.equal(match.isHostile('player', teammate.id, match.allowsFriendlyFire()), friendlyFire);
    if (friendlyFire) {
      match.recordKill('player', teammate.id, 'AK-47', false, 10);
      assert.equal(match.getSnapshot().redScore, 0);
      assert.equal(match.getSnapshot().participants.find(p => p.isPlayer)?.kills, 0);
      assert.equal(teammate.deaths, 1);
    }
  }
});

test('custom FFA respects its own target and ends exactly at that score', () => {
  const match = new MatchManager();
  match.initMatch({ mapId: 'forest', mode: 'ffa', botCount: 1, killLimit: 7 });
  match.setPhase('playing');
  for (let i = 0; i < 7; i++) {
    assert.equal(match.getPhase(), 'playing');
    match.setParticipantAlive('bot_ffa_1', true);
    match.recordKill('player', 'bot_ffa_1', 'AK-47', false, 10);
  }
  assert.equal(match.getPhase(), 'ended');
  assert.equal(match.getSnapshot().winnerParticipantId, 'player');
});
