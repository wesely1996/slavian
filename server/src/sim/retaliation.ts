// Retaliation hordes (raids.json retaliation): a front strikes back at the
// village a raid into its lands came from.
import type { GameData } from '../data/index.js';
import type { Front } from './mapgen.js';
import { fighters } from './armies.js';
import { hordePower, unitPower } from './difficulty.js';
import { composeWave, type Composition } from './waves.js';
import type { RaidBattleEntry } from '../db/armies.js';

// The military power of an army's fighters (difficulty.json power.weights).
export function armyPower(data: GameData, units: Readonly<Record<string, number>>): number {
  let sum = 0;
  for (const [unit, n] of Object.entries(fighters(data, units))) sum += n * unitPower(data, unit);
  return sum;
}

// How strong the retaliation comes, as a share of the raiding army's power:
// minShare with no hatred, rising evenly to maxShare at fullHatred or more.
export function retaliationShare(data: GameData, hatred: number): number {
  const r = data.raids.retaliation;
  return r.minShare + (r.maxShare - r.minShare) * Math.min(1, Math.max(0, hatred) / r.fullHatred);
}

// A horde of the front's troops, mixed as its horde of `index` would be,
// scaled to `power` (at least one fighter while there is any power).
export function hordeOfPower(data: GameData, front: Front, index: number, seed: number, players: number, power: number): Composition {
  const base = composeWave(data, front, index, 20, seed, players);
  const basePower = hordePower(data, front, base);
  if (basePower <= 0 || power <= 0) return {};
  const factor = power / basePower;
  const out: Composition = {};
  for (const [unit, n] of Object.entries(base)) {
    const k = Math.round(n * factor);
    if (k > 0) out[unit] = k;
  }
  if (Object.keys(out).length === 0) {
    const [most] = Object.entries(base).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]!;
    out[most] = 1;
  }
  return out;
}

// How a raid's battles call down a retaliation: the k-th battle won rolls
// k x chanceStep (at most 1); winning the stronghold of a raid of the full
// depth (`deepest`; a front map's seat) always hits. The first hit calls it
// down, each later one makes it powerStep stronger. Returns the hits.
export function retaliationHits(
  data: GameData,
  battles: readonly Pick<RaidBattleEntry, 'won' | 'stronghold'>[],
  deepest: boolean,
  rng: () => number,
): number {
  let won = 0;
  let hits = 0;
  for (const b of battles) {
    if (!b.won) continue;
    won++;
    const roll = rng();
    if ((b.stronghold && deepest) || roll < Math.min(1, won * data.raids.retaliation.chanceStep)) hits++;
  }
  return hits;
}

// The power a retaliation is sized from: the raid's, stronger for each hit after the first.
export function hitsPower(data: GameData, power: number, hits: number): number {
  return hits > 0 ? power * (1 + data.raids.retaliation.powerStep * (hits - 1)) : 0;
}
