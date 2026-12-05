// Generals: lesser heroes recruited at a Hero's Hall (data/heroes.json,
// `generals`). They have levels, a combat skill tree and gear (from the
// hero's pack), but no quests; a general leads the army it marches with, or
// commands the garrison of the village it stands in, adding its level's,
// skills' and gear's effects to theirs. Only the hero is
// wounded: a general whose side loses is killed. The Hero's Hall also
// shortens the time the hero spends wounded in its village.
import type { GameData, HeroSlot } from '../data/index.js';
import { RuleError } from '../errors.js';
import { combine, gearBonuses } from './heroes.js';
import { mapResources, type Resources } from './resources.js';

export type GeneralStatus = 'recruiting' | 'home' | 'traveling' | 'with_army';

export interface GeneralState {
  readonly name: string;
  readonly level: number;
  readonly xp: number;
  // Its combat skill tree (heroes.json generals.skills): ranks, and points
  // left to spend (one a level after the first).
  readonly skills: Readonly<Record<string, number>>;
  readonly skillPoints: number;
  // What it wears (the hero's slots and items).
  readonly gear: Readonly<Partial<Record<HeroSlot, string>>>;
}

// Names go round the list by the general's id.
export function generalName(data: GameData, id: number): string {
  const names = data.heroes.generals.names;
  return names[(id - 1) % names.length]!;
}

// A general's trait (heroes.json generals.traits), fixed by its id.
export function generalTrait(data: GameData, id: number): GameData['heroes']['generals']['traits'][number] {
  const traits = data.heroes.generals.traits;
  return traits[((id - 1) * 5) % traits.length]!;
}

export function generalXpToNext(data: GameData, level: number): number {
  const { base, growth } = data.heroes.generals.levelXp;
  return Math.round(base * growth ** (level - 1));
}

// Adds XP, levelling up as far as it reaches.
export function generalGainXp<G extends GeneralState>(data: GameData, general: G, xp: number): G {
  const max = data.heroes.generals.maxLevel;
  let level = general.level;
  let skillPoints = general.skillPoints;
  let pool = general.xp + Math.max(0, Math.floor(xp));
  while (level < max && pool >= generalXpToNext(data, level)) {
    pool -= generalXpToNext(data, level);
    level += 1;
    skillPoints += 1;
  }
  return { ...general, level, skillPoints, xp: level >= max ? 0 : pool };
}

// What a general adds to the troops it leads: its level's, its skills', its gear's.
export function generalBonuses(data: GameData, general: GeneralState): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(data.heroes.generals.effectsPerLevel)) out[key] = value * general.level;
  for (const [skill, rank] of Object.entries(general.skills ?? {})) {
    for (const [key, value] of Object.entries(data.heroes.generals.skills[skill]?.effectsPerRank ?? {})) out[key] = (out[key] ?? 0) + value * rank;
  }
  return combine(out, gearBonuses(data, general.gear ?? {}));
}

// A rank more in one of the general's skills, for a point.
export function generalLearn<G extends GeneralState>(data: GameData, general: G, skill: string): G {
  const def = data.heroes.generals.skills[skill];
  if (!def) throw new RuleError(`Unknown skill "${skill}"`);
  if (general.skillPoints < 1) throw new RuleError('No skill points left; they come with levels');
  const rank = general.skills[skill] ?? 0;
  if (rank >= def.maxRank) throw new RuleError(`${def.name} is already at its highest rank`);
  return { ...general, skillPoints: general.skillPoints - 1, skills: { ...general.skills, [skill]: rank + 1 } };
}

// The general puts on `item` from the hero's pack; what it wore in that
// slot goes back to the pack.
export function generalEquip<G extends GeneralState>(data: GameData, general: G, pack: readonly string[], item: string): { general: G; pack: string[] } {
  const def = data.heroes.items[item];
  if (!def || !pack.includes(item)) throw new RuleError("The hero's pack holds no such item");
  const previous = general.gear[def.slot];
  const rest = [...pack];
  rest.splice(rest.indexOf(item), 1);
  return { general: { ...general, gear: { ...general.gear, [def.slot]: item } }, pack: previous ? [...rest, previous] : rest };
}

// The general takes off what it wears in `slot`, back to the hero's pack.
export function generalUnequip<G extends GeneralState>(general: G, pack: readonly string[], slot: HeroSlot): { general: G; pack: string[] } {
  const item = general.gear[slot];
  if (!item) throw new RuleError('Nothing in that slot');
  const gear = { ...general.gear };
  delete gear[slot];
  return { general: { ...general, gear }, pack: [...pack, item] };
}

// How many generals a player may have: per Hero's Hall, one plus one every
// few of its levels.
export function generalLimit(data: GameData, hallLevels: readonly number[]): number {
  const g = data.heroes.generals;
  return hallLevels.filter((l) => l > 0).reduce((n, l) => n + g.perHall + Math.floor((l - 1) / g.hallLevelsPerGeneral), 0);
}

// What the next general costs a player who has `owned` already.
export function recruitCost(data: GameData, owned: number): Resources {
  const g = data.heroes.generals;
  return mapResources((kind) => Math.round(g.cost[kind] * g.costGrowth ** owned));
}

export function recruitMs(data: GameData, worldSpeed: number): number {
  return Math.round((data.heroes.generals.recruitHours * 3_600_000) / worldSpeed);
}

// The Hero's Hall in a village shortens the hero's wounds healed there.
export function hallRecovery(data: GameData, hallLevel: number): number {
  if (hallLevel <= 0) return 1;
  return Math.max(0.1, 1 - data.heroes.generals.hallRecoveryPerLevel * hallLevel);
}

// Checks a recruit: a Hero's Hall in the village and room under the limit.
export function checkRecruit(data: GameData, input: { hallLevel: number; hallLevels: readonly number[]; owned: number }): void {
  if (input.hallLevel < 1) throw new RuleError("Generals are recruited at a Hero's Hall");
  const limit = generalLimit(data, input.hallLevels);
  if (input.owned >= limit) throw new RuleError(`Your Hero's Halls keep ${limit} ${limit === 1 ? 'general' : 'generals'}; raise one to recruit more`);
}
