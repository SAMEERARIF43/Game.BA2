import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import {
  PlayerInputError,
  PlayerRepository,
  type CompletedMatchSnapshot,
  type PlayerProfile,
} from '../server/db/repository.ts';
import type { QueryExecutor } from '../server/db/client.ts';
import { createStatsRouter } from '../server/routes/statsRoutes.ts';

const PLAYER_ID = '11111111-1111-4111-8111-111111111111';
const MATCH_ID = '22222222-2222-4222-8222-222222222222';
const TOKEN = 'a'.repeat(64);

function makeProfile(): PlayerProfile {
  return {
    playerId: PLAYER_ID,
    callsign: 'Ghost',
    preferredCharacter: 'assault',
    preferredTactical: 'smoke_grenade',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    stats: {
      kills: 12,
      deaths: 4,
      wins: 3,
      matchesPlayed: 5,
      bombPlants: 1,
      bombDefuses: 2,
    },
    recentMatches: [],
  };
}

class FixtureExecutor implements QueryExecutor {
  public readonly calls: Array<{ statement: string; parameters: readonly unknown[] }> = [];
  public createdPlayerId = PLAYER_ID;
  public updatedCallsign = 'Ghost Two';
  public leaderboardLimit: number | undefined;

  public async query(
    statement: string,
    parameters: readonly unknown[] = []
  ): Promise<Record<string, unknown>[]> {
    this.calls.push({ statement, parameters });
    if (statement.includes('WITH inserted_player AS')) {
      return [{ playerId: this.createdPlayerId }];
    }
    if (statement.includes('FROM players p') && statement.includes('WHERE p.token_hash')) {
      return [{
        playerId: PLAYER_ID,
        callsign: 'Ghost',
        preferredCharacter: 'assault',
        preferredTactical: 'smoke_grenade',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
        kills: 12,
        deaths: 4,
        wins: 3,
        matchesPlayed: 5,
        bombPlants: 1,
        bombDefuses: 2,
      }];
    }
    if (statement.includes('FROM match_players mp')) return [];
    if (statement.startsWith('UPDATE players')) {
      return [{
        playerId: PLAYER_ID,
        callsign: this.updatedCallsign,
        preferredCharacter: 'vanguard',
        preferredTactical: 'flashbang',
      }];
    }
    if (statement.includes('FROM player_stats s')) {
      this.leaderboardLimit = Number(parameters[0]);
      return [{
        playerId: PLAYER_ID,
        callsign: 'Ghost',
        kills: 12,
        deaths: 4,
        wins: 3,
        matchesPlayed: 5,
      }];
    }
    throw new Error(`Unexpected SQL in fixture: ${statement}`);
  }
}

class IdempotentMatchExecutor implements QueryExecutor {
  public readonly matchIds = new Set<string>();
  public matchPlayerRows = 0;
  public statIncrements = 0;
  public lastStatement = '';
  public lastPlayers: Array<Record<string, unknown>> = [];

  public async query(
    statement: string,
    parameters: readonly unknown[] = []
  ): Promise<Record<string, unknown>[]> {
    this.lastStatement = statement;
    const matchId = String(parameters[0]);
    if (this.matchIds.has(matchId)) return [{ recorded: false }];

    this.matchIds.add(matchId);
    this.lastPlayers = JSON.parse(String(parameters[5])) as Array<Record<string, unknown>>;
    this.matchPlayerRows += this.lastPlayers.length;
    this.statIncrements += this.lastPlayers.length;
    return [{ recorded: true }];
  }
}

test('Neon repository creates identities with only a hashed token and validates loadouts', async () => {
  const executor = new FixtureExecutor();
  const repository = new PlayerRepository(executor);

  const created = await repository.createPlayer({
    callsign: '  Ghost   Two ',
    preferredCharacter: 'assault',
    preferredTactical: 'smoke_grenade',
  });
  assert.equal(created.callsign, 'Ghost Two');
  assert.match(created.token, /^[0-9a-f]{64}$/);
  assert.equal(
    executor.calls[0].parameters[1],
    createHash('sha256').update(created.token).digest('hex')
  );
  assert.ok(!executor.calls[0].parameters.includes(created.token));
  assert.match(executor.calls[0].statement, /INSERT INTO player_stats/);

  await assert.rejects(
    repository.createPlayer({
      callsign: 'Bad',
      preferredCharacter: 'unknown',
      preferredTactical: 'smoke_grenade',
    }),
    PlayerInputError
  );
  await assert.rejects(
    repository.updatePlayerLoadout(TOKEN, { preferredTactical: 'not-an-item' }),
    PlayerInputError
  );
  assert.equal(executor.calls.length, 1, 'Invalid loadouts must not execute SQL.');

  const updated = await repository.updatePlayerLoadout(TOKEN, {
    callsign: '  Ghost   Two  ',
    preferredCharacter: 'vanguard',
    preferredTactical: 'flashbang',
  });
  assert.equal(updated?.callsign, 'Ghost Two');
  assert.equal(updated?.preferredCharacter, 'vanguard');
  assert.equal(executor.calls[1].parameters[0], createHash('sha256').update(TOKEN).digest('hex'));
});

test('Neon repository resolves profiles by token and bounds ordered leaderboards', async () => {
  const executor = new FixtureExecutor();
  const repository = new PlayerRepository(executor);

  const profile = await repository.getPlayerByToken(TOKEN);
  assert.equal(profile?.playerId, PLAYER_ID);
  assert.equal(profile?.stats.wins, 3);
  assert.ok(!Object.hasOwn(profile ?? {}, 'token_hash'));
  assert.equal(executor.calls[0].parameters[0], createHash('sha256').update(TOKEN).digest('hex'));
  assert.deepEqual(executor.calls[1].parameters, [PLAYER_ID]);
  assert.equal(await repository.getPlayerByToken('invalid'), null);

  const leaderboard = await repository.getLeaderboard({ limit: 500 });
  assert.equal(leaderboard[0].callsign, 'Ghost');
  assert.equal(executor.leaderboardLimit, 100);
  assert.match(executor.calls[2].statement, /ORDER BY s\.wins DESC, s\.kills DESC, s\.deaths ASC/);
  assert.equal((await repository.getLeaderboard()).length, 1);
  assert.equal(executor.leaderboardLimit, 25);
  await repository.getLeaderboard({ limit: Number.NaN });
  assert.equal(executor.leaderboardLimit, 25);
});

test('completed match recording is one atomic, idempotent query', async () => {
  const executor = new IdempotentMatchExecutor();
  const repository = new PlayerRepository(executor);
  const snapshot: CompletedMatchSnapshot = {
    matchId: MATCH_ID,
    mode: 'ffa',
    mapId: 'urban',
    winner: 'blue',
    players: [{
      playerId: PLAYER_ID,
      callsign: 'Ghost',
      characterId: 'assault',
      tacticalId: 'smoke_grenade',
      kills: 5,
      deaths: 2,
      won: true,
      bombPlants: 0,
      bombDefuses: 0,
    }],
  };

  assert.equal(await repository.recordCompletedMatch(snapshot), true);
  assert.equal(await repository.recordCompletedMatch(snapshot), false);
  assert.equal(executor.matchIds.size, 1);
  assert.equal(executor.matchPlayerRows, 1);
  assert.equal(executor.statIncrements, 1);
  assert.match(executor.lastStatement, /ON CONFLICT \(id\) DO NOTHING/);
  assert.match(executor.lastStatement, /FROM inserted_match\s+CROSS JOIN jsonb_to_recordset/);
  assert.match(executor.lastStatement, /FROM inserted_players/);
  assert.equal(executor.lastPlayers[0].player_id, PLAYER_ID);
});

interface RouterLayer {
  route?: {
    path: string;
    methods: Record<string, boolean>;
    stack: Array<{ handle: unknown }>;
  };
}

function routeHandler(
  router: ReturnType<typeof createStatsRouter>,
  path: string,
  method: string
): (request: Request, response: Response) => Promise<void> {
  const layers = (router as unknown as { stack: RouterLayer[] }).stack;
  const layer = layers.find((entry) => entry.route?.path === path && entry.route.methods[method]);
  assert.ok(layer?.route, `${method.toUpperCase()} ${path} route must exist`);
  return layer.route.stack[0].handle as (request: Request, response: Response) => Promise<void>;
}

async function invokeRoute(
  router: ReturnType<typeof createStatsRouter>,
  path: string,
  method: string,
  input: { body?: unknown; authorization?: string; query?: Record<string, unknown> } = {}
): Promise<{ statusCode: number; body: unknown }> {
  const request = {
    body: input.body,
    headers: { authorization: input.authorization },
    query: input.query ?? {},
  } as unknown as Request;
  const response = {
    statusCode: 200,
    body: undefined as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(body: unknown) {
      this.body = body;
      return this;
    },
  } as unknown as Response & { statusCode: number; body: unknown };

  await routeHandler(router, path, method)(request, response);
  return { statusCode: response.statusCode, body: response.body };
}

test('Express stats routes validate input, authorize profiles, and report disabled persistence', async () => {
  const executor = new FixtureExecutor();
  const repository = new PlayerRepository(executor);
  const router = createStatsRouter(() => repository);

  const created = await invokeRoute(router, '/players', 'post', {
    body: {
      callsign: 'Ghost',
      preferredCharacter: 'assault',
      preferredTactical: 'smoke_grenade',
    },
  });
  assert.equal(created.statusCode, 201);
  assert.equal(typeof (created.body as { token?: unknown }).token, 'string');
  assert.ok(!JSON.stringify(created.body).includes('token_hash'));

  const unauthorized = await invokeRoute(router, '/me', 'get');
  assert.equal(unauthorized.statusCode, 401);
  const invalidToken = await invokeRoute(router, '/me', 'get', {
    authorization: 'Bearer invalid',
  });
  assert.equal(invalidToken.statusCode, 401);
  const authorized = await invokeRoute(router, '/me', 'get', {
    authorization: `Bearer ${TOKEN}`,
  });
  assert.equal(authorized.statusCode, 200);
  assert.equal((authorized.body as PlayerProfile).playerId, PLAYER_ID);

  const invalidLoadout = await invokeRoute(router, '/me/loadout', 'put', {
    authorization: `Bearer ${TOKEN}`,
    body: { preferredCharacter: 'bad-class' },
  });
  assert.equal(invalidLoadout.statusCode, 400);
  const validLoadout = await invokeRoute(router, '/me/loadout', 'put', {
    authorization: `Bearer ${TOKEN}`,
    body: { preferredCharacter: 'vanguard', preferredTactical: 'flashbang' },
  });
  assert.equal(validLoadout.statusCode, 200);

  const leaderboard = await invokeRoute(router, '/leaderboard', 'get', {
    query: { limit: '1000' },
  });
  assert.equal(leaderboard.statusCode, 200);
  assert.equal(executor.leaderboardLimit, 100);

  const disabledRouter = createStatsRouter(() => null);
  const unavailable = await invokeRoute(disabledRouter, '/leaderboard', 'get');
  assert.equal(unavailable.statusCode, 503);

  const brokenRepository = {
    getLeaderboard: async () => {
      throw new Error('private database details');
    },
  } as unknown as PlayerRepository;
  const failedQuery = await invokeRoute(createStatsRouter(() => brokenRepository), '/leaderboard', 'get');
  assert.equal(failedQuery.statusCode, 500);
  assert.ok(!JSON.stringify(failedQuery.body).includes('private database details'));
});
