// Mercenaries (units.json mercenaries): the Mercenary Camp's troops. Each
// copies a unit of the player's own (its `mercenary`) at a dearer price and
// upkeep, takes no army slots and leaves when its village's grain runs out.
// A bandit camp can be hired whole.
import type { GameData } from '../data/index.js';
import { mapResources, type Resources } from './resources.js';

type Units = Readonly<Record<string, number>>;

export function isMercenary(data: GameData, unit: string): boolean {
  return Boolean(data.units.units[unit]?.mercenary);
}

// The mercenaries among these units.
export function mercenariesOf(data: GameData, units: Units): Record<string, number> {
  return Object.fromEntries(Object.entries(units).filter(([unit, n]) => n > 0 && isMercenary(data, unit)));
}

// The first tier, or the second (the unit it copies needs a building of
// level 4 to 6).
function mercenaryTier(data: GameData, unit: string): number {
  const base = data.units.units[data.units.units[unit]?.mercenary ?? ''];
  return (base?.requiresLevel ?? 1) >= 4 ? 2 : 1;
}

// The mercenary an enemy soldier of this family and tier becomes when its
// camp is hired: of the second tier for the enemy's second tier and above,
// where the family has one.
export function mercenaryFor(data: GameData, family: string, tier: number): string | null {
  const ofFamily = Object.keys(data.units.units)
    .filter((unit) => isMercenary(data, unit) && data.units.units[unit]!.family === family)
    .sort((a, b) => mercenaryTier(data, a) - mercenaryTier(data, b) || data.units.units[a]!.requiresLevel - data.units.units[b]!.requiresLevel);
  if (!ofFamily.length) return null;
  return (tier >= 2 ? ofFamily.find((unit) => mercenaryTier(data, unit) === 2) : undefined) ?? ofFamily[0]!;
}

// What hiring a bandit camp of this front brings and costs: each soldier
// becomes the mercenary of its family, at hireFactor times its price.
// Null if some soldier has no mercenary to become.
export function hireOffer(data: GameData, front: string, camp: Units): { units: Record<string, number>; cost: Resources } | null {
  const enemies = data.enemies.fronts[front as keyof typeof data.enemies.fronts]?.units ?? {};
  const units: Record<string, number> = {};
  for (const [unit, count] of Object.entries(camp)) {
    if (count <= 0) continue;
    const def = enemies[unit];
    const merc = def ? mercenaryFor(data, def.family, def.tier ?? 1) : null;
    if (!merc) return null;
    units[merc] = (units[merc] ?? 0) + count;
  }
  if (!Object.keys(units).length) return null;
  const factor = data.units.mercenaries.hireFactor;
  const cost = mapResources((kind) => Math.round(Object.entries(units).reduce((sum, [unit, n]) => sum + data.units.units[unit]!.cost[kind] * n, 0) * factor));
  return { units, cost };
}

// Of `count` mercenaries leaving unfed, how many set up a bandit camp.
export function deserterCampSize(data: GameData, count: number): number {
  return Math.round(count * data.units.mercenaries.campShare);
}
