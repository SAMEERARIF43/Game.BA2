import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  Compass,
  Crosshair,
  Eye,
  Maximize2,
  Play,
  Settings,
  Shield,
  Sparkles,
  Swords,
  UserCheck,
  Users,
  Trophy,
} from 'lucide-react';
import {
  GAME_MODE_IDS,
  GAME_MODE_META,
  GameMode,
  normalizeGameMode,
  quickMatchLimit,
} from '../game/gameModeRules';
import {
  CHARACTERS,
  CHARACTER_IDS,
  CharacterId,
  GUN_IDS,
  GameSettings,
  GunId,
  KNIFE_CHARMS,
  KNIFE_CHARM_IDS,
  KnifeCharmId,
  TACTICAL_EQUIPMENT,
  TACTICAL_EQUIPMENT_IDS,
  TacticalEquipmentId,
  WEAPONS,
} from '../game/types';
import { ONLINE_COMBAT, onlineEquipment } from '../multiplayer/types';
import { normalizeTacticalEquipmentId } from '../game/loadoutRules';
import {
  MAP_CATALOG_LIST as MAP_LIST,
  MAP_CATALOG_REGISTRY as MAP_REGISTRY,
} from '../maps/mapCatalog';
import { MapPreview, MapPreviewMode, MapViewModeToggle } from './MapPreview';
import { TacticalEquipmentPreview, WeaponPreview } from './WeaponPreview';
import { MapId } from '../maps/types';
import { getRankSummary } from '../settings/progressionStorage';
import { DEFAULT_KEYBINDINGS, formatKeyCode } from '../settings/keybindings';
import { toggleFullscreen } from '../utils/fullscreen';
import { SettingsPanel } from './SettingsPanel';
import { CareerPanel } from './CareerPanel';
import {
  ensurePlayerIdentity,
  fetchCareerProfile,
  fetchLeaderboard,
  type CareerProfile,
  type LeaderboardEntry,
} from '../network/statsApi';
import { loadPlayerIdentity } from '../storage/playerIdentityStorage';
import { loadProgression } from '../settings/progressionStorage';

interface MainMenuProps {
  selectedMapId: MapId;
  selectedCharacterId: CharacterId;
  selectedGunId: GunId;
  knifeCharmId: KnifeCharmId;
  tacticalEquipmentId?: TacticalEquipmentId;
  settings: GameSettings;
  xp: number;
  onSelectCharacter: (id: CharacterId, equipSignatureGun?: boolean) => void;
  onSelectGun: (id: GunId) => void;
  onSelectKnifeCharm: (id: KnifeCharmId) => void;
  onSelectTacticalEquipment?: (id: TacticalEquipmentId) => void;
  onPreviewMap?: (id: MapId) => void;
  onPreviewShowcase?: (focus: 'gun' | 'knife', offsetX?: number) => void;
  onPlayOfflineTdm: () => void;
  onOpenCustomMatch: () => void;
  onOpenMapSelect: () => void;
  onUpdateSettings: (next: GameSettings) => void;
  onResetSettings?: () => void;
}

type MenuTab = 'play' | 'loadout' | 'career' | 'maps' | 'settings' | 'howto';

export const MainMenu: React.FC<MainMenuProps> = ({
  selectedMapId,
  selectedCharacterId,
  selectedGunId,
  knifeCharmId,
  tacticalEquipmentId,
  settings,
  xp,
  onSelectCharacter,
  onSelectGun,
  onSelectKnifeCharm,
  onSelectTacticalEquipment,
  onPreviewMap,
  onPreviewShowcase,
  onPlayOfflineTdm,
  onOpenCustomMatch,
  onOpenMapSelect,
  onUpdateSettings,
  onResetSettings,
}) => {
  const [activeTab, setActiveTab] = useState<MenuTab>('play');
  const [showcaseFocus, setShowcaseFocus] = useState<'gun' | 'knife'>('gun');
  const [mapViewMode, setMapViewMode] = useState<MapPreviewMode>('scenic');
  const [hoveredTacticalId, setHoveredTacticalId] = useState<TacticalEquipmentId | null>(null);
  const [careerProfile, setCareerProfile] = useState<CareerProfile | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [careerLoading, setCareerLoading] = useState(false);
  const [careerFallback, setCareerFallback] = useState(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code === 'Escape' && activeTab !== 'play') {
        event.preventDefault();
        setActiveTab('play');
        return;
      }
      if (
        activeTab === 'play' &&
        (event.code === 'Enter' || event.code === 'Space') &&
        !event.repeat &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey
      ) {
        const target = event.target as HTMLElement | null;
        const tag = target?.tagName;
        if (
          tag === 'INPUT' ||
          tag === 'TEXTAREA' ||
          tag === 'SELECT' ||
          tag === 'BUTTON' ||
          tag === 'A' ||
          target?.isContentEditable
        ) {
          return;
        }
        event.preventDefault();
        onPlayOfflineTdm();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeTab, onPlayOfflineTdm]);

  useEffect(() => {
    if (!onPreviewShowcase) return;
    if (activeTab === 'loadout') {
      onPreviewShowcase(showcaseFocus, 0.36);
    } else if (activeTab === 'play') {
      onPreviewShowcase(showcaseFocus, 0);
    } else {
      onPreviewShowcase('gun', 0.44);
    }
  }, [activeTab, showcaseFocus, onPreviewShowcase]);

  const selectedMap = MAP_REGISTRY[selectedMapId];
  const selectedCharacter = CHARACTERS[selectedCharacterId];
  const selectedGun = WEAPONS[selectedGunId];
  const selectedCharm = KNIFE_CHARMS[knifeCharmId];
  const activeTacticalId = normalizeTacticalEquipmentId(
    tacticalEquipmentId ?? settings.tacticalEquipmentId
  );
  const selectedTactical = TACTICAL_EQUIPMENT[activeTacticalId];
  const onlineTactical = TACTICAL_EQUIPMENT[onlineEquipment(activeTacticalId)];
  const onlineGear = ONLINE_COMBAT.equipment.map(id => TACTICAL_EQUIPMENT[id].shortName).join(' and ');
  const inspectedTactical = TACTICAL_EQUIPMENT[hoveredTacticalId ?? activeTacticalId];
  const kb = settings.keybindings ?? DEFAULT_KEYBINDINGS;
  const handleSelectTactical = (id: TacticalEquipmentId) => {
    if (onSelectTacticalEquipment) {
      onSelectTacticalEquipment(id);
    } else {
      onUpdateSettings({
        ...settings,
        tacticalEquipmentId: id,
      });
    }
  };
  const selectedMode: GameMode = normalizeGameMode(settings.selectedGameMode, 'tdm');
  const selectedModeMeta = GAME_MODE_META[selectedMode];
  const limit = quickMatchLimit(selectedMode, settings.killLimit);
  const rank = getRankSummary(xp);
  const [careerNotice, setCareerNotice] = useState<string | undefined>(undefined);

  const refreshCareer = useCallback(async () => {
    if (careerLoading) return;
    setCareerLoading(true);
    setCareerNotice(undefined);
    let identity = loadPlayerIdentity();
    if (!identity) {
      identity = await ensurePlayerIdentity({
        callsign: settings.callsign,
        preferredCharacter: settings.selectedCharacterId,
        preferredTactical: settings.tacticalEquipmentId ?? 'smoke_grenade',
      });
    }

    const [profile, leaderboardEntries] = await Promise.all([
      identity ? fetchCareerProfile(identity.token) : Promise.resolve(null),
      fetchLeaderboard(25),
    ]);
    setCareerProfile(profile);
    setLeaderboard(Array.isArray(leaderboardEntries) ? leaderboardEntries : []);
    if (!profile) {
      setCareerFallback(true);
      setCareerNotice(
        identity
          ? 'Online career data is unavailable. Showing local progression fallback.'
          : 'Career service unavailable or offline. Showing local progression fallback.'
      );
    } else {
      setCareerFallback(false);
    }
    setCareerLoading(false);
  }, [careerLoading, settings.callsign, settings.selectedCharacterId, settings.tacticalEquipmentId]);

  useEffect(() => {
    if (activeTab === 'career') {
      void refreshCareer();
    }
  }, [activeTab, refreshCareer]);

  const navItems: Array<{ id: MenuTab; label: string; icon: React.ReactNode }> = [
    { id: 'play', label: 'PLAY', icon: <Play className="h-3.5 w-3.5" /> },
    { id: 'loadout', label: 'LOADOUT', icon: <Swords className="h-3.5 w-3.5" /> },
    { id: 'career', label: 'CAREER', icon: <Trophy className="h-3.5 w-3.5" /> },
    { id: 'maps', label: 'MAPS', icon: <Compass className="h-3.5 w-3.5" /> },
    { id: 'settings', label: 'SETTINGS', icon: <Settings className="h-3.5 w-3.5" /> },
    { id: 'howto', label: 'CONTROLS', icon: <BookOpen className="h-3.5 w-3.5" /> },
  ];

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-20 flex flex-col overflow-hidden"
      style={{
        background:
          activeTab === 'play'
            ? 'radial-gradient(circle at 50% 48%, rgba(6,10,16,0.06) 18%, rgba(6,10,16,0.48) 70%, rgba(5,8,13,0.84) 100%)'
            : 'linear-gradient(90deg, rgba(6,10,16,0.82) 0%, rgba(6,10,16,0.48) 56%, rgba(6,10,16,0.28) 100%)',
      }}
    >
      {/* Deadshot-Inspired Top Bar Navigation */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 border-b border-white/12 bg-[#070b11]/94 px-3.5 py-2 sm:h-14 sm:flex-nowrap sm:px-6 sm:py-0">
        <div className="flex shrink-0 items-center gap-2.5 sm:min-w-0 sm:gap-3">
          <div className="grid h-8 w-8 shrink-0 place-items-center border border-amber-400/50 bg-amber-500/15 text-amber-400">
            <Crosshair className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="whitespace-nowrap font-display text-[15px] font-bold tracking-tight text-white sm:text-xl">
              STRIKE FORCE
            </div>
            <div className="hidden truncate font-mono-tabular text-[10px] tracking-wider text-slate-400 sm:block">
              {selectedModeMeta.shortLabel} · {selectedMap.name.toUpperCase()}
            </div>
          </div>
        </div>

        <nav className="order-3 mt-2 flex w-full flex-wrap items-center justify-center gap-x-1 gap-y-1 overflow-visible border-t border-white/10 pt-1.5 sm:order-none sm:mt-0 sm:h-full sm:w-auto sm:flex-nowrap sm:justify-start sm:gap-2 sm:border-t-0 sm:pt-0" aria-label="Main Menu Navigation">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => setActiveTab(item.id)}
                className={`relative flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap px-2.5 py-1.5 font-display text-xs font-bold tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 sm:h-full sm:px-4 sm:py-0 ${
                  active
                    ? 'text-amber-400'
                    : 'text-slate-300 hover:bg-white/[0.04] hover:text-white'
                }`}
              >
                {item.icon}
                <span>{item.label}</span>
                {active && (
                  <span className="absolute inset-x-1 bottom-0 h-0.5 bg-amber-400" />
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex shrink-0 items-center gap-2.5">
          <div className="hidden items-center gap-2.5 border border-white/12 bg-black/45 px-3 py-1.5 md:flex">
            <Shield className="h-3.5 w-3.5 text-amber-400" />
            <div className="font-mono-tabular text-[11px]">
              <span className="font-semibold text-white">LV {rank.level}</span>{' '}
              <span className="text-slate-400">{rank.title}</span>
            </div>
            <div className="h-1.5 w-14 bg-white/10">
              <div
                className="h-full bg-amber-400"
                style={{ width: `${rank.progressPct}%` }}
              />
            </div>
          </div>
          <button
            type="button"
            aria-label="Toggle fullscreen"
            title="Fullscreen (F)"
            onClick={() => {
              void toggleFullscreen();
            }}
            className="grid h-8 w-8 cursor-pointer place-items-center border border-white/15 bg-white/[0.04] text-slate-300 transition-colors hover:border-amber-400/60 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Main Content Stage */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-3 pb-6 sm:p-5 lg:p-6">
        {activeTab === 'play' && (
          <div className="flex min-h-0 flex-1 flex-col justify-between gap-3 sm:gap-4">
            {/* Upper Side Panels Leaving Center Stage Open for the Live 3D Operator */}
            <div className="min-h-0 flex-1 overflow-y-auto pr-0.5 lg:overflow-visible lg:pr-0">
              <div className="flex flex-col justify-between gap-3 sm:gap-4 lg:flex-row lg:items-start">
              {/* Top-Left: Operator Identity, Current Theater & Build 12 Roster Summary */}
              <div className="flex w-full flex-col gap-3 lg:w-76">
                <section className="border border-white/15 bg-[#0b1017]/92 p-3.5">
                  <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2">
                    <span className="font-mono-tabular text-[10px] font-semibold tracking-widest text-slate-400">
                      OPERATOR PROFILE
                    </span>
                    <span className="font-mono-tabular text-[10px] text-amber-400">
                      {rank.xp.toLocaleString()} XP
                    </span>
                  </div>
                  <div className="mt-2.5">
                    <label htmlFor="menu-callsign" className="sr-only">
                      Operator Callsign
                    </label>
                    <input
                      id="menu-callsign"
                      type="text"
                      maxLength={20}
                      value={settings.callsign}
                      onChange={(e) =>
                        onUpdateSettings({
                          ...settings,
                          callsign: e.target.value,
                        })
                      }
                      onBlur={(e) => {
                        const trimmed = e.target.value.trim();
                        if (!trimmed) {
                          onUpdateSettings({
                            ...settings,
                            callsign: 'Operator-101',
                          });
                        }
                      }}
                      className="w-full border border-white/12 bg-black/45 px-2.5 py-1.5 font-display text-sm font-bold text-white transition-colors focus:border-amber-400 focus:outline-none"
                    />
                  </div>
                  <div className="mt-2.5 flex items-center justify-between text-xs">
                    <span className="text-slate-400">Theater</span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('maps')}
                      className="cursor-pointer font-display font-semibold text-amber-300 transition-colors hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                    >
                      {selectedMap.name} →
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('maps')}
                    aria-label={`Change map from ${selectedMap.name}`}
                    className="group mt-1.5 block w-full cursor-pointer overflow-hidden border border-white/12 bg-black/40 text-left transition-colors hover:border-amber-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    <div className="relative">
                      <MapPreview
                        mapId={selectedMapId}
                        variant="banner"
                        viewMode="scenic"
                        showCornerBlueprint={false}
                        className="h-14 w-full border-0"
                      />
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2 py-1 font-mono-tabular text-[9px]">
                        <span className="font-semibold text-white">{selectedMap.environmentLabel}</span>
                        <span className="text-amber-300">{selectedMap.engagementRange}</span>
                      </div>
                    </div>
                  </button>
                  <div className="mt-1 flex items-center justify-between font-mono-tabular text-[11px] text-slate-400">
                    <span>Rules</span>
                    <span className="text-slate-200">
                      {selectedMode === 'ffa'
                        ? `${Math.min(12, Math.max(2, settings.botsPerTeam * 2))} Combatants · ${limit} Kills`
                        : selectedMode === 'bomb'
                          ? `${settings.botsPerTeam}v${settings.botsPerTeam} · First to ${limit} Rnds`
                          : `${settings.botsPerTeam}v${settings.botsPerTeam} · ${settings.killLimit} Kills`}
                    </span>
                  </div>

                  {/* Game Mode Selector */}
                  <div className="mt-3 border-t border-white/10 pt-2.5">
                    <div className="flex items-center justify-between font-mono-tabular text-[10px]">
                      <span className="font-semibold tracking-widest text-slate-400">GAME MODE</span>
                      <span className="text-amber-300">{selectedMode === 'tdm' ? `First to ${limit} Kills` : selectedModeMeta.targetLabel}</span>
                    </div>
                    <div className="mt-1.5 grid grid-cols-3 gap-1">
                      {GAME_MODE_IDS.map((modeId) => {
                        const meta = GAME_MODE_META[modeId];
                        const active = selectedMode === modeId;
                        return (
                          <button
                            key={modeId}
                            type="button"
                            aria-pressed={active}
                            onClick={() =>
                              onUpdateSettings({
                                ...settings,
                                selectedGameMode: modeId,
                              })
                            }
                            className={`cursor-pointer border px-2 py-1.5 font-mono-tabular text-[10px] font-bold tracking-wider transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                              active
                                ? 'border-amber-400 bg-amber-400/20 text-amber-200'
                                : 'border-white/12 bg-black/40 text-slate-300 hover:border-white/30 hover:text-white'
                            }`}
                          >
                            {meta.shortLabel}
                          </button>
                        );
                      })}
                    </div>
                    <p className="mt-1.5 text-[10px] leading-snug text-slate-400">
                      {selectedMode === 'tdm' ? `First team to ${limit} eliminations wins.` : selectedModeMeta.tagline}
                    </p>
                  </div>
                </section>

                {/* Compact Patch Notes / Updates Panel */}
                <section className="hidden border border-white/12 bg-[#0b1017]/90 p-3.5 lg:block">
                  <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
                    <span className="font-mono-tabular text-[10px] font-bold tracking-widest text-amber-400">
                      LATEST UPDATE
                    </span>
                    <span className="font-mono-tabular text-[10px] text-slate-500">
                      BUILD 12
                    </span>
                  </div>
                  <ul className="mt-2 space-y-1.5 text-[11px] leading-snug text-slate-300">
                    <li className="flex items-start gap-2">
                      <span className="mt-1 h-1 w-1 shrink-0 bg-amber-400" />
                      <span>4 distinct operator archetypes with signature gun pairings.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1 h-1 w-1 shrink-0 bg-sky-400" />
                      <span>AK-47 red dot optic, K-Bar knife & 3D weapon charms.</span>
                    </li>
                    <li className="flex items-start gap-2">
                      <span className="mt-1 h-1 w-1 shrink-0 bg-emerald-400" />
                      <span>Online gear · {onlineGear}{!ONLINE_COMBAT.killstreaks && ' · No killstreaks'}</span>
                    </li>
                  </ul>
                </section>
              </div>

              {/* Top-Right: 4-Character Quick Selector + Active Loadout Shortcut */}
              <div className="flex w-full flex-col gap-3 lg:w-80">
                <section className="border border-white/15 bg-[#0b1017]/92 p-3.5">
                  <div className="flex items-center justify-between border-b border-white/10 pb-2">
                    <span className="inline-flex items-center gap-1.5 font-mono-tabular text-[10px] font-semibold tracking-widest text-slate-400">
                      <UserCheck className="h-3 w-3 text-amber-400" />
                      SELECT OPERATOR
                    </span>
                    <span className="font-mono-tabular text-[10px] font-semibold text-amber-300">
                      {selectedCharacter.role.toUpperCase()}
                    </span>
                  </div>

                  {/* 4 Character Archetype Quick Grid */}
                  <div className="mt-2.5 grid grid-cols-2 gap-1.5">
                    {CHARACTER_IDS.map((charId) => {
                      const charCfg = CHARACTERS[charId];
                      const sigGun = WEAPONS[charCfg.signatureGunId];
                      const active = selectedCharacterId === charId;
                      return (
                        <button
                          key={charId}
                          type="button"
                          aria-pressed={active}
                          onClick={() => {
                            setShowcaseFocus('gun');
                            onSelectCharacter(charId, true);
                          }}
                          className={`min-w-0 cursor-pointer border px-2.5 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                            active
                              ? 'border-amber-400/90 bg-amber-400/14'
                              : 'border-white/12 bg-black/45 hover:border-white/30 hover:bg-white/[0.06]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="truncate font-display text-xs font-bold text-white">
                              {charCfg.callsign}
                            </span>
                            <span
                              className="h-2 w-2 shrink-0 border border-white/30"
                              style={{ backgroundColor: charCfg.accentHex }}
                            />
                          </div>
                          <div className="mt-0.5 truncate font-mono-tabular text-[10px] text-slate-300">
                            {charCfg.role} · {sigGun.shortName}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-2.5 flex items-center justify-between border-t border-white/10 pt-2">
                    <span className="font-mono-tabular text-[10px] font-semibold tracking-widest text-slate-400">
                      DEPLOY LOADOUT
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = showcaseFocus === 'gun' ? 'knife' : 'gun';
                        setShowcaseFocus(next);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1 font-mono-tabular text-[10px] font-semibold text-sky-300 transition-colors hover:text-sky-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                    >
                      <Eye className="h-3 w-3" />
                      {showcaseFocus === 'gun' ? 'VIEW KNIFE' : 'VIEW GUN'}
                    </button>
                  </div>

                  {/* Slot 1 Gun Summary */}
                  <div className="mt-2 border border-amber-400/35 bg-amber-400/10 p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tabular text-[10px] font-bold text-amber-300">
                        SLOT 01 · PRIMARY
                      </span>
                      <span className="font-mono-tabular text-[10px] text-slate-300">
                        {selectedCharacter.signatureGunId === selectedGunId
                          ? 'SIGNATURE'
                          : selectedGun.fireMode === 'auto'
                            ? 'AUTO'
                            : 'SEMI'}
                      </span>
                    </div>
                    <div className="my-1.5 border border-white/10 bg-slate-950/65 px-2 py-1">
                      <WeaponPreview
                        weaponId={selectedGunId}
                        variant="compact"
                        className="h-10 w-full"
                      />
                    </div>
                    <div className="font-display text-sm font-bold text-white">
                      {selectedGun.name}
                    </div>
                    <div className="mt-0.5 font-mono-tabular text-[10px] text-slate-300">
                      {selectedGun.pellets
                        ? `${selectedGun.damage}×${selectedGun.pellets} DMG`
                        : `${selectedGun.damage} DMG`}{' '}
                      · {selectedGun.rpm} RPM · MAG {selectedGun.magSize}
                    </div>
                  </div>

                  {/* Slot 2 Knife & Charm Summary */}
                  <div className="mt-2 border border-white/12 bg-black/40 p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tabular text-[10px] font-bold text-emerald-300">
                        SLOT 02 · MELEE [V / F]
                      </span>
                      <span className="inline-flex items-center gap-1 font-mono-tabular text-[10px] text-amber-300">
                        <span
                          className="h-2 w-2 border border-white/40"
                          style={{ backgroundColor: selectedCharm.accentHex }}
                        />
                        {selectedCharm.name}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center gap-2.5">
                      <div className="border border-white/10 bg-slate-950/65 px-1.5 py-0.5">
                        <WeaponPreview
                          weaponId="knife"
                          charmId={knifeCharmId}
                          variant="compact"
                          className="h-8 w-20"
                        />
                      </div>
                      <div className="font-display text-xs font-semibold text-white">
                        {WEAPONS.knife.name}
                      </div>
                    </div>
                  </div>

                  {/* Slot 3 Tactical Equipment Summary + Quick Picker */}
                  <div className="mt-2 border border-sky-400/25 bg-sky-950/20 p-2.5">
                    <div className="flex items-center justify-between">
                      <span className="font-mono-tabular text-[10px] font-bold text-sky-300">
                        SLOT 03 · TACTICAL EQUIPMENT [{formatKeyCode(kb.useTactical)}]
                      </span>
                      <span className="font-mono-tabular text-[10px] text-slate-300">
                        ×{selectedTactical.chargesPerSpawn}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <div className="shrink-0 border border-white/10 bg-slate-950/65 px-1.5 py-0.5">
                        <TacticalEquipmentPreview
                          equipmentId={activeTacticalId}
                          className="h-7 w-12"
                        />
                      </div>
                      <div className="grid min-w-0 flex-1 grid-cols-4 gap-1">
                        {TACTICAL_EQUIPMENT_IDS.map((tacId) => {
                          const tac = TACTICAL_EQUIPMENT[tacId];
                          const active = activeTacticalId === tacId;
                          return (
                            <button
                              key={tacId}
                              type="button"
                              aria-pressed={active}
                              title={`${tac.name}: ${tac.tooltip}`}
                              onMouseEnter={() => setHoveredTacticalId(tacId)}
                              onMouseLeave={() => setHoveredTacticalId(null)}
                              onFocus={() => setHoveredTacticalId(tacId)}
                              onBlur={() => setHoveredTacticalId(null)}
                              onClick={() => handleSelectTactical(tacId)}
                              className={`cursor-pointer truncate border px-1 py-1.5 font-mono-tabular text-[9px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                                active
                                  ? 'border-sky-400 bg-sky-400/20 text-sky-200'
                                  : 'border-white/10 bg-black/45 text-slate-300 hover:border-white/25 hover:text-white'
                              }`}
                            >
                              {tac.shortName}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div
                      data-tactical-tooltip={inspectedTactical.id}
                      className="mt-2 border border-white/10 bg-black/45 px-2 py-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono-tabular text-[9px] text-sky-300">
                        <span className="truncate font-semibold">{inspectedTactical.name}</span>
                        <span className="shrink-0 text-slate-300">
                          {inspectedTactical.radiusMeters}m ·{' '}
                          {inspectedTactical.id === 'frag_grenade'
                            ? `${inspectedTactical.fuseSec}s FUSE`
                            : `${inspectedTactical.durationSec}s DUR`}{' '}
                          · {inspectedTactical.cooldownSec}s CD
                        </span>
                      </div>
                      <p className="mt-0.5 text-[10px] leading-snug text-slate-300">
                        {inspectedTactical.tooltip}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setActiveTab('loadout')}
                    className="mt-2.5 flex w-full cursor-pointer items-center justify-center gap-2 border border-white/15 bg-white/[0.06] py-2 font-display text-xs font-bold tracking-wider text-white transition-colors hover:border-amber-400/60 hover:bg-white/12 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    <Swords className="h-3.5 w-3.5 text-amber-400" />
                    CUSTOMIZE LOADOUT
                  </button>
                </section>
              </div>
              </div>
            </div>

            {/* Bottom-Center Dominant Play CTA Dock (always visible above fold on mobile) */}
            <div className="mx-auto grid w-full max-w-3xl shrink-0 grid-cols-2 gap-2 border-t border-white/10 bg-[#070b11]/88 pt-2.5 sm:flex sm:flex-row sm:items-stretch sm:justify-center sm:gap-3 sm:border-t-0 sm:bg-transparent sm:pt-0">
              <button
                type="button"
                onClick={onOpenCustomMatch}
                title={`Online loadout · ${onlineTactical.shortName}`}
                className="order-2 flex cursor-pointer items-center justify-center gap-2 border border-blue-400/45 bg-[#0b1322]/94 px-3 py-2.5 font-display text-xs font-bold tracking-wider text-blue-100 transition-colors hover:border-blue-400 hover:bg-blue-500/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-300 whitespace-nowrap sm:order-1 sm:min-w-[180px] sm:px-5 sm:py-3"
              >
                <Users className="h-4 w-4 text-blue-300" />
                <span>MULTIPLAYER</span>
              </button>

              <button
                type="button"
                data-start="true"
                onClick={onPlayOfflineTdm}
                className="col-span-2 order-1 flex cursor-pointer items-center justify-center gap-2.5 border border-amber-300 bg-amber-500 px-5 py-3 font-display text-sm font-bold tracking-widest text-slate-950 shadow-xl shadow-amber-950/35 transition-colors hover:bg-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-200 whitespace-nowrap sm:order-2 sm:min-w-[260px] sm:px-8 sm:py-3.5 sm:text-base"
              >
                <Crosshair className="h-5 w-5" />
                <span>PLAY · SOLO BOTS ({selectedModeMeta.shortLabel})</span>
              </button>

              <button
                type="button"
                onClick={onOpenMapSelect}
                className="order-3 flex cursor-pointer items-center justify-center gap-2 border border-white/20 bg-[#0b1017]/94 px-3 py-2.5 font-display text-xs font-bold tracking-wider text-white transition-colors hover:border-amber-400/60 hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 whitespace-nowrap sm:min-w-[180px] sm:px-5 sm:py-3"
              >
                <Compass className="h-4 w-4 text-amber-400" />
                <span>THEATERS</span>
              </button>
            </div>
          </div>
        )}

        {activeTab === 'loadout' && (
          <div className="flex min-h-0 flex-1 items-start">
            <div className="flex max-h-full w-full max-w-[620px] flex-col overflow-y-auto border border-white/15 bg-[#0b1017]/95 p-5">
              <div className="flex items-center justify-between gap-3 border-b border-white/10 pb-3">
                <div>
                  <div className="font-mono-tabular text-[10px] font-bold tracking-widest text-amber-400">
                    ARMORY · PRE-SPAWN LOADOUT
                  </div>
                  <h2 className="mt-0.5 font-display text-xl font-bold text-white">
                    Select Operator, Gun, Tactical &amp; Charm
                  </h2>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowcaseFocus('gun')}
                    className={`cursor-pointer border px-2.5 py-1 font-mono-tabular text-[10px] font-semibold transition-colors ${
                      showcaseFocus === 'gun'
                        ? 'border-amber-400 bg-amber-400/20 text-amber-200'
                        : 'border-white/15 bg-white/[0.04] text-slate-300 hover:text-white'
                    }`}
                  >
                    PREVIEW GUN
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowcaseFocus('knife')}
                    className={`cursor-pointer border px-2.5 py-1 font-mono-tabular text-[10px] font-semibold transition-colors ${
                      showcaseFocus === 'knife'
                        ? 'border-emerald-400 bg-emerald-400/20 text-emerald-200'
                        : 'border-white/15 bg-white/[0.04] text-slate-300 hover:text-white'
                    }`}
                  >
                    PREVIEW KNIFE
                  </button>
                </div>
              </div>

              {/* 4-Character Operator Roster */}
              <div className="mt-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-display font-semibold text-white">
                    Operator Archetype (4 Distinct Characters)
                  </span>
                  <span className="font-mono-tabular text-[10px] text-slate-400">
                    PAIRS SIGNATURE GUN
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {CHARACTER_IDS.map((charId) => {
                    const c = CHARACTERS[charId];
                    const sigGun = WEAPONS[c.signatureGunId];
                    const active = selectedCharacterId === charId;
                    return (
                      <button
                        key={charId}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setShowcaseFocus('gun');
                          onSelectCharacter(charId, true);
                        }}
                        className={`min-w-0 cursor-pointer border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                          active
                            ? 'border-amber-400/85 bg-amber-400/14 shadow-[inset_0_0_0_1px_rgba(251,191,36,0.16)]'
                            : 'border-white/10 bg-black/40 hover:border-white/25 hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono-tabular text-[10px] font-semibold text-amber-300">
                            {c.role.toUpperCase()} · SIG: {sigGun.shortName.toUpperCase()}
                          </span>
                          <span
                            className="h-2.5 w-2.5 shrink-0 border border-white/30"
                            style={{ backgroundColor: c.accentHex }}
                          />
                        </div>
                        <div className="mt-1 truncate font-display text-sm font-bold text-white">
                          {c.fullName}
                        </div>
                        <div className="mt-0.5 truncate font-mono-tabular text-[10px] text-slate-300">
                          {c.silhouetteLabel}
                        </div>
                        <p className="mt-1 line-clamp-1 text-[10px] text-slate-400">
                          {c.gearSummary}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* 5-Gun Roster */}
              <div className="mt-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-display font-semibold text-white">
                    Primary Weapon (Slot 01)
                  </span>
                  <span className="font-mono-tabular text-[10px] text-slate-400">
                    PICK 1 GUN PER SPAWN
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {GUN_IDS.map((id) => {
                    const w = WEAPONS[id];
                    const selected = selectedGunId === id;
                    const isSignature = selectedCharacter.signatureGunId === id;
                    const opticTag =
                      id === 'ak47'
                        ? 'Red Dot Sight'
                        : id === 'sniper'
                          ? '4x/6x/8x Scope'
                          : id === 'smg'
                            ? 'Reflex Holo'
                            : w.category;
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          setShowcaseFocus('gun');
                          onSelectGun(id);
                        }}
                        className={`min-w-0 cursor-pointer border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                          selected
                            ? 'border-amber-400/85 bg-amber-400/14 shadow-[inset_0_0_0_1px_rgba(251,191,36,0.16)]'
                            : 'border-white/10 bg-black/40 hover:border-white/25 hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono-tabular text-[10px] font-semibold text-amber-300">
                            {w.shortName.toUpperCase()} · {opticTag}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            {isSignature && (
                              <span className="border border-sky-400/40 bg-sky-400/15 px-1 py-0.5 font-mono-tabular text-[9px] font-bold text-sky-300">
                                SIG
                              </span>
                            )}
                            {selected && (
                              <span className="font-mono-tabular text-[9px] font-bold tracking-wider text-amber-300">
                                EQUIPPED
                              </span>
                            )}
                          </div>
                        </div>
                        <div className="my-2 border border-white/[0.06] bg-slate-950/65 px-2 py-1">
                          <WeaponPreview
                            weaponId={id}
                            variant="card"
                            className="h-12 w-full"
                          />
                        </div>
                        <div className="truncate font-display text-sm font-bold text-white">
                          {w.name}
                        </div>
                        <div className="mt-0.5 font-mono-tabular text-[10px] text-slate-400">
                          {w.pellets ? `${w.damage}×${w.pellets} DMG` : `${w.damage} DMG`} ·{' '}
                          {w.rpm} RPM · MAG {w.magSize}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Slot 02 Knife + 5 Selectable 3D Charms */}
              <div className="mt-4 border border-white/12 bg-black/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="border border-white/10 bg-slate-950/65 px-2 py-0.5">
                      <WeaponPreview
                        weaponId="knife"
                        charmId={knifeCharmId}
                        variant="compact"
                        className="h-8 w-24"
                      />
                    </div>
                    <span className="border border-emerald-400/35 bg-emerald-500/15 px-1.5 py-0.5 font-mono-tabular text-[10px] font-bold text-emerald-300">
                      SLOT 02 · ALWAYS EQUIPPED
                    </span>
                    <span className="font-display text-xs font-bold text-white">
                      {WEAPONS.knife.name}
                    </span>
                  </div>
                  <span className="inline-flex items-center gap-1 font-mono-tabular text-[10px] text-amber-300">
                    <Sparkles className="h-3 w-3" />
                    {selectedCharm.name}
                  </span>
                </div>

                <div className="mt-2.5 grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                  {KNIFE_CHARM_IDS.map((charmId) => {
                    const charm = KNIFE_CHARMS[charmId];
                    const active = knifeCharmId === charmId;
                    return (
                      <button
                        key={charmId}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setShowcaseFocus('knife');
                          onSelectKnifeCharm(charmId);
                        }}
                        className={`flex min-w-0 cursor-pointer items-center gap-1.5 border px-2 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                          active
                            ? 'border-amber-400/85 bg-amber-400/18 text-white'
                            : 'border-white/10 bg-white/[0.03] text-slate-300 hover:border-white/25 hover:bg-white/[0.08]'
                        }`}
                      >
                        <span
                          className="h-2.5 w-2.5 shrink-0 border border-white/35"
                          style={{ backgroundColor: charm.accentHex }}
                        />
                        <span className="truncate font-mono-tabular text-[10px] font-medium">
                          {charm.name}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Slot 03 Tactical Equipment Armory Selector */}
              <div className="mt-4">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-display font-semibold text-white">
                    Tactical Equipment (Slot 03)
                  </span>
                  <span className="font-mono-tabular text-[10px] text-sky-300">
                    DEPLOY WITH [{formatKeyCode(kb.useTactical)}]
                  </span>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {TACTICAL_EQUIPMENT_IDS.map((tacId) => {
                    const tac = TACTICAL_EQUIPMENT[tacId];
                    const selected = activeTacticalId === tacId;
                    return (
                      <button
                        key={tacId}
                        type="button"
                        aria-pressed={selected}
                        title={`${tac.name}: ${tac.tooltip}`}
                        onClick={() => handleSelectTactical(tacId)}
                        className={`min-w-0 cursor-pointer border p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 ${
                          selected
                            ? 'border-sky-400/90 bg-sky-400/14 shadow-[inset_0_0_0_1px_rgba(56,189,248,0.18)]'
                            : 'border-white/10 bg-black/40 hover:border-white/25 hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="truncate font-mono-tabular text-[10px] font-semibold"
                            style={{ color: tac.accentHex }}
                          >
                            {tac.category.toUpperCase()} · ×{tac.chargesPerSpawn}
                          </span>
                          {selected && (
                            <span className="font-mono-tabular text-[9px] font-bold tracking-wider text-sky-300">
                              EQUIPPED
                            </span>
                          )}
                        </div>
                        <div className="my-2 border border-white/[0.06] bg-slate-950/65 px-2 py-1">
                          <TacticalEquipmentPreview
                            equipmentId={tacId}
                            className="h-11 w-full"
                          />
                        </div>
                        <div className="truncate font-display text-sm font-bold text-white">
                          {tac.name}
                        </div>
                        <p className="mt-1 text-[10px] leading-snug text-slate-300">
                          {tac.tooltip}
                        </p>
                        <div className="mt-2 grid grid-cols-3 gap-1 border-t border-white/10 pt-2 font-mono-tabular text-[9px]">
                          <div className="border border-white/10 bg-black/45 px-1.5 py-1">
                            <div className="text-slate-400">RADIUS</div>
                            <div className="font-bold text-white">{tac.radiusMeters}m</div>
                          </div>
                          <div className="border border-white/10 bg-black/45 px-1.5 py-1">
                            <div className="text-slate-400">
                              {tacId === 'frag_grenade' ? 'FUSE' : 'DURATION'}
                            </div>
                            <div className="font-bold text-white">
                              {tacId === 'frag_grenade' ? `${tac.fuseSec}s` : `${tac.durationSec}s`}
                            </div>
                          </div>
                          <div className="border border-white/10 bg-black/45 px-1.5 py-1">
                            <div className="text-slate-400">COOLDOWN</div>
                            <div className="font-bold text-white">{tac.cooldownSec}s</div>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between gap-3 border-t border-white/10 pt-3">
                <span className="text-[11px] text-slate-400">
                  Gun switches lock while alive and unlock on death or pre-spawn.
                </span>
                <button
                  type="button"
                  onClick={onPlayOfflineTdm}
                  className="shrink-0 cursor-pointer border border-amber-300 bg-amber-500 px-5 py-2 font-display text-xs font-bold tracking-wider text-slate-950 transition-colors hover:bg-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                >
                  DEPLOY NOW
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'career' && (
          <CareerPanel
            callsign={settings.callsign}
            profile={careerProfile}
            leaderboard={leaderboard}
            localKills={loadProgression().totalKills}
            localWins={loadProgression().matchesWon}
            localMatches={loadProgression().matchesPlayed}
            loading={careerLoading}
            fallbackMode={careerFallback || !careerProfile}
            notice={careerNotice}
            onRefresh={() => {
              void refreshCareer();
            }}
            currentPlayerId={loadPlayerIdentity()?.playerId ?? null}
          />
        )}

        {activeTab === 'maps' && (
          <div className="flex min-h-0 flex-1 items-start">
            <div className="flex max-h-full w-full max-w-3xl flex-col overflow-y-auto border border-white/15 bg-[#0b1017]/95 p-4 backdrop-blur-md sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
                <div>
                  <div className="font-mono-tabular text-[10px] font-bold tracking-widest text-amber-400">
                    COMBAT THEATERS
                  </div>
                  <h2 className="mt-0.5 font-display text-xl font-bold text-white">
                    Choose Operational Arena
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <MapViewModeToggle value={mapViewMode} onChange={setMapViewMode} />
                  <button
                    type="button"
                    onClick={onOpenMapSelect}
                    className="cursor-pointer border border-white/15 bg-white/[0.05] px-3 py-1.5 font-display text-xs font-semibold text-slate-200 transition-colors hover:border-amber-400/50 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
                  >
                    Full Map Intel
                  </button>
                </div>
              </div>

              <div className="mt-3.5 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {MAP_LIST.map((map, index) => {
                  const active = map.id === selectedMapId;
                  const staggerDelayMs = index * 75;
                  return (
                    <button
                      key={map.id}
                      type="button"
                      aria-pressed={active}
                      data-map-card={map.id}
                      data-stagger-index={index}
                      style={{ animationDelay: `${staggerDelayMs}ms` }}
                      onClick={() => onPreviewMap?.(map.id)}
                      className={`group map-card-enter flex min-w-0 cursor-pointer flex-col border p-2.5 text-left transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                        active
                          ? 'scale-[1.01] border-amber-400 bg-amber-400/12 shadow-[0_0_24px_rgba(245,158,11,0.18)]'
                          : 'border-white/10 bg-black/45 hover:border-white/30 hover:bg-white/[0.05]'
                      }`}
                    >
                      <div className="relative">
                        <MapPreview
                          mapId={map.id}
                          variant="card"
                          viewMode={mapViewMode}
                          blueprintRevealDelayMs={staggerDelayMs + 140}
                          selected={active}
                          className="h-28 w-full"
                        />
                        <span
                          className="absolute left-1.5 top-1.5 border bg-[#070b12]/90 px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold tracking-wider"
                          style={{ borderColor: `${map.accentHex}85`, color: map.accentHex }}
                        >
                          {map.environmentLabel.toUpperCase()}
                        </span>
                        {active && (
                          <span className="absolute right-1.5 top-1.5 bg-amber-400 px-1.5 py-0.5 font-mono-tabular text-[9px] font-bold tracking-wider text-slate-950">
                            SELECTED
                          </span>
                        )}
                      </div>

                      <div className="mt-2.5 flex items-center justify-between gap-2">
                        <span className="truncate font-display text-sm font-bold text-white">
                          {map.name}
                        </span>
                        <span className="shrink-0 border border-white/12 bg-white/[0.05] px-1.5 py-0.5 font-mono-tabular text-[9px] text-amber-300">
                          {map.engagementRange}
                        </span>
                      </div>

                      <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-slate-400">
                        {map.tagline}
                      </p>
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
                <div className="text-xs text-slate-300">
                  Selected: <span className="font-semibold text-white">{selectedMap.name}</span>{' '}
                  <span className="font-mono-tabular text-[11px] text-slate-400">
                    ({selectedMap.engagementRange})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onPlayOfflineTdm}
                  className="cursor-pointer border border-amber-300 bg-amber-500 px-6 py-2 font-display text-xs font-bold tracking-wider text-slate-950 transition-colors hover:bg-amber-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                >
                  PLAY ON {selectedMap.name.toUpperCase()}
                </button>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'settings' && (
          <div className="flex min-h-0 flex-1 items-start">
            <div className="max-h-full w-full max-w-2xl overflow-y-auto border border-white/15 bg-[#0b1017]/95 p-5">
              <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
                <h2 className="font-display text-xl font-bold text-white">Settings</h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('play')}
                  className="cursor-pointer text-xs text-slate-400 hover:text-white"
                >
                  Done [Esc]
                </button>
              </div>
              <SettingsPanel
                settings={settings}
                onUpdateSettings={onUpdateSettings}
                onResetSettings={onResetSettings}
              />
            </div>
          </div>
        )}

        {activeTab === 'howto' && (
          <div className="flex min-h-0 flex-1 items-start">
            <div className="max-h-full w-full max-w-2xl overflow-y-auto border border-white/15 bg-[#0b1017]/95 p-5">
              <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
                <h2 className="font-display text-xl font-bold text-white">Combat Controls</h2>
                <button
                  type="button"
                  onClick={() => setActiveTab('play')}
                  className="cursor-pointer text-xs text-slate-400 hover:text-white"
                >
                  Close [Esc]
                </button>
              </div>

              <div className="space-y-4 text-xs text-slate-300">
                <p className="leading-relaxed">
                  Choose 1 of 4 distinct operator archetypes (Assault, Vanguard, Breacher, Marksman) paired with their signature firearm or any of the 5 guns (Slot 1), your K-Bar Combat Knife (Slot 2) with a custom 3D charm, and Tactical Equipment (Slot 3: Smoke Grenade, Flashbang, Frag Grenade, or Stun Grenade). Guns and tactical gear lock while alive and swap before spawn or on death; your Knife stays ready at all times via [2] or quick-melee [V / F].
                </p>

                {(() => {
                  const kb = settings.keybindings ?? DEFAULT_KEYBINDINGS;
                  return (
                    <div className="grid grid-cols-1 gap-x-6 gap-y-2 border border-white/10 bg-black/40 p-4 sm:grid-cols-2">
                      <div className="flex justify-between">
                        <span className="text-slate-400">Move</span>
                        <span className="font-mono-tabular text-white">
                          {formatKeyCode(kb.moveForward)} {formatKeyCode(kb.moveLeft)} {formatKeyCode(kb.moveBackward)} {formatKeyCode(kb.moveRight)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Fire / Slash</span>
                        <span className="font-mono-tabular text-white">Left Click</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Sprint</span>
                        <span className="font-mono-tabular text-white">{formatKeyCode(kb.sprint)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Aim Down Sights / Red Dot</span>
                        <span className="font-mono-tabular text-white">Right Click</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Jump</span>
                        <span className="font-mono-tabular text-white">{formatKeyCode(kb.jump)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Reload</span>
                        <span className="font-mono-tabular text-white">{formatKeyCode(kb.reload)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Crouch</span>
                        <span className="font-mono-tabular text-white">
                          {formatKeyCode(kb.crouchToggle)} / {formatKeyCode(kb.crouchHold)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Tactical Slide</span>
                        <span className="font-mono-tabular text-amber-300">
                          {formatKeyCode(kb.sprint)} + {formatKeyCode(kb.crouchToggle)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Gun / Knife</span>
                        <span className="font-mono-tabular text-white">
                          {formatKeyCode(kb.slotGun)} · {formatKeyCode(kb.slotKnife)} / Wheel
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Quick Melee Knife</span>
                        <span className="font-mono-tabular text-amber-300">
                          {formatKeyCode(kb.quickMelee)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Tactical Equipment</span>
                        <span className="font-mono-tabular text-sky-300">
                          {formatKeyCode(kb.useTactical)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Sniper Optic Zoom</span>
                        <span className="font-mono-tabular text-amber-300">
                          {formatKeyCode(kb.cycleOptic)} (4X/6X/8X)
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Killstreaks</span>
                        <span className="font-mono-tabular text-amber-300">
                          {formatKeyCode(kb.streakUav)} · {formatKeyCode(kb.streakBarrage)} · {formatKeyCode(kb.streakOverdrive)}
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Scoreboard</span>
                        <span className="font-mono-tabular text-white">Hold {formatKeyCode(kb.scoreboard)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-slate-400">Pause / Fullscreen</span>
                        <span className="font-mono-tabular text-white">Esc / F (Menu)</span>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>
        )}
      </div>

      <div
        data-testid="menu-version-label"
        className="pointer-events-none fixed bottom-1.5 right-3 z-10 select-none font-mono-tabular text-[10px] tracking-widest text-slate-400/75 sm:bottom-2.5 sm:right-4"
      >
        v1.0.0
      </div>
    </div>
  );
};
