CREATE TABLE IF NOT EXISTS players (
  id UUID PRIMARY KEY,
  token_hash TEXT UNIQUE NOT NULL,
  callsign TEXT NOT NULL,
  preferred_character TEXT NOT NULL CHECK (
    preferred_character IN ('assault', 'vanguard', 'breacher', 'marksman')
  ),
  preferred_tactical TEXT NOT NULL CHECK (
    preferred_tactical IN ('smoke_grenade', 'flashbang', 'frag_grenade', 'stun_grenade')
  ),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS player_stats (
  player_id UUID PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  kills INT NOT NULL DEFAULT 0,
  deaths INT NOT NULL DEFAULT 0,
  wins INT NOT NULL DEFAULT 0,
  matches_played INT NOT NULL DEFAULT 0,
  bomb_plants INT NOT NULL DEFAULT 0,
  bomb_defuses INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS matches (
  id UUID PRIMARY KEY,
  mode TEXT NOT NULL CHECK (mode IN ('tdm', 'ffa', 'bomb')),
  map_id TEXT NOT NULL,
  winner TEXT,
  played_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS match_players (
  match_id UUID NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  player_id UUID NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  callsign TEXT NOT NULL,
  character_id TEXT NOT NULL CHECK (
    character_id IN ('assault', 'vanguard', 'breacher', 'marksman')
  ),
  tactical_id TEXT CHECK (
    tactical_id IS NULL OR tactical_id IN ('smoke_grenade', 'flashbang', 'frag_grenade', 'stun_grenade')
  ),
  kills INT NOT NULL DEFAULT 0,
  deaths INT NOT NULL DEFAULT 0,
  won BOOLEAN NOT NULL DEFAULT FALSE,
  bomb_plants INT NOT NULL DEFAULT 0,
  bomb_defuses INT NOT NULL DEFAULT 0,
  PRIMARY KEY (match_id, player_id)
);

CREATE INDEX IF NOT EXISTS player_stats_leaderboard_idx
  ON player_stats (wins DESC, kills DESC, deaths ASC);

CREATE INDEX IF NOT EXISTS matches_played_at_idx
  ON matches (played_at DESC);

CREATE INDEX IF NOT EXISTS match_players_player_match_idx
  ON match_players (player_id, match_id);
