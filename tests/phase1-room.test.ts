import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { MatchRoom, type CreateRoomOptions } from '../server/rooms/MatchRoom.ts';
import { PlayerSchema } from '../server/schema/MatchState.ts';
import { SERVER_MAP_LAYOUTS } from '../server/mapSpawns.ts';
import { getMapCollisionBoxes, PLAYABLE_MAP_IDS } from '../server/mapCollision.ts';

function setup(t: TestContext, options: CreateRoomOptions) {
  const room = new MatchRoom();
  room.onCreate({ botCount: 0, ...options });
  const sim = room as any;
  clearInterval(sim._simulationInterval);
  t.after(() => room.onDispose());
  room.state.phase = 'playing';
  const add = (id: string, team: 'blue' | 'red', x: number, z: number, isBot = false) => {
    const player = Object.assign(new PlayerSchema(), {
      id, name: id, team, isBot, isAlive: true, health: 100,
      x, y: 0, z, rotY: 0, pitch: 0, weaponId: 'sniper', kills: 0, deaths: 0,
    });
    room.state.players.set(id, player);
    return player;
  };
  return { sim, state: room.state, add };
}

test('friendly fire can inflict damage but cannot earn a TDM point or a kill', t => {
  const { sim, state, add } = setup(t, { mode: 'tdm', friendlyFire: true });
  const a = add('a', 'blue', 8, 0);
  const b = add('b', 'blue', 8, 15);
  sim.onMessageEvents.emit('player_fire', { sessionId: a.id }, {
    weaponId: 'sniper', targetId: b.id, endX: 8, endY: 1.25, endZ: 15,
  });
  assert.equal(b.isAlive, false);
  assert.equal(state.blueScore, 0);
  assert.equal(a.kills, 0);
});

test('uninterrupted site actions use the same clock for a human and a bot', t => {
  for (const mapId of PLAYABLE_MAP_IDS) {
    for (const plant of [true, false]) {
      for (const bot of [true, false]) {
        const { state, add, sim } = setup(t, { mode: 'bomb', mapId });
        const site = SERVER_MAP_LAYOUTS[mapId].bombSites[0];
        const p = add('agent0', plant ? 'blue' : 'red', site.x, site.z, bot);
        state.bombPhase = plant ? 'unplanted' : 'planted';
        state.bombX = site.x;
        state.bombZ = site.z;
        state.bombCarrierId = plant ? p.id : '';
        if (!bot) sim.onMessageEvents.emit('bomb_interact', { sessionId: p.id }, { holding: true });
        const initial = state.bombPhase;
        let ticks = 0;
        while (state.bombPhase === initial && ticks < 120) {
          sim.simulateTick(0.05);
          ticks++;
        }
        assert.equal(ticks, plant ? 70 : 90, mapId);
        assert.equal(state.bombPhase, plant ? 'planted' : 'round_end');
      }
    }
  }
});

test('the room accepts frame-quantized fire without allowing a sustained faster rate', t => {
  let now = 100_000;
  t.mock.method(Date, 'now', () => now);
  for (const weaponId of ['smg', 'ak47']) {
    const interval = weaponId === 'smg' ? 62.5 : 100;
    for (const fps of [30, 60, 75, 90, 120, 144, 165, 240]) {
      const { sim, add } = setup(t, { mode: 'tdm' });
      const player = add('gunner', 'blue', 0, 0);
      player.weaponId = weaponId;
      let shots = 0;
      sim.broadcast = (type: string) => { if (type === 'remote_fire') shots++; };
      const fire = () => sim.onMessageEvents.emit('player_fire', { sessionId: player.id }, { weaponId });
      const start = now;
      for (let i = 0; i <= 20; i++) {
        now = start + Math.round(Math.ceil(i * interval * fps / 1000) * 1000 / fps);
        fire();
      }
      assert.equal(shots, 21, weaponId + ' at ' + fps);
      fire();
      assert.equal(shots, 21);
      now += 3000;
      const burst = now;
      for (let i = 0; i <= 20; i++) {
        now = burst + Math.round(i * interval * 0.8);
        fire();
      }
      assert.ok(shots <= 38, 'tolerance must not accumulate on every shot');
    }
  }
});

test('releasing, moving off site, death and switching actors reset interaction progress', t => {
  const { sim, state, add } = setup(t, { mode: 'bomb', mapId: 'urban' });
  const { x, z } = SERVER_MAP_LAYOUTS.urban.bombSites[0];
  const a = add('a', 'red', x, z);
  const b = add('b', 'red', x, z);
  Object.assign(state, { bombPhase: 'planted', bombX: x, bombZ: z });
  const hold = (sessionId: string, holding: boolean) =>
    sim.onMessageEvents.emit('bomb_interact', { sessionId }, { holding });
  const step = () => sim.stepServerBombInteraction(0.05);
  hold(a.id, true);
  step();
  assert.ok(state.bombActionProgress > 0);
  hold(a.id, false);
  step();
  assert.equal(state.bombActionProgress, 0);
  hold(a.id, true);
  step();
  a.x += 10;
  step();
  assert.equal(state.bombActionProgress, 0);
  a.x = x;
  step();
  step();
  hold(b.id, true);
  step();
  assert.equal(state.bombActionPlayerId, a.id);
  a.isAlive = false;
  step();
  assert.equal(state.bombActionPlayerId, b.id);
  assert.ok(Math.abs(state.bombActionProgress - 1 / 90) < 1e-6);
  b.isAlive = false;
  step();
  assert.equal(state.bombActionProgress, 0);
});

test('every spawn-to-patrol route reaches its waypoint without entering cover', t => {
  for (const mapId of PLAYABLE_MAP_IDS) {
    const { sim, add } = setup(t, { mode: 'tdm', mapId });
    const bot = add('bot', 'red', 0, 0, true);
    const layout = SERVER_MAP_LAYOUTS[mapId];
    const boxes = getMapCollisionBoxes(mapId)!.filter(b => b.minY < 1.8 && b.maxY > 0.25);
    for (const origin of [...layout.blueSpawns, ...layout.redSpawns]) {
      for (const [waypointIndex, goal] of layout.waypoints.entries()) {
        Object.assign(bot, origin);
        sim.botBrains.set(bot.id, { waypointIndex, fireCooldownMs: 0, yaw: 0 });
        const distance = () => Math.hypot(bot.x - goal.x, bot.z - goal.z);
        for (let n = 0; n < 300 && distance() > 1.2; n++) {
          sim.simulateBot(bot, 0.05);
          const hit = boxes.find(b => bot.x > b.minX && bot.x < b.maxX && bot.z > b.minZ && bot.z < b.maxZ);
          assert.ok(!hit, mapId + ' entered ' + hit?.label);
        }
        assert.ok(distance() <= 1.2, mapId + ' stuck going to waypoint ' + waypointIndex);
      }
    }
  }
});

test('room spawns keep teams separated, including overflow and round resets', t => {
  for (const mapId of PLAYABLE_MAP_IDS) {
    const { sim, state, add } = setup(t, { mode: 'bomb', mapId, botCount: 10 });
    for (let i = 0; i < 12; i++) add('p' + i, i % 2 ? 'red' : 'blue', 0, 0);
    for (let i = 0; i < 5; i++) {
      if (i === 0) sim.startMatch();
      else sim.startNextServerBombRound(Date.now());
      const actors = Array.from(state.players.values());
      for (const a of actors) {
        for (const b of actors) if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 1, mapId);
        assert.ok(a.team === 'blue' ? a.z < 0 : a.z > 0);
      }
    }
  }
});
