export const PLAYER_MAX_HEALTH = 100;
export const PLAYER_SPAWN_PROTECTION_SEC = 1.5;
export const LOW_HEALTH_THRESHOLD = 25;
export const LOW_HEALTH_HEARTBEAT_INTERVAL_SEC = 1.0;

export const KILLSTREAK_THRESHOLDS = {
  uav: 3,
  airstrike: 5,
  overdrive: 7,
} as const;

export const UAV_DURATION_SEC = 20;
export const UAV_PULSE_INTERVAL_SEC = 2.0;
export const OVERDRIVE_DURATION_SEC = 15;
export const OVERDRIVE_SPEED_MULTIPLIER = 1.25;
export const OVERDRIVE_RELOAD_SPEED_MULTIPLIER = 1.35;
export const OVERDRIVE_REGEN_PER_SEC = 12;

export const RADAR_RANGE_METERS = 32;
export const PROXIMITY_REVEAL_METERS = 12;

export const BARRAGE_BLAST_RADIUS_METERS = 8.5;
export const BARRAGE_DAMAGE = 130;
export const FRAG_GRENADE_DAMAGE = 145;
export const FLASHBANG_BLIND_DECAY_PER_SEC = 0.42;

export const KILL_BASE_POINTS = 100;
export const KILL_HEADSHOT_BONUS = 50;
export const KILL_STREAK_MIN_COUNT = 2;
export const KILL_STREAK_BONUS = 25;
export const MATCH_WIN_XP_BONUS = 150;
export const MATCH_LOSS_XP_BONUS = 75;

export const MOVE_SEND_INTERVAL_MS = 50;
export const HUD_EMIT_INTERVAL_MS = 33;
export const KILLFEED_RETENTION_MS = 4500;
export const KILLSTREAK_BANNER_DURATION_MS = 4500;
export const DAMAGE_INDICATOR_DURATION_MS = 950;
export const SCORE_POPUP_DURATION_MS = 1450;
export const ENGINE_INIT_FALLBACK_MS = 1800;
