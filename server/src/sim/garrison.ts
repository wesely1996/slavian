// The Garrison (buildings.json garrison): the village's own defenders, who
// never leave it and take no army slots. Its level keeps militia; its
// modules (kind 'module', plots "m:<module>", levels of their own) keep
// trained defenders or strengthen those who defend the village. The fallen
// muster back a share every few game hours while the village has grain.
import type { GameData } from '../data/index.js';
import { bonus, type Bonuses } from './research.js';

type Units = Readonly<Record<string, number>>;

export const GARRISON = 'garrison';
export const MILITIA = 'militia';
export const SLINGER = 'militia_slinger';
const MODULE_PREFIX = 'm:';

// A module's plot.
export function modulePlot(module: string): string {
  return `${MODULE_PREFIX}${module}`;
}

// The module a plot holds, or null for any other plot.
export function moduleOfPlot(data: GameData, plot: string): string | null {
  if (!plot.startsWith(MODULE_PREFIX)) return null;
  const module = plot.slice(MODULE_PREFIX.length);
  return data.buildings.buildings[module]?.kind === 'module' ? module : null;
}

// Every module there is.
export function modules(data: GameData): string[] {
  return Object.keys(data.buildings.buildings).filter((id) => data.buildings.buildings[id]!.kind === 'module');
}

// The militia a Garrison of this level keeps: slingerShare of them (rounded
// down) slingers, the rest militia.
export function militiaAt(data: GameData, level: number): Record<string, number> {
  const rules = data.buildings.garrison;
  const count = level > 0 ? (rules.militia[Math.min(level, rules.militia.length) - 1] ?? 0) : 0;
  const slingers = Math.floor(count * rules.slingerShare);
  const out: Record<string, number> = {};
  if (count - slingers > 0) out[MILITIA] = count - slingers;
  if (slingers > 0) out[SLINGER] = slingers;
  return out;
}

// The full complement of defenders for these building levels: the
// Garrison's militia and its modules' defenders (defenders x level x
// defenderGrowth^(level-1), rounded). None without a Garrison.
export function defendersWanted(data: GameData, levels: Readonly<Record<string, number>>): Record<string, number> {
  const level = levels[GARRISON] ?? 0;
  if (level <= 0) return {};
  const out = militiaAt(data, level);
  for (const module of modules(data)) {
    const at = levels[module] ?? 0;
    const per = data.buildings.buildings[module]!.defenders;
    if (at <= 0 || !per) continue;
    const scale = at * data.buildings.garrison.defenderGrowth ** (at - 1);
    for (const [unit, n] of Object.entries(per)) {
      const count = Math.round(n * scale);
      if (count > 0) out[unit] = (out[unit] ?? 0) + count;
    }
  }
  return out;
}

function total(units: Units): number {
  return Object.values(units).reduce((a, b) => a + b, 0);
}

// How many come back each muster: musterShare (plus the Muster Hall's
// garrison.muster) of the full complement, at least one.
export function musterCount(data: GameData, wanted: Units, bonuses: Bonuses): number {
  const share = data.buildings.garrison.musterShare + bonus(bonuses, 'garrison.muster');
  return Math.max(1, Math.round(total(wanted) * share));
}

// The defenders after `count` come back, one at a time, each the kind most
// short of the complement (in its order on a tie); those beyond it (a
// module torn down) go.
export function musterDefenders(wanted: Units, defenders: Units, count: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [unit, n] of Object.entries(defenders)) if (n > 0 && (wanted[unit] ?? 0) > 0) out[unit] = Math.min(n, wanted[unit]!);
  for (let i = 0; i < count; i++) {
    let best: string | null = null;
    let short = 0;
    for (const unit of Object.keys(wanted)) {
      const gap = wanted[unit]! - (out[unit] ?? 0);
      if (gap > short) {
        best = unit;
        short = gap;
      }
    }
    if (!best) break;
    out[best] = (out[best] ?? 0) + 1;
  }
  return out;
}

// Grain the defenders eat a game hour (world speed 1).
export function defenderUpkeep(data: GameData, defenders: Units | undefined): number {
  return total(defenders ?? {}) * data.buildings.garrison.upkeepPerDefender;
}
