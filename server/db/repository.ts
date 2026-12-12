import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { CharacterId, GameMode, TacticalEquipmentId } from '../../src/game/types.ts';
import { getConfiguredQueryExecutor, type QueryExecutor } from './client.ts';

const CHARACTER_IDS = new Set<CharacterId>(['assault', 'vanguard', 'breacher', 'marksman']);
const TACTICAL_IDS = new Set<TacticalEquipmentId>([
  'smoke_grenade',
  'flashbang',
  'frag_grenade',
  'stun_grenade',
]);
const MATCH_MODES = new Set<GameMode>(['tdm', 'ffa', 'bomb']);
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class PlayerInputError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'PlayerInputError';
  }
}

export interface CreatePlayerInput {
  callsign: string;
  preferredCharacter: string;
  preferredTactical: string;
}

export interface UpdatePlayerLoadoutInput {
  callsign?: string;
  preferredCharacter?: string;
  preferredTactical?: string;
}

export interface CareerStats {
  kills: number;
  deaths: number;
  wins: number;
  matchesPlayed: number;
  bombPlants: number;
  bombDefuses: number;
}

export interface RecentMatch {
  matchId: string;
  mode: GameMode;
  mapId: string;
  winner: string | null;
  playedAt: string;
  kills: number;
  deaths: number;
  won: boolean;
  bombPlants: number;
  bombDefuses: number;
}

export interface PlayerProfile {
  playerId: string;
  callsign: string;
  preferredCharacter: CharacterId;
  preferredTactical: TacticalEquipmentId;
  createdAt: string;
  updatedAt: string;
  stats: CareerStats;
  recentMatches: RecentMatch[];
}

export interface CreatedPlayer {
  playerId: string;
  token: string;
  callsign: string;
  preferredCharacter: CharacterId;
  preferredTactical: TacticalEquipmentId;
  stats: CareerStats;
}

export interface LeaderboardEntry {
  playerId: string;
  callsign: string;
  kills: number;
  deaths: number;
  wins: number;
  matchesPlayed: number;
}

export interface CompletedMatchPlayer {
  playerId: string;
  callsign: string;
  characterId: CharacterId;
  tacticalId: TacticalEquipmentId | null;
  kills: number;
  deaths: number;
  won: boolean;
  bombPlants: number;
  bombDefuses: number;
}

export interface CompletedMatchSnapshot {
  matchId: string;
  mode: GameMode;
  mapId: string;
  winner: string | null;
  playedAt?: string;
  players: CompletedMatchPlayer[];
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function sanitizeCallsign(value: unknown): string {
  if (typeof value !== 'string') {
    throw new PlayerInputError('Callsign is required.');
  }
  const callsign = value.replace(/[\u0000-\u001f\u007f]/g, '').trim().replace(/\s+/g, ' ');
  if (!callsign || callsign.length > 20) {
    throw new PlayerInputError('Callsign must be between 1 and 20 characters.');
  }
  return callsign;
}

function validateCharacter(value: unknown): CharacterId {
  if (typeof value !== 'string' || !CHARACTER_IDS.has(value as CharacterId)) {
    throw new PlayerInputError('Preferred character is invalid.');
  }
  return value as CharacterId;
}

function validateTactical(value: unknown): TacticalEquipmentId {
  if (typeof value !== 'string' || !TACTICAL_IDS.has(value as TacticalEquipmentId)) {
    throw new PlayerInputError('Preferred tactical equipment is invalid.');
  }
  return value as TacticalEquipmentId;
}

function numberValue(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function mapCareerStats(row: Record<string, unknown>): CareerStats {
  return {
    kills: numberValue(row.kills),
    deaths: numberValue(row.deaths),
    wins: numberValue(row.wins),
    matchesPlayed: numberValue(row.matchesPlayed),
    bombPlants: numberValue(row.bombPlants),
    bombDefuses: numberValue(row.bombDefuses),
  };
}

function mapRecentMatch(row: Record<string, unknown>): RecentMatch {
  return {
    matchId: stringValue(row.matchId),
    mode: stringValue(row.mode) as GameMode,
    mapId: stringValue(row.mapId),
    winner: typeof row.winner === 'string' ? row.winner : null,
    playedAt: row.playedAt instanceof Date ? row.playedAt.toISOString() : stringValue(row.playedAt),
    kills: numberValue(row.kills),
    deaths: numberValue(row.deaths),
    won: row.won === true,
    bombPlants: numberValue(row.bombPlants),
    bombDefuses: numberValue(row.bombDefuses),
  };
}

function requireInteger(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid completed match ${label}.`);
  }
  return value;
}

export class PlayerRepository {
  public constructor(private readonly executor: QueryExecutor) {}

  public async createPlayer(input: CreatePlayerInput): Promise<CreatedPlayer> {
    const callsign = sanitizeCallsign(input.callsign);
    const preferredCharacter = validateCharacter(input.preferredCharacter);
    const preferredTactical = validateTactical(input.preferredTactical);
    const playerId = randomUUID();
    const token = randomBytes(32).toString('hex');

    const rows = await this.executor.query(
      `WITH inserted_player AS (
         INSERT INTO players (
           id, token_hash, callsign, preferred_character, preferred_tactical
         )
         VALUES ($1::uuid, $2, $3, $4, $5)
         RETURNING id
       ),
       inserted_stats AS (
         INSERT INTO player_stats (player_id)
         SELECT id FROM inserted_player
         RETURNING player_id
       )
       SELECT player_id::text AS "playerId" FROM inserted_stats`,
      [playerId, hashToken(token), callsign, preferredCharacter, preferredTactical]
    );
    if (rows.length === 0) {
      throw new Error('Player identity could not be created.');
    }

    return {
      playerId,
      token,
      callsign,
      preferredCharacter,
      preferredTactical,
      stats: { kills: 0, deaths: 0, wins: 0, matchesPlayed: 0, bombPlants: 0, bombDefuses: 0 },
    };
  }

  public async getPlayerByToken(token: string): Promise<PlayerProfile | null> {
    if (!/^[0-9a-f]{64}$/i.test(token)) return null;
    const tokenHash = hashToken(token);
    const rows = await this.executor.query(
      `SELECT
         p.id::text AS "playerId",
         p.callsign,
         p.preferred_character AS "preferredCharacter",
         p.preferred_tactical AS "preferredTactical",
         p.created_at AS "createdAt",
         p.updated_at AS "updatedAt",
         s.kills,
         s.deaths,
         s.wins,
         s.matches_played AS "matchesPlayed",
         s.bomb_plants AS "bombPlants",
         s.bomb_defuses AS "bombDefuses"
       FROM players p
       JOIN player_stats s ON s.player_id = p.id
       WHERE p.token_hash = $1`,
      [tokenHash]
    );
    const row = rows[0];
    if (!row) return null;

    const recentRows = await this.executor.query(
      `SELECT
         m.id::text AS "matchId",
         m.mode,
         m.map_id AS "mapId",
         m.winner,
         m.played_at AS "playedAt",
         mp.kills,
         mp.deaths,
         mp.won,
         mp.bomb_plants AS "bombPlants",
         mp.bomb_defuses AS "bombDefuses"
       FROM match_players mp
       JOIN matches m ON m.id = mp.match_id
       WHERE mp.player_id = $1::uuid
       ORDER BY m.played_at DESC
       LIMIT 10`,
      [stringValue(row.playerId)]
    );

    return {
      playerId: stringValue(row.playerId),
      callsign: stringValue(row.callsign),
      preferredCharacter: stringValue(row.preferredCharacter) as CharacterId,
      preferredTactical: stringValue(row.preferredTactical) as TacticalEquipmentId,
      createdAt:
        row.createdAt instanceof Date ? row.createdAt.toISOString() : stringValue(row.createdAt),
      updatedAt:
        row.updatedAt instanceof Date ? row.updatedAt.toISOString() : stringValue(row.updatedAt),
      stats: mapCareerStats(row),
      recentMatches: recentRows.map(mapRecentMatch),
    };
  }

  public async updatePlayerLoadout(
    token: string,
    input: UpdatePlayerLoadoutInput
  ): Promise<Pick<PlayerProfile, 'playerId' | 'callsign' | 'preferredCharacter' | 'preferredTactical'> | null> {
    if (!/^[0-9a-f]{64}$/i.test(token)) return null;
    const callsign = input.callsign === undefined ? null : sanitizeCallsign(input.callsign);
    const preferredCharacter =
      input.preferredCharacter === undefined ? null : validateCharacter(input.preferredCharacter);
    const preferredTactical =
      input.preferredTactical === undefined ? null : validateTactical(input.preferredTactical);
    if (callsign === null && preferredCharacter === null && preferredTactical === null) {
      throw new PlayerInputError('Provide at least one profile field to update.');
    }

    const rows = await this.executor.query(
      `UPDATE players
       SET callsign = COALESCE($2, callsign),
           preferred_character = COALESCE($3, preferred_character),
           preferred_tactical = COALESCE($4, preferred_tactical),
           updated_at = NOW()
       WHERE token_hash = $1
       RETURNING id::text AS "playerId", callsign,
         preferred_character AS "preferredCharacter",
         preferred_tactical AS "preferredTactical"`,
      [hashToken(token), callsign, preferredCharacter, preferredTactical]
    );
    const row = rows[0];
    if (!row) return null;
    return {
      playerId: stringValue(row.playerId),
      callsign: stringValue(row.callsign),
      preferredCharacter: stringValue(row.preferredCharacter) as CharacterId,
      preferredTactical: stringValue(row.preferredTactical) as TacticalEquipmentId,
    };
  }

  public async getLeaderboard(options: { limit?: number } = {}): Promise<LeaderboardEntry[]> {
    const requestedLimit = options.limit ?? 25;
    const limit = Number.isFinite(requestedLimit)
      ? Math.max(1, Math.min(100, Math.floor(requestedLimit)))
      : 25;
    const rows = await this.executor.query(
      `SELECT
         p.id::text AS "playerId",
         p.callsign,
         s.kills,
         s.deaths,
         s.wins,
         s.matches_played AS "matchesPlayed"
       FROM player_stats s
       JOIN players p ON p.id = s.player_id
       ORDER BY s.wins DESC, s.kills DESC, s.deaths ASC
       LIMIT $1`,
      [limit]
    );
    return rows.map((row) => ({
      playerId: stringValue(row.playerId),
      callsign: stringValue(row.callsign),
      kills: numberValue(row.kills),
      deaths: numberValue(row.deaths),
      wins: numberValue(row.wins),
      matchesPlayed: numberValue(row.matchesPlayed),
    }));
  }

  public async recordCompletedMatch(snapshot: CompletedMatchSnapshot): Promise<boolean> {
    if (!UUID_PATTERN.test(snapshot.matchId)) throw new Error('Invalid completed match ID.');
    if (!MATCH_MODES.has(snapshot.mode)) throw new Error('Invalid completed match mode.');
    if (!snapshot.mapId.trim()) throw new Error('Invalid completed match map.');

    const players = new Map<string, CompletedMatchPlayer>();
    for (const player of snapshot.players) {
      if (!UUID_PATTERN.test(player.playerId)) throw new Error('Invalid completed match player ID.');
      const characterId = validateCharacter(player.characterId);
      const tacticalId =
        player.tacticalId === null ? null : validateTactical(player.tacticalId);
      const cleanPlayer: CompletedMatchPlayer = {
        ...player,
        callsign: sanitizeCallsign(player.callsign),
        characterId,
        tacticalId,
        kills: requireInteger(player.kills, 'kills'),
        deaths: requireInteger(player.deaths, 'deaths'),
        bombPlants: requireInteger(player.bombPlants, 'bomb plants'),
        bombDefuses: requireInteger(player.bombDefuses, 'bomb defuses'),
      };
      const existing = players.get(cleanPlayer.playerId);
      if (!existing) {
        players.set(cleanPlayer.playerId, cleanPlayer);
      } else {
        players.set(cleanPlayer.playerId, {
          ...cleanPlayer,
          kills: existing.kills + cleanPlayer.kills,
          deaths: existing.deaths + cleanPlayer.deaths,
          bombPlants: existing.bombPlants + cleanPlayer.bombPlants,
          bombDefuses: existing.bombDefuses + cleanPlayer.bombDefuses,
          won: existing.won || cleanPlayer.won,
        });
      }
    }
    if (players.size === 0) return false;

    const matchPlayers = [...players.values()];
    const rows = await this.executor.query(
      `WITH inserted_match AS (
         INSERT INTO matches (id, mode, map_id, winner, played_at)
         VALUES ($1::uuid, $2, $3, $4, COALESCE($5::timestamptz, NOW()))
         ON CONFLICT (id) DO NOTHING
         RETURNING id
       ),
       inserted_players AS (
         INSERT INTO match_players (
           match_id, player_id, callsign, character_id, tactical_id,
           kills, deaths, won, bomb_plants, bomb_defuses
         )
         SELECT
           inserted_match.id,
           player.player_id::uuid,
           player.callsign,
           player.character_id,
           player.tactical_id,
           player.kills,
           player.deaths,
           player.won,
           player.bomb_plants,
           player.bomb_defuses
         FROM inserted_match
         CROSS JOIN jsonb_to_recordset($6::jsonb) AS player(
           player_id text,
           callsign text,
           character_id text,
           tactical_id text,
           kills int,
           deaths int,
           won boolean,
           bomb_plants int,
           bomb_defuses int
         )
         RETURNING player_id, kills, deaths, won, bomb_plants, bomb_defuses
       ),
       updated_stats AS (
         UPDATE player_stats AS stats
         SET kills = stats.kills + inserted_players.kills,
             deaths = stats.deaths + inserted_players.deaths,
             wins = stats.wins + CASE WHEN inserted_players.won THEN 1 ELSE 0 END,
             matches_played = stats.matches_played + 1,
             bomb_plants = stats.bomb_plants + inserted_players.bomb_plants,
             bomb_defuses = stats.bomb_defuses + inserted_players.bomb_defuses,
             updated_at = NOW()
         FROM inserted_players
         WHERE stats.player_id = inserted_players.player_id
         RETURNING stats.player_id
       )
       SELECT EXISTS (SELECT 1 FROM inserted_match) AS recorded`,
      [
        snapshot.matchId,
        snapshot.mode,
        snapshot.mapId.trim(),
        snapshot.winner,
        snapshot.playedAt ?? null,
        JSON.stringify(
          matchPlayers.map((player) => ({
            player_id: player.playerId,
            callsign: player.callsign,
            character_id: player.characterId,
            tactical_id: player.tacticalId,
            kills: player.kills,
            deaths: player.deaths,
            won: player.won,
            bomb_plants: player.bombPlants,
            bomb_defuses: player.bombDefuses,
          }))
        ),
      ]
    );
    return rows[0]?.recorded === true;
  }
}

let defaultRepository: PlayerRepository | null = null;
let defaultExecutor: QueryExecutor | null = null;

export function getConfiguredPlayerRepository(): PlayerRepository | null {
  const executor = getConfiguredQueryExecutor();
  if (!executor) {
    defaultExecutor = null;
    defaultRepository = null;
    return null;
  }
  if (executor !== defaultExecutor || !defaultRepository) {
    defaultExecutor = executor;
    defaultRepository = new PlayerRepository(executor);
  }
  return defaultRepository;
}
