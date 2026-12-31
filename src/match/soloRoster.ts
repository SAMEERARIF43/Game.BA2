import type { GameMode } from '../game/gameModeRules';
import type { TeamId } from '../maps/types';

const names = {
  blue: ['Vanguard', 'Ghost', 'Echo', 'Specter', 'Nomad', 'Apex'],
  red: ['Viper', 'Reaper', 'Kodiak', 'Shadow', 'Talon', 'Raven'],
};

// The lobby and the running match must agree on each operator, even at zero
// bots or when the human switches to the defending side.
export function soloBots(mode: GameMode, localTeam: TeamId, botCount: number) {
  const counts = { blue: 0, red: 0 };
  const bots: { id: string; team: TeamId; name: string }[] = [];
  const total = Math.max(0, Math.min(11, Math.floor(botCount)));
  for (let i = 0; i < total; i++) {
    const blue = counts.blue + Number(localTeam === 'blue');
    const red = counts.red + Number(localTeam === 'red');
    const team = mode !== 'ffa' && blue <= red ? 'blue' : 'red';
    const index = counts[team]++;
    const name = mode === 'ffa' && i >= 5 ? names.blue[i - 5] : names[team][index];
    bots.push({
      id: `bot_${mode === 'ffa' ? 'ffa' : team}_${index + 1}`,
      name: `${name}-${index + 1}`,
      team,
    });
  }
  return bots;
}
