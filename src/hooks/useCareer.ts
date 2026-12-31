import { useEffect, useReducer, useRef, useState } from 'react';
import type { GameSettings } from '../game/types';
import {
  ensurePlayerIdentity,
  fetchCareerProfile,
  fetchLeaderboard,
  type CareerProfile,
  type LeaderboardEntry,
} from '../network/statsApi';

export function useCareer(open: boolean, settings: GameSettings) {
  const [profile, setProfile] = useState<CareerProfile | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string>();
  const [refreshId, refresh] = useReducer((id: number) => id + 1, 0);

  // Read the latest loadout on open or manual refresh without triggering a new request.
  const latestSettings = useRef(settings);
  useEffect(() => {
    latestSettings.current = settings;
  }, [settings]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    async function load() {
      setLoading(true);
      setNotice(undefined);
      const { callsign, selectedCharacterId, tacticalEquipmentId } = latestSettings.current;
      const identity = await ensurePlayerIdentity({
        callsign,
        preferredCharacter: selectedCharacterId,
        preferredTactical: tacticalEquipmentId ?? 'smoke_grenade',
      });
      if (cancelled) return;

      const [nextProfile, entries] = await Promise.all([
        identity ? fetchCareerProfile(identity.token) : null,
        fetchLeaderboard(25),
      ]);
      if (cancelled) return;

      setProfile(nextProfile);
      setLeaderboard(entries ?? []);
      if (!nextProfile) {
        setNotice(
          identity
            ? 'Online career data is unavailable. Showing local progression fallback.'
            : 'Career service unavailable or offline. Showing local progression fallback.'
        );
      }
      setLoading(false);
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [open, refreshId]);

  return { profile, leaderboard, loading, notice, refresh };
}
