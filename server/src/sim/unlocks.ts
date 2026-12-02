// What research and the enemy's strongholds unlock (research.json): building
// levels past BASE_LEVEL_CAP (`buildLevelCap`), each training building's
// third-tier troops (`unlock.<building>`), and the elite troops
// (units.json `elite`: `unlock.elite`, an enemy stronghold sacked).
import type { GameData } from '../data/index.js';
import { bonus, type Bonuses } from './research.js';

export const BASE_LEVEL_CAP = 6;
// A unit needs its building's tier-3 research from this building level.
export const TIER_THREE_LEVEL = 7;
export const ELITE_KEY = 'unlock.elite';

// How high any building may rise.
export function levelCap(bonuses: Bonuses): number {
  return BASE_LEVEL_CAP + bonus(bonuses, 'buildLevelCap');
}

// The tech that lets buildings reach `level` (the techs raising the cap, by
// Academy level, adding up), or null.
export function levelTech(data: GameData, level: number): string | null {
  let cap = BASE_LEVEL_CAP;
  const techs = Object.values(data.research.techs).filter((t) => t.effects.buildLevelCap).sort((a, b) => a.academyLevel - b.academyLevel);
  for (const tech of techs) {
    cap += tech.effects.buildLevelCap!;
    if (cap >= level) return tech.name;
  }
  return null;
}

// Why a unit can't be trained yet for lack of an unlock, or null.
export function unitUnlockProblem(data: GameData, unit: string, bonuses: Bonuses): string | null {
  const def = data.units.units[unit];
  if (!def || def.clan || def.requiresLevel < TIER_THREE_LEVEL) return null;
  const key = `unlock.${def.building}`;
  const tech = Object.values(data.research.techs).find((t) => t.effects[key]);
  if (tech && bonus(bonuses, key) <= 0) return `${def.name} needs ${tech.name} (research)`;
  if (def.elite && bonus(bonuses, ELITE_KEY) <= 0) return `${def.name} is trained only once an army has sacked an enemy stronghold and made it home`;
  return null;
}

// Everything unlocked at once (worlds from before the unlocks).
export function allUnlocks(data: GameData): Bonuses {
  const out: Record<string, number> = { [ELITE_KEY]: 1 };
  for (const tech of Object.values(data.research.techs)) {
    for (const [key, value] of Object.entries(tech.effects)) {
      if (key === 'buildLevelCap' || key.startsWith('unlock.')) out[key] = (out[key] ?? 0) + value;
    }
  }
  return out;
}
