import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { MeshBuilder, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { TacticalPlanner, smokeBetween, smokeSafe, walkClear } from '../src/bots/tacticalPlanner.ts';
import { BotManager } from '../src/bots/BotManager.ts';
import { MatchManager } from '../src/match/MatchManager.ts';
import { URBAN_MAP_DEF, buildUrbanMap } from '../src/maps/urbanMap.ts';
import { MapBuildContext } from '../src/maps/mapHelpers.ts';
import { MatchRoom } from '../server/rooms/MatchRoom.ts';
import { PlayerSchema, SmokeSchema } from '../server/schema/MatchState.ts';
import { SERVER_MAP_LAYOUTS } from '../server/mapSpawns.ts';
import { getMapCollisionBoxes, hasLineOfSight, PLAYABLE_MAP_IDS, type PlayableMapId } from '../server/mapCollision.ts';

const step = 0.05;
const walls = getMapCollisionBoxes('urban')!;
const origin = { x: -22, y: 0, z: -15 };
const enemy = { x: -22, y: 1.25, z: 8 };
const cloud = { x: -22, y: 0, z: -3.5, radius: 6.5, remainingSec: 10 };

function server(t: TestContext, mapId: PlayableMapId = 'urban', mode: 'tdm' | 'bomb' | 'ffa' = 'tdm') {
  const room = new MatchRoom();
  room.onCreate({ botCount: 0, mapId, mode });
  const sim = room as any;
  clearInterval(sim._simulationInterval);
  t.after(() => room.onDispose());
  const state = room.state;
  state.phase = 'playing';
  const add = (id: string, team: string, x: number, z: number, isBot = true) => {
    const p = Object.assign(new PlayerSchema(), {
      id, name: id, team, isBot, isAlive: true, health: 100, x, y: 0, z, rotY: 0,
      weaponId: 'ak47', kills: 0, deaths: 0, pitch: 0,
    });
    state.players.set(id, p);
    return p;
  };
  const smoke = (x: number, z: number) => {
    state.smokeClouds.set(String(state.smokeClouds.size), Object.assign(new SmokeSchema(), { ...cloud, x, z }));
  };
  let shots = 0;
  sim.broadcast = (type: string, event: any) => {
    if (type !== 'remote_fire') return;
    assert.ok(!smokeBetween(state.smokeClouds, 2.3, event.muzzleX, event.muzzleY, event.muzzleZ,
      event.endX, event.endY, event.endZ), 'shot passed through smoke');
    shots++;
  };
  return { sim, state, add, smoke, shots: () => shots };
}

function solo(t: TestContext, mode: 'tdm' | 'bomb' | 'ffa' = 'tdm') {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const ctx = new MapBuildContext(scene, null);
  buildUrbanMap(ctx);
  ctx.finalizeStaticGeometry();
  const match = new MatchManager();
  match.configureMatch('urban', 'Urban Strike', 30, 1, { mode, localTeam: 'blue', botCount: 1, roundsToWin: 13 });
  match.setPhase('playing');
  const collider = MeshBuilder.CreateBox('player', { size: 0.5 }, scene);
  collider.checkCollisions = true;
  const player = { id: 'player', isAlive: true, position: new Vector3(enemy.x, 0, enemy.z),
    eyePosition: new Vector3(enemy.x, 1.6, enemy.z), collider };
  collider.position.copyFrom(player.eyePosition);
  const manager = new BotManager(scene, match, { getPlayerTarget: () => player, onPlayerDamaged() {} });
  manager.setGameMode(mode);
  manager.spawnBotsForMatch(URBAN_MAP_DEF, [], match.getRedBotParticipants());
  const ai = manager as any;
  const bot = ai.bots[0];
  bot.root.position.copyFromFloats(origin.x, 0.2, origin.z);
  bot.spawnProtection = bot.losScanTimer = 0;
  t.after(() => { manager.dispose(); scene.dispose(); engine.dispose(); });
  return { manager, bot, player, ai, match };
}

test('planner uses a clear lateral path, rejects invalid inputs, remembers observations for only four seconds', () => {
  const planner = new TacticalPlanner(0, false, 27.2, 2.3);
  const seen = { ...enemy };
  planner.remember(seen);
  seen.x = 23;
  const p = planner.update(step, origin, enemy, walls, [cloud], 100, 0, false)!;
  assert.equal(p.kind, 'flank');
  assert.equal(planner.lastThreatPos?.x, enemy.x);
  assert.ok(walkClear(origin, p, walls, 27.2) && smokeSafe(origin, p, [cloud]));
  assert.ok(!smokeBetween([cloud], 2.3, p.x, 1.35, p.z, enemy.x, enemy.y, enemy.z));
  for (let i = 0; i < 81; i++) planner.update(step, origin, enemy, walls, [], 100, 0, false);
  assert.equal(planner.lastThreatPos, null);
  planner.remember({ ...enemy, z: NaN });
  assert.equal(planner.lastThreatPos, null);
  assert.equal(planner.update(step, origin, { x: Infinity, z: 0 }, walls, [], 100, 0, false), null);
  assert.ok(!walkClear(origin, { x: -29, z: -10 }, walls, 27.2));
});

for (const mode of ['tdm', 'ffa'] as const) {
  test('server ' + mode + ' stops fire, moves around smoke and re-engages on clear LOS', t => {
    const { sim, add, smoke, shots } = server(t, 'urban', mode);
    const bot = add('bot', 'red', origin.x, origin.z);
    const foe = add('foe', mode === 'ffa' ? 'red' : 'blue', enemy.x, enemy.z, false);
    const brain = sim.brainFor(bot);
    brain.fireCooldownMs = 0;
    sim.simulateBot(bot, step);
    assert.equal(shots(), 1);
    smoke(cloud.x, cloud.z);
    brain.fireCooldownMs = 0;
    sim.simulateBot(bot, step);
    const p = brain.tactics.target;
    assert.equal(p.kind, 'flank');
    assert.equal(brain.tactics.role, mode === 'ffa' ? 'independent' : 'pusher');
    assert.ok(walkClear(bot, p, walls, 28.5) && smokeSafe(bot, p, [cloud]));
    for (let i = 0; i < 18; i++) sim.simulateBot(bot, step);
    assert.ok(sim.smokeBlocks(bot, foe));
    assert.equal(shots(), 1);
    assert.ok(Math.hypot(bot.x - origin.x, bot.z - origin.z) > 3);
    for (let i = 0; i < 100 && shots() === 1; i++) sim.simulateBot(bot, step);
    assert.ok(shots() > 1);
    assert.ok(!sim.smokeBlocks(bot, foe));
  });
}

test('solo Urban Strike interrupts a ready burst between scans and steers clear of real Babylon obstacles', t => {
  const { manager, bot, ai } = solo(t);
  ai.scanForEnemy(bot);
  assert.equal(bot.targetEnemyId, 'player');
  bot.losScanTimer = 0.19;
  bot.reactionTimer = bot.fireCooldown = 0;
  const before = bot.root.position.clone();
  const rounds = bot.rounds;
  manager.setSmokeClouds([{ ...cloud, y: 1.2 }]);
  manager.update(step);
  const move = bot.tactics.target;
  assert.equal(move.kind, 'flank');
  assert.ok(walkClear(before, move, ai.walls, 27.2) && smokeSafe(before, move, [cloud]));
  for (let i = 0; i < 15; i++) manager.update(step);
  assert.equal(bot.rounds, rounds);
  assert.equal(bot.muzzleFlashTimer, 0);
  assert.ok(Vector3.Distance(before, bot.root.position) > 3);
  for (let i = 0; i < 104 && bot.rounds === rounds; i++) {
    bot.muzzlePoint.computeWorldMatrix(true);
    manager.update(step);
    assert.ok(walkClear(bot.root.position, bot.root.position, ai.walls, 27.2));
  }
  assert.ok(bot.rounds < rounds);
  const eye = bot.root.position.add(new Vector3(0, 1.48, 0));
  const chest = ai.callbacks.getPlayerTarget().eyePosition.subtract(new Vector3(0, 0.25, 0));
  assert.ok(ai.hasLineOfSight(bot, eye, chest, Vector3.Distance(eye, chest)));
  manager.setSmokeClouds([]);
  manager.resetBotsForNewRound();
  assert.equal(bot.tactics.lastThreatPos, null);
  assert.equal(bot.tactics.target, null);
  assert.equal(bot.reload, 0);
});

test('overlapping smoke escape stays traversable and exits both cores', t => {
  const { add, sim, smoke } = server(t);
  const bot = add('bot', 'blue', -21, -6);
  smoke(-21, -6);
  smoke(-21, -4);
  sim.simulateBot(bot, step);
  assert.equal(sim.botBrains.get('bot').tactics.target.kind, 'escape');
  for (let i = 0; i < 50; i++) {
    sim.simulateBot(bot, step);
    assert.ok(walkClear(bot, bot, walls, 28.5));
  }
  for (const z of [-6, -4]) assert.ok(Math.hypot(bot.x + 21, bot.z - z) > 6.5);
});

test('a stationary tactical order times out and releases the corner for a lateral recovery', () => {
  const planner = new TacticalPlanner(0, false, 27.2, 2.3);
  planner.remember(enemy);
  const first = planner.update(step, origin, enemy, walls, [cloud], 100, 0, false);
  for (let i = 0; i < 15; i++) planner.update(step, origin, enemy, walls, [cloud], 100, 0, false);
  assert.notEqual(planner.target, first);
  assert.equal(planner.target?.kind, 'recover');
  assert.ok(walkClear(origin, planner.target!, walls, 27.2));
});

test('low HP, damage out of sight and reload select occluded cover, then release it to peek', t => {
  let checks = 0;
  for (const condition of ['health', 'reload', 'ambush']) {
    const { sim, add, shots } = server(t);
    const bot = add('bot', 'red', -17, 9);
    const foe = add('foe', 'blue', -19.6, 21, false);
    const brain = sim.brainFor(bot);
    assert.ok(hasLineOfSight(bot.x, 1.35, bot.z, foe.x, 1.25, foe.z, 'urban'));
    if (condition === 'reload') {
      const mag = sim.magazine(bot);
      mag.ammoInMag = 0;
      mag.reloadRemainingMs = 1850;
    } else {
      sim.applyDamage(foe, bot, condition === 'health' ? 65 : 12, 'AK-47', 'body', false);
      if (condition === 'ambush') foe.x = -26;
    }
    sim.simulateTick(step);
    const p = brain.tactics.target;
    assert.equal(p?.kind, 'cover', condition);
    assert.ok(walkClear(bot, p, walls, 28.5));
    const threat = brain.tactics.lastThreatPos;
    assert.equal(threat.x, -19.6);
    assert.equal(hasLineOfSight(p.x, 1.25, p.z, threat.x, threat.y, threat.z, 'urban'), false);
    checks++;
    let held = false, peeked = false;
    for (let i = 0; i < 95; i++) {
      sim.simulateTick(step);
      if (Math.hypot(bot.x - p.x, bot.z - p.z) < 0.25) held = true;
      if (brain.tactics.target?.kind === 'peek') peeked = true;
    }
    assert.ok(held && peeked, condition);
    if (condition !== 'ambush') assert.ok(shots() > 0);
  }
  console.log('Server cover occlusion', checks, '/ 3');
});

test('solo reload picks shielded cover and replenishes its magazine without firing during reload', t => {
  const { manager, bot, player, ai } = solo(t);
  bot.root.position.set(-17.25, 0.2, 9);
  player.eyePosition.set(-19.6, 1.6, 21);
  bot.reload = 1.85;
  bot.rounds = 0;
  manager.update(step);
  const move = bot.tactics.target;
  assert.equal(move?.kind, 'cover');
  assert.ok(walkClear(bot.root.position, move, ai.walls, 27.2));
  const eye = new Vector3(move.x, 1.55, move.z);
  assert.equal(ai.hasLineOfSight(bot, eye, player.eyePosition, Vector3.Distance(eye, player.eyePosition)), false);
  for (let i = 0; i < 28; i++) manager.update(step);
  assert.equal(bot.rounds, 0);
  for (let i = 0; i < 75; i++) manager.update(step);
  assert.equal(bot.reload, 0);
  assert.ok(bot.rounds > 0 && bot.rounds < bot.weapon.magSize);
});

test('team order splits four bots between the center, outer lane and support positions', t => {
  const { add, sim } = server(t);
  const agents = SERVER_MAP_LAYOUTS.urban.blueSpawns.slice(0, 4).map((start, i) =>
    add('ally' + i, 'blue', start.x, start.z));
  const brains = agents.map(a => sim.brainFor(a));
  const roles = brains.map(b => b.tactics.role);
  assert.deepEqual(roles, ['pusher', 'flanker', 'anchor', 'pusher']);
  const lanes = brains.map(b => SERVER_MAP_LAYOUTS.urban.waypoints[b.waypointIndex].x);
  assert.equal(new Set(lanes).size, 4);
  assert.ok(Math.abs(lanes[1]) > Math.abs(lanes[0]));
  console.log('Urban opening lanes', lanes.join(', '));
  for (let i = 0; i < 50; i++) for (const a of agents) sim.simulateBot(a, step);
  assert.ok(new Set(agents.map(a => Math.round(a.x / 4))).size >= 3);
});

test('urgent Bomb actors ignore smoke diversions for 70/90 ticks and forget the previous round', t => {
  for (const id of PLAYABLE_MAP_IDS) for (const planting of [true, false]) {
    const { add, state, sim, smoke } = server(t, id, 'bomb');
    const site = SERVER_MAP_LAYOUTS[id].bombSites[0];
    const bot = add('agent0', planting ? 'blue' : 'red', site.x, site.z);
    state.bombPhase = planting ? 'unplanted' : 'planted';
    state.bombCarrierId = planting ? bot.id : '';
    state.bombX = site.x;
    state.bombZ = site.z;
    bot.health = 12;
    smoke(site.x, site.z);
    sim.brainFor(bot).tactics.remember(enemy, true);
    const phase = state.bombPhase;
    let n = 0;
    while (phase === state.bombPhase && n < 100) { sim.simulateTick(step); n++; }
    assert.equal(n, planting ? 70 : 90);
    assert.equal(state.bombPhase, planting ? 'planted' : 'round_end');
    sim.startNextServerBombRound(Date.now());
    assert.equal(sim.brainFor(bot).tactics.lastThreatPos, null);
    assert.equal(sim.brainFor(bot).tactics.target, null);
  }
});

test('4v4 stress with two clouds on all maps stays finite, in bounds and clear of cover', t => {
  let samples = 0;
  for (const mapId of PLAYABLE_MAP_IDS) {
    const { sim, add, smoke } = server(t, mapId);
    const boxes = getMapCollisionBoxes(mapId)!;
    const layout = SERVER_MAP_LAYOUTS[mapId];
    const bots = [...layout.blueSpawns.slice(0, 4), ...layout.redSpawns.slice(0, 4)]
      .map((p, i) => add('bot' + i, i < 4 ? 'blue' : 'red', p.x, p.z));
    smoke(-7, -5);
    smoke(7, 4);
    let elapsed = 0;
    const active = new Set<string>();
    for (let frame = 0; frame < 400; frame++) {
      // Sustain combat pressure without measuring respawn or map graph warm-up.
      for (const bot of bots) {
        bot.health = frame % 100 < 50 ? 100 : 39;
        sim.spawnProtectionUntil.set(bot.id, Date.now() + 2000);
      }
      const start = performance.now();
      for (const bot of bots) sim.simulateBot(bot, step);
      if (frame >= 20) elapsed += performance.now() - start;
      for (const bot of bots) {
        assert.ok(Number.isFinite(bot.x + bot.y + bot.z + bot.rotY));
        assert.ok(Math.abs(bot.x) < 29 && Math.abs(bot.z) < 29);
        assert.ok(walkClear(bot, bot, boxes, 28.6), mapId + ' ' + bot.id);
        const plan = sim.botBrains.get(bot.id).tactics;
        if (plan.target) active.add(plan.target.kind);
        samples++;
      }
    }
    assert.ok(active.size > 0, mapId);
    const avgMs = elapsed / 380;
    console.log(mapId, '4v4 bot tick ms', avgMs.toFixed(4), 'actions', [...active].join(', '));
    assert.ok(avgMs < 5, 'average AI time exceeds 10% of the 20 Hz tick');
  }
  console.log('Validated bot positions', samples);
});

test('lane smoke diverts an unaware patrol and a blocked alley produces a safe edge hold', () => {
  const bot = new TacticalPlanner(2, false, 27.2, 2.3);
  const move = bot.update(step, origin, enemy, walls, [cloud], 100, 0, false)!;
  assert.equal(move.kind, 'flank');
  assert.equal(bot.lastThreatPos, null);
  assert.ok(walkClear(origin, move, walls, 27.2) && smokeSafe(origin, move, [cloud]));
  const corridor = [
    { minX: -4, maxX: -1, minY: 0, maxY: 3, minZ: -20, maxZ: 20 },
    { minX: 1, maxX: 4, minY: 0, maxY: 3, minZ: -20, maxZ: 20 },
  ];
  const pos = { x: 0, y: 0, z: -11 };
  const goal = { x: 0, z: 8 };
  const smoke = [{ ...cloud, x: 0, z: 0 }, { ...cloud, x: 0, z: 1 }];
  const anchor = new TacticalPlanner(2, false, 27.2, 2.3);
  const hold = anchor.update(step, pos, goal, corridor, smoke, 100, 0, false)!;
  assert.equal(hold.kind, 'hold');
  assert.ok(walkClear(pos, hold, corridor, 27.2) && smokeSafe(pos, hold, smoke));
  assert.equal(anchor.update(step, pos, goal, corridor, [], 100, 0, false), null);
});

test('FFA cover uses hostile damage from any team, resets on death and falls back without walls', t => {
  const { sim, add } = server(t, 'urban', 'ffa');
  const bot = add('bot', 'red', -17, 9);
  const foe = add('foe', 'red', -19.6, 21, false);
  sim.applyDamage(foe, bot, 65, 'AK-47', 'body', false);
  const plan = sim.brainFor(bot).tactics;
  sim.simulateBot(bot, step);
  assert.equal(plan.role, 'independent');
  assert.equal(plan.target?.kind, 'cover');
  sim.applyDamage(foe, bot, 100, 'AK-47', 'body', false);
  assert.equal(sim.botBrains.has(bot.id), false);
  sim.respawnPlayer(bot, Date.now());
  const fresh = sim.brainFor(bot).tactics;
  assert.equal(fresh.lastThreatPos, null);
  assert.equal(fresh.target, null);
  fresh.remember(enemy, true);
  assert.equal(fresh.update(step, origin, enemy, [], [], 10, 1, true), null);
});

test('solo defenders reach both Urban sites from every spawn and finish a smoke-covered retake', t => {
  const { manager, bot, player, ai, match } = solo(t, 'bomb');
  player.isAlive = false;
  let completed = 0;
  for (const site of URBAN_MAP_DEF.bombSites) {
    const { x, z } = site.position;
    for (const start of URBAN_MAP_DEF.redSpawns) {
      bot.root.position.set(start.x, ai.sampleGroundY(bot, start.x, 2, start.z) ?? 0, start.z);
      ai.resetTactics(bot);
      const bomb = (match as any).bombState;
      Object.assign(bomb, { phase: 'planted', plantX: x, plantZ: z, actionPlayerId: null, actionProgress: 0 });
      manager.setSmokeClouds([{ ...cloud, x, y: 1.2, z }]);
      let actions = 0;
      for (let i = 0; i < 320 && bomb.phase === 'planted'; i++) {
        if (match.isWithinPlantedBomb(bot.root.position.x, bot.root.position.z)) actions++;
        manager.update(step);
        assert.ok(walkClear(bot.root.position, bot.root.position, ai.walls, 27.2));
      }
      assert.equal(bomb.phase, 'round_end', site.id + ' from ' + start.x);
      assert.equal(actions, 90);
      completed++;
    }
  }
  console.log('Solo Urban Strike retakes', completed, '/ 10');
});
