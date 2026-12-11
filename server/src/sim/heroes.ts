// Heroes: one per player, picked from the roster (data/heroes.json), leading
// the garrison of the village they stand in or the army they march with.
// Skills and gear use the same effect keys as research: battle skills, gear
// and the legend count for the troops the hero leads; realm skills, and the
// roster hero's strengths, weaknesses and traits, in all of the player's
// villages and armies.
import type { GameData, HeroSlot } from '../data/index.js';
import { RuleError } from '../errors.js';
import { hallRecovery } from './generals.js';
import { createRng } from './rng.js';
import { hex, hexDistance, type Hex } from './hex.js';
import type { Bonuses } from './research.js';

export type HeroStatus = 'home' | 'traveling' | 'wounded' | 'with_army' | 'questing';

export interface HeroState {
  // Who it is in the roster (null for a hero from before the roster).
  readonly kind: string | null;
  readonly name: string;
  readonly level: number;
  readonly xp: number;
  readonly skillPoints: number;
  readonly skills: Readonly<Record<string, number>>;
  readonly gear: Readonly<Partial<Record<HeroSlot, string>>>;
  readonly inventory: readonly string[];
  // The legend it became at the highest level (heroes.json legends).
  readonly legend?: string | null;
}

export function newHero(data: GameData, kind: string): HeroState {
  const name = data.heroes.roster[kind]?.name ?? kind;
  return { kind, name, level: 1, xp: 0, skillPoints: 0, skills: {}, gear: {}, inventory: [] };
}

// The first roster hero nobody in `taken` has (null: none left), for a
// player who didn't pick one.
export function freeHeroKind(data: GameData, taken: Iterable<string | null>): string | null {
  const used = new Set(taken);
  return Object.keys(data.heroes.roster).find((kind) => !used.has(kind)) ?? null;
}

// The roster hero's strengths and weaknesses plus its traits.
export function rosterBonuses(data: GameData, kind: string | null): Record<string, number> {
  const def = kind ? data.heroes.roster[kind] : undefined;
  if (!def) return {};
  return [def.effects, ...def.traits.map((t) => t.effects)].reduce<Record<string, number>>((sum, effects) => combine(sum, effects), {});
}

// 1 + a hero-only effect of the roster hero (heroSpeed, heroXp, woundTime)
// and of the legend it became, never below a tenth.
export function heroFactor(data: GameData, kind: string | null, key: 'heroSpeed' | 'heroXp' | 'woundTime', legend: string | null = null): number {
  const legendary = legend ? (data.heroes.legends[legend]?.effects[key] ?? 0) : 0;
  return Math.max(0.1, 1 + (rosterBonuses(data, kind)[key] ?? 0) + legendary);
}

// XP needed to go from `level` to the next.
export function xpToNext(data: GameData, level: number): number {
  const { base, growth } = data.heroes.levelXp;
  return Math.round(base * growth ** (level - 1));
}

// Adds XP, levelling up (one skill point per level) as far as it reaches.
export function gainXp(data: GameData, hero: HeroState, xp: number): HeroState {
  let { level, skillPoints } = hero;
  let pool = hero.xp + Math.max(0, Math.floor(xp));
  while (level < data.heroes.maxLevel && pool >= xpToNext(data, level)) {
    pool -= xpToNext(data, level);
    level += 1;
    skillPoints += 1;
  }
  return { ...hero, level, skillPoints, xp: level >= data.heroes.maxLevel ? 0 : pool };
}

export function learnSkill(data: GameData, hero: HeroState, skill: string): HeroState {
  const def = data.heroes.skills[skill];
  if (!def) throw new RuleError(`Unknown skill "${skill}"`);
  if (hero.skillPoints < 1) throw new RuleError('No skill points left; they come with levels');
  const rank = hero.skills[skill] ?? 0;
  if (rank >= def.maxRank) throw new RuleError(`${def.name} is already at its highest rank`);
  return { ...hero, skillPoints: hero.skillPoints - 1, skills: { ...hero.skills, [skill]: rank + 1 } };
}

// Puts an item from the pack into its slot; what was there goes back.
export function equip(data: GameData, hero: HeroState, item: string): HeroState {
  const def = data.heroes.items[item];
  if (!def || !hero.inventory.includes(item)) throw new RuleError('The hero has no such item');
  const previous = hero.gear[def.slot];
  const inventory = hero.inventory.filter((i) => i !== item);
  return { ...hero, gear: { ...hero.gear, [def.slot]: item }, inventory: previous ? [...inventory, previous] : inventory };
}

export function unequip(hero: HeroState, slot: HeroSlot): HeroState {
  const item = hero.gear[slot];
  if (!item) throw new RuleError('Nothing in that slot');
  const gear = { ...hero.gear };
  delete gear[slot];
  return { ...hero, gear, inventory: [...hero.inventory, item] };
}

// What the hero adds. `battle`: to the troops it leads (battle skills by
// rank, gear and full sets, its legend); `realm`: to everything of its
// player's (realm skills); `quest`: to its own quests (questing skills);
// `all`: all of them.
export function heroBonuses(data: GameData, hero: HeroState, scope: 'battle' | 'realm' | 'quest' | 'all' = 'battle'): Record<string, number> {
  const bonuses: Record<string, number> = {};
  const add = (effects: Readonly<Record<string, number>>, times = 1) => {
    for (const [key, value] of Object.entries(effects)) bonuses[key] = (bonuses[key] ?? 0) + value * times;
  };
  for (const [skill, rank] of Object.entries(hero.skills)) {
    const def = data.heroes.skills[skill];
    if (def && (scope === 'all' || def.scope === scope)) add(def.effectsPerRank, rank);
  }
  if (scope === 'realm' || scope === 'quest') return bonuses;
  return combine(bonuses, gearBonuses(data, hero.gear, hero.legend ?? null));
}

// What worn gear gives: each item, each full set, and a legend.
export function gearBonuses(data: GameData, gear: Readonly<Partial<Record<HeroSlot, string>>>, legend: string | null = null): Record<string, number> {
  const bonuses: Record<string, number> = {};
  const add = (effects: Readonly<Record<string, number>>) => {
    for (const [key, value] of Object.entries(effects)) bonuses[key] = (bonuses[key] ?? 0) + value;
  };
  const worn = new Set(Object.values(gear));
  for (const item of worn) add(data.heroes.items[item!]?.effects ?? {});
  for (const set of Object.values(data.heroes.sets)) if (set.items.every((item) => worn.has(item))) add(set.effects);
  if (legend) add(data.heroes.legends[legend]?.effects ?? {});
  return bonuses;
}

// The hero's apotheosis: at the highest level it becomes one of the
// legends, once and for good.
export function becomeLegend(data: GameData, hero: HeroState, legend: string): HeroState {
  const def = data.heroes.legends[legend];
  if (!def) throw new RuleError(`Unknown legend "${legend}"`);
  if (hero.legend) throw new RuleError(`${hero.name} is already a legend`);
  if (hero.level < data.heroes.maxLevel) throw new RuleError(`A hero becomes a legend at level ${data.heroes.maxLevel}`);
  return { ...hero, legend };
}

export function combine(a: Bonuses, b: Bonuses): Record<string, number> {
  const sum: Record<string, number> = { ...a };
  for (const [key, value] of Object.entries(b)) sum[key] = (sum[key] ?? 0) + value;
  return sum;
}

// A beaten horde may leave gear behind: one item the hero doesn't have yet.
export function rollDrop(data: GameData, hero: HeroState, seed: number, battleId: number): string | null {
  const rng = createRng((seed ^ Math.imul(battleId + 1, 0x2545f491) ^ 0xd2) >>> 0);
  if (rng() >= data.heroes.dropChance) return null;
  const owned = new Set([...hero.inventory, ...Object.values(hero.gear)]);
  const candidates = commonItems(data).filter((item) => !owned.has(item)).sort();
  if (!candidates.length) return null;
  return candidates[Math.floor(rng() * candidates.length)]!;
}

// How long a wound keeps the hero down; a Hero's Hall (of `hallLevel`) in
// the village it lies in shortens it.
export function woundMs(data: GameData, worldSpeed: number, kind: string | null = null, hallLevel = 0, legend: string | null = null): number {
  return Math.round((data.heroes.woundHours * 3_600_000 * heroFactor(data, kind, 'woundTime', legend) * hallRecovery(data, hallLevel)) / worldSpeed);
}

// Friendly ground: inside the heartland (the map's radius) and within
// heroes.json `assignRange` hexes of a village or fort of the group's. A
// hero or general can be sent to a standing army there.
export function friendlyGround(data: GameData, cell: Hex, radius: number | null, holds: readonly Hex[]): boolean {
  if (radius !== null && hexDistance(cell, hex(0, 0)) > radius) return false;
  return holds.some((h) => hexDistance(cell, h) <= data.heroes.assignRange);
}

// Takes `items` out of a pack, one for each time it is listed: the pack
// left, and the first item it lacks (null when it had them all).
export function takeFromPack(pack: readonly string[], items: readonly string[]): { pack: string[]; missing: string | null } {
  const left = [...pack];
  for (const item of items) {
    const at = left.indexOf(item);
    if (at < 0) return { pack: [...pack], missing: item };
    left.splice(at, 1);
  }
  return { pack: left, missing: null };
}

// Hands gear to a hero: what it takes (an item it has, worn or packed, it
// doesn't take twice), and what it leaves.
export function handGear(hero: Pick<HeroState, 'inventory' | 'gear'>, items: readonly string[]): { taken: string[]; left: string[] } {
  const owned = new Set([...hero.inventory, ...Object.values(hero.gear)]);
  const taken: string[] = [];
  const left: string[] = [];
  for (const item of items) {
    if (owned.has(item)) left.push(item);
    else {
      taken.push(item);
      owned.add(item);
    }
  }
  return { taken, left };
}

// The items that drop and turn up (not the blessed ones, forged at the God
// Forge or taken from an enemy hero).
export function commonItems(data: GameData): string[] {
  return Object.keys(data.heroes.items).filter((item) => !data.heroes.items[item]!.blessed);
}

export function blessedItems(data: GameData): string[] {
  return Object.keys(data.heroes.items).filter((item) => data.heroes.items[item]!.blessed);
}

// The God Forge (heroes.json godForge): `sacrifice` unworn, unblessed items
// from the pack go into the fire for the blessed item `blessed`, which the
// hero must not have. The hero after, or why not.
export function godForge(data: GameData, hero: HeroState, items: readonly string[], blessed: string): HeroState {
  const def = data.heroes.items[blessed];
  if (!def?.blessed) throw new RuleError('The God Forge makes only blessed gear');
  if (handGear(hero, [blessed]).taken.length === 0) throw new RuleError(`The hero already has the ${def.name}`);
  const { sacrifice } = data.heroes.godForge;
  if (items.length !== sacrifice) throw new RuleError(`The God Forge takes ${sacrifice} pieces of gear`);
  const holy = items.find((item) => data.heroes.items[item]?.blessed);
  if (holy) throw new RuleError(`The ${data.heroes.items[holy]!.name} is blessed already: it won't go into the fire`);
  const { pack, missing } = takeFromPack(hero.inventory, items);
  if (missing) throw new RuleError(`The hero carries no ${data.heroes.items[missing]?.name ?? missing} to give (worn gear can't go into the fire)`);
  return { ...hero, inventory: [...pack, blessed] };
}
