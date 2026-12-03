// The enemy's champions (enemy-lands.json champions): a settlement may have
// a hero or a general stationed in it, drawn by the world's seed. In a siege
// on a raid's road its garrison fights the stronger for it; beaten, it falls
// for good, and a fallen hero may leave a Svarog's Ember.
import type { GameData } from '../data/index.js';
import { createRng } from './rng.js';

export interface EnemyChampion {
  kind: 'hero' | 'general';
  name: string;
}

// Who is stationed in the settlement (null: nobody).
export function settlementChampion(data: GameData, seed: number, s: { id: number; front: string; kind: string }): EnemyChampion | null {
  const rules = data.enemyLands.champions;
  const chance = rules.chances[s.kind];
  if (!chance) return null;
  const rng = createRng((seed ^ Math.imul(s.id + 1, 0x632be5ab) ^ 0xc4a) >>> 0);
  const roll = rng();
  const kind = roll < chance.hero ? 'hero' : roll < chance.hero + chance.general ? 'general' : null;
  if (!kind) return null;
  const names = data.leaders.fronts[s.front]?.names ?? ['the champion'];
  const name = names[Math.floor(rng() * names.length)]!;
  return { kind, name: kind === 'general' ? `${rules.generalTitles[s.front] ?? 'Captain'} ${name}` : name };
}

// How much stronger the garrison fights with it.
export function championFactors(data: GameData, champion: EnemyChampion | null): { attack: number; defense: number } {
  if (!champion) return { attack: 1, defense: 1 };
  const c = data.enemyLands.champions[champion.kind];
  return { attack: 1 + c.attack, defense: 1 + c.defense };
}

// Whether a fallen hero leaves a Svarog's Ember.
export function championEmber(data: GameData, seed: number, settlementId: number, armyId: number): boolean {
  return createRng((seed ^ Math.imul(settlementId + 1, 0x2c1b3c6d) ^ Math.imul(armyId + 1, 0x297a2d39)) >>> 0)() < data.enemyLands.champions.hero.emberChance;
}
