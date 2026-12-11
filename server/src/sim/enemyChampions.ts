// The enemy's champions (enemy-lands.json champions): a settlement may have
// a hero or a general stationed in it, drawn by the world's seed. In a siege
// on a raid's road its garrison fights the stronger for it; beaten, it falls
// for good, and a fallen hero may leave a Svarog's Ember.
import type { GameData } from '../data/index.js';
import { createRng } from './rng.js';
import { blessedItems } from './heroes.js';

export interface EnemyChampion {
  kind: 'hero' | 'general';
  name: string;
  // A blessed item a hero carries late in the run (heroes.json), or null.
  blessed?: string | null;
}

// Who is stationed in the settlement (null: nobody), on the run's game
// `day` (late in the run a hero may carry a blessed item).
export function settlementChampion(data: GameData, seed: number, s: { id: number; front: string; kind: string }, day = 0): EnemyChampion | null {
  const rules = data.enemyLands.champions;
  const chance = rules.chances[s.kind];
  if (!chance) return null;
  const rng = createRng((seed ^ Math.imul(s.id + 1, 0x632be5ab) ^ 0xc4a) >>> 0);
  const roll = rng();
  const kind = roll < chance.hero ? 'hero' : roll < chance.hero + chance.general ? 'general' : null;
  if (!kind) return null;
  const names = data.leaders.fronts[s.front]?.names ?? ['the champion'];
  const name = names[Math.floor(rng() * names.length)]!;
  if (kind === 'general') return { kind, name: `${rules.generalTitles[s.front] ?? 'Captain'} ${name}` };
  return { kind, name, blessed: championBlessed(data, seed, s.id, day) };
}

// The blessed item an enemy hero carries on game `day`, if any: none before
// fromDay; then chance, perDay more each day, at most maxChance.
export function championBlessed(data: GameData, seed: number, id: number, day: number): string | null {
  const rules = data.enemyLands.champions.hero.blessed;
  if (day < rules.fromDay) return null;
  const items = blessedItems(data).sort();
  if (items.length === 0) return null;
  const rng = createRng((seed ^ Math.imul(id + 1, 0x51ed270b) ^ 0xb1e55) >>> 0);
  if (rng() >= Math.min(rules.maxChance, rules.chance + rules.perDay * (day - rules.fromDay))) return null;
  return items[Math.floor(rng() * items.length)]!;
}

// How much stronger the garrison fights with it.
export function championFactors(data: GameData, champion: EnemyChampion | null): { attack: number; defense: number } {
  if (!champion) return { attack: 1, defense: 1 };
  const c = data.enemyLands.champions[champion.kind];
  const blessed = champion.blessed ? data.enemyLands.champions.hero.blessed : { attack: 0, defense: 0 };
  return { attack: 1 + c.attack + blessed.attack, defense: 1 + c.defense + blessed.defense };
}

// Whether a fallen hero leaves a Svarog's Ember.
export function championEmber(data: GameData, seed: number, settlementId: number, armyId: number): boolean {
  return createRng((seed ^ Math.imul(settlementId + 1, 0x2c1b3c6d) ^ Math.imul(armyId + 1, 0x297a2d39)) >>> 0)() < data.enemyLands.champions.hero.emberChance;
}
