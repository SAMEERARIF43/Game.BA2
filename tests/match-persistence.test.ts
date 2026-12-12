import test from 'node:test';
import assert from 'node:assert/strict';
import { MatchRoom } from '../server/rooms/MatchRoom.ts';
import type {
  CompletedMatchSnapshot,
  PlayerProfile,
  PlayerRepository as PlayerRepositoryType,
} from '../server/db/repository.ts';
import { getConfiguredPlayerRepository } from '../server/db/repository.ts';
import { PlayerSchema } from '../server/schema/MatchState.ts';
import { SERVER_MAP_LAYOUTS } from '../server/mapSpawns.ts';
import { BOMB_DEFUSE_DURATION_SEC, BOMB_PLANT_DURATION_SEC } from '../src/game/gameModeRules.ts';

const TOKEN_A = 'a'.repeat(64);
const TOKEN_B = 'b'.repeat(64);
const PLAYER_A_ID = '33333333-3333-4333-8333-333333333333';
const PLAYER_B_ID = '44444444-4444-4444-8444-444444444444';

interface MockClient {
  sessionId: string;
  send(type: string, data: unknown): void;
  enqueueRaw(data: unknown): void;
  raw(data: unknown): void;
}

interface MatchRoomInternals {
  startMatch(): void;
  simulateTick(dt: number): void;
  transitionToEnded(): void;
  endServerBombRound(winner: 'blue' | 'red', reason: string): void;
  spawnProtectionUntil: Map<string, number>;
  applyAuthoritativeHit(
    shooter: PlayerSchema,
    targetId: string,
    weaponId: string,
    claimedZone?: 'head' | 'body',
    endX?: number,
    endY?: number,
    endZ?: number,
    muzzleX?: number,
    muzzleY?: number,
    muzzleZ?: number
  ): void;
  onMessageEvents: { emit(type: string, client: unknown, payload?: unknown): void };
}

function profile(playerId: string, callsign: string): PlayerProfile {
  return {
    playerId,
    callsign,
    preferredCharacter: 'assault',
    preferredTactical: 'smoke_grenade',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    stats: { kills: 0, deaths: 0, wins: 0, matchesPlayed: 0, bombPlants: 0, bombDefuses: 0 },
    recentMatches: [],
  };
}

function createMockClient(sessionId: string): MockClient {
  return { sessionId, send() {}, enqueueRaw() {}, raw() {} };
}

function createRoom(mode: 'ffa' | 'bomb', options: {
  roundsToWin?: number;
  resultSink?: (snapshot: CompletedMatchSnapshot) => void | Promise<void>;
  repositoryProvider?: () => PlayerRepositoryType | null;
} = {}) {
  const recorded: CompletedMatchSnapshot[] = [];
  const repo = {
    getPlayerByToken: async (token: string) => {
      if (token === TOKEN_A) return profile(PLAYER_A_ID, 'Profile Alpha');
      if (token === TOKEN_B) return profile(PLAYER_B_ID, 'Profile Bravo');
      return null;
    },
    recordCompletedMatch: async () => true,
  } as unknown as PlayerRepository;
  const sink =
    options.resultSink ??
    (async (snapshot: (typeof recorded)[number]) => {
      recorded.push(snapshot);
    });
  const room = new MatchRoom({
    matchResultSink: sink,
    repositoryProvider: options.repositoryProvider ?? (() => repo),
  });
  room.onCreate({
    mode,
    mapId: 'urban',
    killLimit: options.roundsToWin ?? (mode === 'ffa' ? 5 : 2),
    timeLimit: 300,
    botCount: 0,
  });
  const join = (sessionId: string, token?: string) => {
    const client = createMockClient(sessionId);
    room.clients.push(client as never);
    room.onJoin(client as never, {
      playerName: sessionId,
      weaponId: mode === 'ffa' ? 'sniper' : 'ak47',
      playerToken: token,
    });
    return client;
  };
  const cleanup = () => {
    clearInterval((room as unknown as { _simulationInterval?: NodeJS.Timeout })._simulationInterval);
    room.onDispose();
  };
  return { room, join, recorded, cleanup };
}

async function flushRoomTasks(): Promise<void> {
  await new Promise<void>((resolve) => setImmediate(resolve));
  await new Promise<void>((resolve) => setImmediate(resolve));
}

function internals(room: MatchRoom): MatchRoomInternals {
  return room as unknown as MatchRoomInternals;
}

test('MatchRoom persists an authenticated FFA winner once and skips guests', async () => {
  const { room, join, recorded, cleanup } = createRoom('ffa');
  try {
    const winnerClient = join('winner-session', TOKEN_A);
    join('guest-session', 'c'.repeat(64));
    await flushRoomTasks();
    internals(room).startMatch();

    const winner = room.state.players.get(winnerClient.sessionId)!;
    const guest = room.state.players.get('guest-session')!;
    winner.kills = 4;
    Object.assign(winner, { x: 8, y: 0, z: 0, rotY: 0, pitch: 0 });
    Object.assign(guest, { x: 8, y: 0, z: 15, health: 100 });
    internals(room).spawnProtectionUntil.delete(guest.id);

    internals(room).applyAuthoritativeHit(
      winner,
      guest.id,
      'sniper',
      'body',
      guest.x,
      guest.y + 1.25,
      guest.z,
      winner.x,
      winner.y + 1.55,
      winner.z
    );
    assert.equal(room.state.phase, 'ended');
    internals(room).transitionToEnded();
    await flushRoomTasks();

    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].mode, 'ffa');
    assert.equal(recorded[0].players.length, 1);
    assert.equal(recorded[0].players[0].playerId, PLAYER_A_ID);
    assert.equal(recorded[0].players[0].kills, 5);
    assert.equal(recorded[0].players[0].won, true);
  } finally {
    cleanup();
  }
});

test('MatchRoom persists FFA time-expiry results off-tick', async () => {
  const { room, join, recorded, cleanup } = createRoom('ffa');
  try {
    const playerClient = join('timeout-player', TOKEN_A);
    await flushRoomTasks();
    internals(room).startMatch();
    room.state.timeRemaining = 0.01;

    internals(room).simulateTick(0.02);
    assert.equal(room.state.phase, 'ended');
    assert.equal(recorded.length, 0, 'Persistence must be scheduled off-tick.');
    await flushRoomTasks();

    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].players[0].playerId, PLAYER_A_ID);
    assert.equal(recorded[0].players[0].won, true);
  } finally {
    cleanup();
  }
});

test('MatchRoom persists only the final Bomb round and records successful human plant/defuse actions', async () => {
  const { room, join, recorded, cleanup } = createRoom('bomb', { roundsToWin: 1 });
  try {
    const attackerClient = join('attacker-session', TOKEN_A);
    const defenderClient = join('defender-session', TOKEN_B);
    await flushRoomTasks();
    internals(room).startMatch();

    const attacker = room.state.players.get(attackerClient.sessionId)!;
    const defender = room.state.players.get(defenderClient.sessionId)!;
    const site = SERVER_MAP_LAYOUTS.urban.bombSites[0];
    attacker.x = site.x;
    attacker.z = site.z;
    room.state.bombCarrierId = attacker.id;

    internals(room).onMessageEvents.emit('bomb_interact', attackerClient, { holding: true });
    internals(room).simulateTick(BOMB_PLANT_DURATION_SEC + 0.1);
    assert.equal(room.state.bombPhase, 'planted');

    defender.x = room.state.bombX;
    defender.z = room.state.bombZ;
    internals(room).onMessageEvents.emit('bomb_interact', defenderClient, { holding: true });
    internals(room).simulateTick(BOMB_DEFUSE_DURATION_SEC + 0.1);
    assert.equal(room.state.phase, 'ended');
    await flushRoomTasks();

    assert.equal(recorded.length, 1);
    const attackerStats = recorded[0].players.find((player) => player.playerId === PLAYER_A_ID);
    const defenderStats = recorded[0].players.find((player) => player.playerId === PLAYER_B_ID);
    assert.equal(attackerStats?.bombPlants, 1);
    assert.equal(defenderStats?.bombDefuses, 1);
    assert.equal(defenderStats?.won, true);
  } finally {
    cleanup();
  }
});

test('MatchRoom does not persist intermediate Bomb rounds and tolerates missing DB or failing sinks', async () => {
  const { room, recorded, cleanup } = createRoom('bomb', { roundsToWin: 2 });
  try {
    const client = createMockClient('guest');
    room.clients.push(client as never);
    room.onJoin(client as never, { playerName: 'Guest' });
    room.state.phase = 'playing';

    internals(room).endServerBombRound('blue', 'Defenders Eliminated');
    await flushRoomTasks();
    assert.equal(recorded.length, 0);

    room.state.bombPhase = 'unplanted';
    internals(room).endServerBombRound('blue', 'Defenders Eliminated');
    await flushRoomTasks();
    assert.equal(recorded.length, 0, 'Guests are not persisted.');
    assert.equal(room.state.phase, 'ended');
  } finally {
    cleanup();
  }

  const errors: unknown[] = [];
  const previousError = console.error;
  console.error = (...args: unknown[]) => errors.push(args);
  const failing = createRoom('ffa', {
    repositoryProvider: () => null,
    resultSink: () => {
      throw new Error('injected sink failure');
    },
  });

  test('MatchRoom default persistence is a no-op without DATABASE_URL', async () => {
    const previousDatabaseUrl = process.env.DATABASE_URL;
    process.env.DATABASE_URL = '';
    const room = new MatchRoom();
    try {
      room.onCreate({ mode: 'ffa', mapId: 'urban', botCount: 0 });
      const client = createMockClient('guest-session');
      room.clients.push(client as never);
      room.onJoin(client as never, { playerName: 'Guest' });
      (room as unknown as { persistentPlayerIds: Map<string, string> })
        .persistentPlayerIds.set(client.sessionId, PLAYER_A_ID);
      room.state.phase = 'playing';

      assert.equal(getConfiguredPlayerRepository(), null);
      internals(room).transitionToEnded();
      await flushRoomTasks();
      assert.equal(room.state.phase, 'ended');
    } finally {
      clearInterval((room as unknown as { _simulationInterval?: NodeJS.Timeout })._simulationInterval);
      room.onDispose();
      if (previousDatabaseUrl === undefined) {
        delete process.env.DATABASE_URL;
      } else {
        process.env.DATABASE_URL = previousDatabaseUrl;
      }
    }
  });
  try {
    const client = createMockClient('persisted-session');
    failing.room.clients.push(client as never);
    failing.room.onJoin(client as never, { playerName: 'Guest' });
    (failing.room as unknown as { persistentPlayerIds: Map<string, string> })
      .persistentPlayerIds.set(client.sessionId, PLAYER_A_ID);
    failing.room.state.phase = 'playing';
    internals(failing.room).transitionToEnded();
    await flushRoomTasks();
    assert.equal(failing.room.state.phase, 'ended');
    assert.equal(errors.length, 1);
  } finally {
    console.error = previousError;
    failing.cleanup();
  }
});
