// Retaliation hordes (raids.json retaliation): a front strikes back at the
// village a raid into its lands came from.
import type { GameData } from '../data/index.js';
import type { Front } from './mapgen.js';
import { fighters } from './armies.js';
import { hordePower, unitPower } from './difficulty.js';
import { composeWave, type Composition } from './waves.js';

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
