import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BARRAGE_BLAST_RADIUS_METERS,
  BARRAGE_DAMAGE,
  DAMAGE_INDICATOR_DURATION_MS,
  ENGINE_INIT_FALLBACK_MS,
  FLASHBANG_BLIND_DECAY_PER_SEC,
  FRAG_GRENADE_DAMAGE,
  HUD_EMIT_INTERVAL_MS,
  KILLFEED_RETENTION_MS,
  KILLSTREAK_BANNER_DURATION_MS,
  KILLSTREAK_THRESHOLDS,
  KILL_BASE_POINTS,
  KILL_HEADSHOT_BONUS,
  KILL_STREAK_BONUS,
  KILL_STREAK_MIN_COUNT,
  LOW_HEALTH_HEARTBEAT_INTERVAL_SEC,
  LOW_HEALTH_THRESHOLD,
  MATCH_LOSS_XP_BONUS,
  MATCH_WIN_XP_BONUS,
  MOVE_SEND_INTERVAL_MS,
  OVERDRIVE_DURATION_SEC,
  OVERDRIVE_REGEN_PER_SEC,
  OVERDRIVE_RELOAD_SPEED_MULTIPLIER,
  OVERDRIVE_SPEED_MULTIPLIER,
  PLAYER_MAX_HEALTH,
  PLAYER_SPAWN_PROTECTION_SEC,
  PROXIMITY_REVEAL_METERS,
  RADAR_RANGE_METERS,
  SCORE_POPUP_DURATION_MS,
  UAV_DURATION_SEC,
  UAV_PULSE_INTERVAL_SEC,
} from '../src/shared/gameplayConstants.ts';
import { EngineCommandBuffer } from '../src/hooks/engineCommandBuffer.ts';
import { MAP_CATALOG_LIST, MAP_CATALOG_REGISTRY } from '../src/maps/mapCatalog.ts';

test('Shared gameplay and killstreak constants match canonical values without duplicate drift', () => {
  assert.equal(PLAYER_MAX_HEALTH, 100);
  assert.equal(PLAYER_SPAWN_PROTECTION_SEC, 1.5);
  assert.equal(LOW_HEALTH_THRESHOLD, 25);
  assert.equal(LOW_HEALTH_HEARTBEAT_INTERVAL_SEC, 1.0);

  assert.deepEqual(KILLSTREAK_THRESHOLDS, { uav: 3, airstrike: 5, overdrive: 7 });
  assert.equal(UAV_DURATION_SEC, 20);
  assert.equal(UAV_PULSE_INTERVAL_SEC, 2.0);
  assert.equal(OVERDRIVE_DURATION_SEC, 15);
  assert.equal(OVERDRIVE_SPEED_MULTIPLIER, 1.25);
  assert.equal(OVERDRIVE_RELOAD_SPEED_MULTIPLIER, 1.35);
  assert.equal(OVERDRIVE_REGEN_PER_SEC, 12);

  assert.equal(RADAR_RANGE_METERS, 32);
  assert.equal(PROXIMITY_REVEAL_METERS, 12);
  assert.equal(BARRAGE_BLAST_RADIUS_METERS, 8.5);
  assert.equal(BARRAGE_DAMAGE, 130);
  assert.equal(FRAG_GRENADE_DAMAGE, 145);
  assert.equal(FLASHBANG_BLIND_DECAY_PER_SEC, 0.42);

  assert.equal(KILL_BASE_POINTS, 100);
  assert.equal(KILL_HEADSHOT_BONUS, 50);
  assert.equal(KILL_STREAK_MIN_COUNT, 2);
  assert.equal(KILL_STREAK_BONUS, 25);
  assert.equal(MATCH_WIN_XP_BONUS, 150);
  assert.equal(MATCH_LOSS_XP_BONUS, 75);

  assert.equal(MOVE_SEND_INTERVAL_MS, 50);
  assert.equal(HUD_EMIT_INTERVAL_MS, 33);
  assert.equal(KILLFEED_RETENTION_MS, 4500);
  assert.equal(KILLSTREAK_BANNER_DURATION_MS, 4500);
  assert.equal(DAMAGE_INDICATOR_DURATION_MS, 950);
  assert.equal(SCORE_POPUP_DURATION_MS, 1450);
  assert.equal(ENGINE_INIT_FALLBACK_MS, 1800);

  const engineSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/game/EngineManager.ts'),
    'utf8'
  );
  assert.match(engineSource, /from ['"]\.\.\/shared\/gameplayConstants['"]/);
  assert.ok(!engineSource.includes('const UAV_DURATION_SEC ='));
  assert.ok(!engineSource.includes('const OVERDRIVE_DURATION_SEC ='));
  assert.ok(!engineSource.includes('const RADAR_RANGE_METERS ='));
  assert.ok(!engineSource.includes('const PROXIMITY_REVEAL_METERS ='));
  assert.ok(!engineSource.includes('requiredKills: 3'));
  assert.ok(!engineSource.includes('requiredKills: 5'));
  assert.ok(!engineSource.includes('requiredKills: 7'));
});

test('EngineCommandBuffer coalesces and replays pre-initialization commands and Colyseus snapshots', () => {
  interface MockEngine {
    calls: string[];
    updateSettings: (fov: number) => void;
    previewMap: (mapId: string) => void;
    selectGun: (gunId: string) => void;
    syncMultiplayerState: (tick: number) => void;
    handleRemoteFire: (shotId: string) => void;
    handleNetworkRespawn: (seq: number) => void;
  }

  const buffer = new EngineCommandBuffer<MockEngine>();
  assert.equal(buffer.isAttached(), false);
  assert.equal(buffer.pendingCount(), 0);

  buffer.dispatch((e) => e.updateSettings(90), 'updateSettings');
  buffer.dispatch((e) => e.previewMap('urban'), 'previewMap');
  buffer.dispatch((e) => e.updateSettings(105), 'updateSettings');
  buffer.dispatch((e) => e.selectGun('sniper'), 'selectGun');
  buffer.dispatch((e) => e.syncMultiplayerState(1), 'syncMultiplayerState');
  buffer.dispatch((e) => e.handleRemoteFire('shot-a'));
  buffer.dispatch((e) => e.syncMultiplayerState(2), 'syncMultiplayerState');
  buffer.dispatch((e) => e.handleNetworkRespawn(42));
  buffer.dispatch((e) => e.previewMap('desert'), 'previewMap');

  // Coalesced keys: updateSettings, selectGun, syncMultiplayerState, previewMap (4) + 2 events = 6
  assert.equal(buffer.pendingCount(), 6);

  const mockEngine: MockEngine = {
    calls: [],
    updateSettings: (fov) => mockEngine.calls.push(`settings:${fov}`),
    previewMap: (mapId) => mockEngine.calls.push(`map:${mapId}`),
    selectGun: (gunId) => mockEngine.calls.push(`gun:${gunId}`),
    syncMultiplayerState: (tick) => mockEngine.calls.push(`mp:${tick}`),
    handleRemoteFire: (shotId) => mockEngine.calls.push(`fire:${shotId}`),
    handleNetworkRespawn: (seq) => mockEngine.calls.push(`respawn:${seq}`),
  };

  const replayed = buffer.attach(mockEngine);
  assert.equal(replayed, 6);
  assert.equal(buffer.isAttached(), true);
  assert.equal(buffer.pendingCount(), 0);
  assert.deepEqual(mockEngine.calls, [
    'settings:105',
    'gun:sniper',
    'fire:shot-a',
    'mp:2',
    'respawn:42',
    'map:desert',
  ]);

  // Post-attach dispatches execute synchronously
  buffer.dispatch((e) => e.selectGun('ak47'), 'selectGun');
  assert.equal(buffer.pendingCount(), 0);
  assert.equal(mockEngine.calls[mockEngine.calls.length - 1], 'gun:ak47');

  buffer.detach();
  assert.equal(buffer.isAttached(), false);
  buffer.dispatch((e) => e.previewMap('forest'), 'previewMap');
  assert.equal(buffer.pendingCount(), 1);
  buffer.detach();
  assert.equal(buffer.pendingCount(), 0);
});

test('Map catalog stays decoupled from BabylonJS for zero-3D Main Menu startup', () => {
  assert.equal(MAP_CATALOG_LIST.length, 4);
  assert.equal(MAP_CATALOG_REGISTRY.urban.name, 'Urban Strike');
  assert.equal(MAP_CATALOG_REGISTRY.desert.name, 'Desert Base');
  assert.equal(MAP_CATALOG_REGISTRY.industrial.name, 'Industrial Zone');
  assert.equal(MAP_CATALOG_REGISTRY.forest.name, 'Forest Outpost');

  const catalogSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/maps/mapCatalog.ts'),
    'utf8'
  );
  assert.ok(!catalogSource.includes('@babylonjs'));
});
