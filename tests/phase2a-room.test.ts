import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { MatchRoom, type CreateRoomOptions } from '../server/rooms/MatchRoom.ts';
import { beginReload, newMagazine, stepReload } from '../server/validation/ammoValidation.ts';
import { getMapCollisionBoxes } from '../server/mapCollision.ts';
import { WEAPON_REGISTRY } from '../src/shared/loadoutRegistry.ts';
import { NetworkManager } from '../src/multiplayer/NetworkManager.ts';

function setup(t: TestContext, options: CreateRoomOptions = {}) {
  const room = new MatchRoom();
  const sim = room as any;
  room.onCreate({ mode: 'tdm', mapId: 'urban', botCount: 0, ...options });
  clearInterval(sim._simulationInterval);
  t.after(() => room.onDispose());
  const events: { type: string; data: any }[] = [];
  sim.broadcast = (type: string, data: any) => events.push({ type, data });
  const join = (id: string, tacticalId = 'smoke_grenade', weaponId = 'ak47') => {
    const messages: { type: string; data: any }[] = [];
    const client = { sessionId: id, send: (type: string, data: any) => messages.push({ type, data }) };
    sim.clients.push(client);
    sim.onJoin(client, { playerName: id, tacticalId, weaponId });
    const player = room.state.players.get(id)!;
    const send = (type: string, data: unknown = {}) => sim.onMessageEvents.emit(type, client, data);
    return { player, client, send, messages };
  };
  const tick = (count: number) => {
    for (let i = 0; i < count; i++) sim.simulateTick(0.05);
  };
  const start = () => {
    sim.startMatch();
    sim.spawnProtectionUntil.clear();
    events.length = 0;
  };
  return { room, sim, events, start, join, tick };
}

test('reload transfers only remaining reserve at the deadline, exactly once', () => {
  const mag = newMagazine('ak47');
  assert.equal(beginReload(mag), false);
  mag.ammoInMag = 2;
  mag.reserveAmmo = 7;
  assert.equal(beginReload(mag), true);
  assert.equal(stepReload(mag, 1.8), false);
  assert.equal(stepReload(mag, NaN), false);
  assert.equal(beginReload(mag), false);
  assert.deepEqual([mag.ammoInMag, mag.reserveAmmo], [2, 7]);
  assert.equal(stepReload(mag, 0.05), true);
  assert.deepEqual([mag.ammoInMag, mag.reserveAmmo], [9, 0]);
  assert.equal(stepReload(mag, 10), false);
  assert.equal(beginReload(mag), false);
});

test('all 30–240 Hz frame schedules consume exactly one full rifle or SMG magazine', t => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  for (const gun of ['ak47', 'smg'] as const) {
    const { rpm, magSize, reserveMax, reloadTimeMs } = WEAPON_REGISTRY[gun];
    for (const hz of [30, 60, 75, 90, 120, 144, 165, 240]) {
      const { join, start, tick, events } = setup(t);
      const actor = join('gunner', 'smoke_grenade', gun);
      start();
      const shot = (sequence: number) => actor.send('player_fire', {
        sequence, weaponId: gun, ammoInMag: 500, reserveAmmo: 500, isReloading: false,
      });
      const last = () => actor.messages.filter(m => m.type === 'ammo_state').at(-1)!.data;
      const base = now;
      for (let i = 0; i < magSize; i++) {
        now = base + Math.round(Math.ceil(i * 60 * hz / rpm) * 1000 / hz);
        shot(i + 1);
      }
      assert.equal(events.filter(m => m.type === 'remote_fire').length, magSize, gun + ' ' + hz);
      now += 3000;
      shot(100);
      assert.equal(events.length, magSize);
      assert.equal(last().ammoInMag, 0);
      actor.send('player_reload', { weaponId: gun, sequence: 101, reloadRemainingMs: 0 });
      tick(reloadTimeMs / 50 - 1);
      shot(102);
      assert.equal(last().ammoInMag, 0);
      assert.equal(last().reloadRemainingMs, 50);
      assert.equal(events.length, magSize);
      tick(1);
      assert.equal(last().ammoInMag, magSize);
      assert.equal(last().reserveAmmo, reserveMax - magSize);
      shot(103);
      assert.equal(events.length, magSize + 1);
    }
  }
});

test('switch, death, respawn and rematch cancel pending reloads and reset only on a new life', t => {
  const { sim, join, start, tick } = setup(t);
  const a = join('first');
  const b = join('other', 'frag_grenade', 'sniper');
  const mag = () => sim.magazine(a.player);
  const reload = () => a.send('player_reload', { weaponId: 'ak47', sequence: 2 });
  start();
  a.send('player_fire', { weaponId: 'ak47', sequence: 1 });
  reload();
  tick(10);
  a.send('player_move', { weaponId: 'knife' });
  a.send('player_move', { weaponId: 'ak47' });
  tick(40);
  assert.deepEqual([mag().ammoInMag, mag().reserveAmmo, mag().reloadRemainingMs], [29, 120, 0]);
  reload();
  tick(10);
  sim.applyDamage(b.player, a.player, 100, 'Sniper', 'body', false);
  assert.equal(sim.magazines.has(a.player.id), false);
  reload();
  assert.equal(sim.magazines.has(a.player.id), false);
  tick(65);
  a.send('request_respawn', { weaponId: 'smg' });
  assert.deepEqual([mag().weaponId, mag().ammoInMag, mag().reserveAmmo], ['smg', 36, 144]);
  a.send('player_fire', { weaponId: 'smg' });
  a.send('player_reload', { weaponId: 'smg' });
  assert.ok(mag().reloadRemainingMs > 0);
  a.send('return_to_lobby');
  assert.equal(sim.magazines.size, 0);
  start();
  assert.equal(mag().reloadRemainingMs, 0);
  assert.equal(mag().ammoInMag, 36);
});

const down = { kind: 'smoke_grenade', dx: 0, dy: -1, dz: 0 };
const frag = { ...down, kind: 'frag_grenade' };

test('server rejects unsupported gear, non-unit directions, wrong life, cooldown and charge overuse', t => {
  const { sim, join, start, tick, events } = setup(t);
  const a = join('host', 'flashbang');
  const toss = (data: unknown) => a.send('throw_grenade', data);
  toss(down);
  assert.equal(sim.grenades.length, 0);
  start();
  Object.assign(a.player, { x: 8, y: 0, z: 5 });
  assert.equal(a.player.tacticalId, 'smoke_grenade');
  a.player.isAlive = false;
  toss(down);
  a.player.isAlive = true;
  for (const data of [null, {}, frag, { ...down, kind: 'stun_grenade' }, { ...down, kind: 'flashbang' },
    { ...down, dx: NaN }, { ...down, dz: Infinity }, { ...down, dy: 3 }, { ...down, dy: 0 }]) toss(data);
  a.send('activate_killstreak', { kind: 'airstrike' });
  a.send('select_loadout', { tacticalId: 'frag_grenade' });
  toss(frag);
  assert.equal(events.length, 0);
  assert.equal(a.player.tacticalCharges, 2);
  toss({ ...down, charges: 100, x: -15, y: 20, fuseSec: 0, durationSec: 200 });
  assert.equal(events[0].data.x, 8);
  tick(9);
  toss(down);
  assert.equal(a.player.tacticalCharges, 1);
  tick(1);
  toss(down);
  tick(10);
  toss(down);
  assert.equal(a.player.tacticalCharges, 0);
  assert.equal(events.filter(e => e.type === 'grenade_fx').length, 2);
  assert.equal(sim.state.smokeClouds.size, 1);
  a.send('return_to_lobby');
  assert.equal(sim.grenades.length, 0);
  assert.equal(sim.state.smokeClouds.size, 0);
  start();
  assert.equal(a.player.tacticalId, 'frag_grenade');
  assert.equal(a.player.tacticalCharges, 1);
  tick(30);
  assert.equal(sim.state.smokeClouds.size, 0);
});

test('smoke survives thrower departure, conceals sight, synchronizes late and expires at 10s', t => {
  const { room, sim, join, start, tick, events } = setup(t);
  const a = join('host');
  const b = join('target');
  start();
  Object.assign(a.player, { x: 8, y: 0, z: 5 });
  Object.assign(b.player, { x: 8, y: 0, z: 10 });
  a.send('throw_grenade', down);
  sim.onLeave(a.client);
  tick(17);
  assert.equal(room.state.smokeClouds.size, 0);
  tick(1);
  const cloud = Array.from(room.state.smokeClouds.values())[0];
  assert.equal(cloud.remainingSec, 10);
  tick(20);
  const late = join('late');
  const snapshot = (NetworkManager.prototype as any).extractSnapshot({ state: room.state, sessionId: 'late' });
  assert.equal(snapshot.smokeClouds.length, 1);
  assert.ok(Math.abs(snapshot.smokeClouds[0].remainingSec - 9) < 0.001);
  Object.assign(late.player, { x: 8, y: 0, z: 0, team: 'blue', isBot: true });
  sim.botBrains.set('late', { fireCooldownMs: 0, waypointIndex: 0, yaw: 0 });
  sim.simulateBot(late.player, 0.05);
  assert.ok(!events.some(e => e.type === 'remote_fire'));
  late.player.isBot = false;
  tick(179);
  assert.equal(room.state.smokeClouds.size, 1);
  tick(1);
  assert.equal(room.state.smokeClouds.size, 0);
  Object.assign(late.player, { x: 8, z: 0, isBot: true });
  sim.simulateBot(late.player, 0.05);
  assert.ok(events.some(e => e.type === 'remote_fire'));
});

test('frag uses a 28-tick fuse and the normal kill pipeline for enemies, allies, FFA and self', t => {
  for (const scenario of ['enemy', 'ally', 'friendly', 'ffa', 'self', 'protected', 'posthumous', 'disconnected']) {
    const { room, join, start, tick, events, sim } = setup(t, {
      friendlyFire: scenario === 'friendly', mode: scenario === 'ffa' ? 'ffa' : 'tdm',
    });
    const a = join('host', 'frag_grenade');
    const b = join('victim');
    start();
    Object.assign(a.player, { x: 8, y: 0, z: 5 });
    Object.assign(b.player, { x: 8, y: 0, z: 6 });
    if (['ally', 'friendly', 'ffa'].includes(scenario)) b.player.team = a.player.team;
    if (scenario === 'protected') sim.spawnProtectionUntil.set(b.player.id, Date.now() + 3000);
    a.send('throw_grenade', { ...frag, damage: 0, targetId: 'nobody', detonateX: -29 });
    a.send('throw_grenade', frag);
    if (scenario === 'self') b.player.z = 14;
    else a.player.z = -5;
    if (scenario === 'posthumous') a.player.isAlive = false;
    if (scenario === 'disconnected') sim.onLeave(a.client);
    tick(27);
    assert.equal(b.player.health, 100);
    assert.equal(a.player.tacticalCharges, 0);
    tick(1);
    assert.equal(events.filter(e => e.data.stage === 'blast').length, 1);
    assert.equal(b.player.isAlive, ['ally', 'protected', 'self'].includes(scenario), scenario);
    if (scenario === 'self') assert.equal(a.player.isAlive, false);
    assert.equal(a.player.kills, Number(['enemy', 'ffa', 'posthumous'].includes(scenario)), scenario);
    assert.equal(room.state.blueScore, Number(['enemy', 'posthumous'].includes(scenario)), scenario);
    if (['friendly', 'self'].includes(scenario)) {
      assert.ok(!a.messages.some(m => m.type === 'hit_confirm' && m.data.killed));
    }
  }
});

test('server sweeps throw segments against solid walls and clamps to playable bounds', t => {
  const { sim, join, start, tick } = setup(t);
  const a = join('host');
  start();
  const box = getMapCollisionBoxes('urban')!.find(b => b.minX > -20 && b.maxX < 20 &&
    b.minZ > -20 && b.maxZ < 20 && b.maxY > 1.8 && b.minY < 1)!;
  const z = (box.minZ + box.maxZ) / 2;
  Object.assign(a.player, { x: box.minX - 0.5, y: 0, z });
  a.send('throw_grenade', { ...down, dx: 1, dy: 0 });
  tick(18);
  const cloud = Array.from(sim.state.smokeClouds.values())[0] as any;
  assert.ok(cloud.x < box.minX);
  assert.ok(cloud.x > box.minX - 0.5);
  Object.assign(a.player, { x: 27, y: 0, z: 0 });
  a.send('throw_grenade', { ...down, dx: 1, dy: 0 });
  tick(18);
  assert.equal(sim.state.smokeClouds.size, 2);
  for (const c of sim.state.smokeClouds.values()) assert.ok(Math.abs(c.x) <= 29.5);
});
