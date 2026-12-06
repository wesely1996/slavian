// Getting across what stands in a march's way when nothing else will do
// (data/field.json): a river with no bridge on a temporary bridge thrown
// across (bridge.temporary), a lake swum (swim; not war bands), and
// the enemy's walls broken down (edgeWalls breakHours). Each takes its
// hours on the road, weighed against going round, and leaves the troops
// the weaker for a while once across. Armies, raids and war bands; hordes
// bridge rivers and swim lakes in their own road planning (sim/waves.ts
// routeOnce).
import type { GameData } from '../data/index.js';
import { wallBreakHours } from './edgeWalls.js';
import { hex, hexKey, type StepCost } from './hex.js';
import { canCross, edgeKey, type Land } from './land.js';
import { combatants } from './scouting.js';

const MS_PER_HOUR = 3_600_000;

export interface Crossing {
  // It breaks through the enemy's walls (an army with fighters in it).
  readonly walls: boolean;
  // It swims lakes (the players' armies).
  readonly swim: boolean;
}

// How a players' army gets across: it swims lakes, and with fighters in it
// breaks through the enemy's walls (scouts alone go round).
export function armyCrossing(data: GameData, units: Readonly<Record<string, number>>): Crossing {
  return { walls: Object.values(combatants(data, units)).some((n) => n > 0), swim: true };
}

// A war band's: it bridges rivers, its own walls are no bar (bandLand), the
// players' are, and lakes it goes round.
export const BAND_CROSSING: Crossing = { walls: false, swim: false };

// The game hours it takes to get over the edge from `from` to `to` that
// way (0: nothing in the way but the ground).
export function crossingHours(data: GameData, land: Land, from: { q: number; r: number }, to: { q: number; r: number }, crossing: Crossing): number {
  const key = edgeKey(hex(from.q, from.r), hex(to.q, to.r));
  const river = land.blocked?.has(key) ? data.field.bridge.temporary.hours : 0;
  const walls = crossing.walls ? wallBreakHours(data, (land.walls?.get(key) ?? []).filter((w) => w.enemy)) : 0;
  return river + walls;
}

// The step cost of such a march at `hexesPerHour`: `moveCost` where it
// goes freely; else `open` (the move cost on `openLand`, sim/land.ts
// openLand) plus the hours it takes to get across, in road cost; into a
// lake, with `swim`, the hours the swim takes (swim.hours a lake hex).
export function crossingCost(
  data: GameData,
  land: Land,
  moveCost: StepCost,
  openLand: Land,
  open: StepCost,
  hexesPerHour: number,
  crossing: Crossing,
): StepCost {
  return (from, to) => {
    const cost = moveCost(from, to);
    if (cost !== null) return cost;
    let through = open(from, to);
    if (through === null && crossing.swim && land.get(hexKey(to)) === 'lake' && canCross(openLand, from, to)) through = data.field.swim.hours * hexesPerHour;
    return through === null ? null : through + crossingHours(data, land, from, to, crossing) * hexesPerHour;
  };
}

// How much weaker those on the road `path` (set out on at `departs`) fight
// at `at` for how they last got across, and until when: for `weakHours`
// after coming off a temporary bridge (bridge.temporary) or out of a lake
// they swam (swim), the worse of the two (null: neither). A frozen lake
// walked or a lake sailed is no swim. Armies and hordes alike.
export function crossingSpell(
  data: GameData,
  land: Land,
  path: readonly { q: number; r: number; atMs: number }[],
  departs: Date,
  at: Date,
  worldSpeed: number,
): { weakness: number; until: Date } | null {
  const since = at.getTime() - departs.getTime();
  let spell: { weakness: number; until: Date } | null = null;
  for (let i = 1; i < path.length; i++) {
    const step = path[i]!;
    if (step.atMs > since) break;
    const prev = path[i - 1]!;
    const key = edgeKey(hex(prev.q, prev.r), hex(step.q, step.r));
    const swum = land.get(hexKey(hex(prev.q, prev.r))) === 'lake' && land.get(hexKey(hex(step.q, step.r))) !== 'lake'
      && !land.lanes?.has(key) && !(land.iceUntil !== undefined && departs.getTime() + step.atMs < land.iceUntil);
    const rules = swum ? { weakness: data.field.swim.weakness, hours: data.field.swim.weakHours } : land.blocked?.has(key) ? { weakness: data.field.bridge.temporary.vulnerability, hours: data.field.bridge.temporary.weakHours } : null;
    if (!rules) continue;
    const until = departs.getTime() + step.atMs + (rules.hours * MS_PER_HOUR) / worldSpeed;
    if (until < at.getTime() || (spell && spell.weakness >= rules.weakness)) continue;
    spell = { weakness: rules.weakness, until: new Date(until) };
  }
  return spell;
}

// How much weaker those on `path` fight at `at` for how they got across.
export function crossingWeakness(
  data: GameData,
  land: Land,
  path: readonly { q: number; r: number; atMs: number }[],
  departs: Date,
  at: Date,
  worldSpeed: number,
): number {
  return crossingSpell(data, land, path, departs, at, worldSpeed)?.weakness ?? 0;
}

// A battle's horde that much weaker while the spell lasts (BattleSetup
// crossing): its unit stats at `at`.
export function spellAt(spell: { weakness: number; until: string } | undefined, at: Date): number {
  return spell && at.getTime() < new Date(spell.until).getTime() ? spell.weakness : 0;
}

// Whether the step into `to` comes off a temporary bridge: a river with no
// bridge between.
export function overTemporaryBridge(land: Land, from: { q: number; r: number }, to: { q: number; r: number }): boolean {
  return !!land.blocked?.has(edgeKey(hex(from.q, from.r), hex(to.q, to.r)));
}

// `stats` that much weaker in attack and defense.
export function weakened<S extends { attack: number; defense: number }>(stats: (unit: string) => S, weakness: number): (unit: string) => S {
  if (weakness <= 0) return stats;
  return (unit) => {
    const s = stats(unit);
    return { ...s, attack: s.attack * (1 - weakness), defense: s.defense * (1 - weakness) };
  };
}
