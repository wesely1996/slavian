// Difficulty presets and group power (PLAN.md §7.6), and the group's quiet
// hours for horde arrivals (§7.2). Numbers in data/difficulty.json.
import type { Difficulty, DifficultyPreset, GameData } from '../data/index.js';
import { inQuietHours } from './notifications.js';

const MS_PER_MINUTE = 60_000;
const MINUTES_PER_DAY = 1440;

export function presetOf(data: GameData, difficulty: Difficulty): DifficultyPreset {
  return data.difficulty.presets[difficulty];
}

export interface GroupPower {
  readonly players: number;
  readonly villages: number;
  // The collective power of every fighting unit the group has (home, away,
  // training): unitPower summed.
  readonly armyPower: number;
  readonly waveIndex: number;
  // Stages of the Kalinov Bridge standing.
  readonly bridgeStages?: number;
}

// How much bigger than its base size a wave comes: the preset's scale,
// raised by villages beyond one per player and by an army stronger than
// the expected curve, between the preset's floor and cap.
export function waveFactor(data: GameData, difficulty: Difficulty, power: GroupPower): number {
  const p = presetOf(data, difficulty);
  const bridge = 1 + data.bridge.powerPerStage * (power.bridgeStages ?? 0);
  const factor = p.waveScale * strength(data, difficulty, power) * bridge;
  return Math.min(p.maxFactor, Math.max(p.floor, factor));
}

// How much stronger than expected the group is: 1, plus powerWeight for
// every village beyond one per player and for every share of army power
// beyond the expected curve.
function strength(data: GameData, difficulty: Difficulty, power: GroupPower): number {
  const p = presetOf(data, difficulty);
  const players = Math.max(1, power.players);
  const extraVillages = Math.max(0, power.villages / players - 1);
  const expected = players * data.difficulty.power.perPlayer * (1 + data.difficulty.power.growthPerWave * power.waveIndex);
  const extraArmy = Math.max(0, power.armyPower / expected - 1);
  return 1 + p.powerWeight * (extraVillages + extraArmy);
}

// How much bigger camps rising after a wave come (not the starter camps):
// the group's strength, at least 1, at most the preset's maxFactor.
export function campFactor(data: GameData, difficulty: Difficulty, power: GroupPower): number {
  return Math.min(presetOf(data, difficulty).maxFactor, Math.max(1, strength(data, difficulty, power)));
}

// One unit's share of the group's collective power (difficulty.json power.weights).
export function unitPower(data: GameData, unit: string): number {
  const def = data.units.units[unit];
  const w = data.difficulty.power.weights;
  return def ? def.attack * w.attack + def.defense * w.defense + def.health * w.health : 0;
}

// Camps rising when a wave ends: the base count times the preset's rate,
// the fraction settled by a roll.
export function campsPerWave(data: GameData, difficulty: Difficulty, roll: number): number {
  const exact = data.camps.spawn.perWave * presetOf(data, difficulty).campRate;
  return Math.floor(exact) + (roll < exact - Math.floor(exact) ? 1 : 0);
}

export interface QuietWindow {
  // Minutes after the group's local midnight.
  readonly start: number;
  readonly end: number;
  readonly utcOffsetMinutes: number;
}

// Hordes hold off while the group sleeps: an arrival inside the window
// moves to its end.
export function afterQuiet(window: QuietWindow | null, at: Date): Date {
  if (!window) return at;
  const prefs = { quietStart: window.start, quietEnd: window.end, utcOffsetMinutes: window.utcOffsetMinutes, digestHour: 0, pushOff: [] };
  if (!inQuietHours(at, prefs)) return at;
  const minute = Math.floor(at.getTime() / MS_PER_MINUTE);
  const local = (((minute + window.utcOffsetMinutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  let wait = window.end - local;
  if (wait <= 0) wait += MINUTES_PER_DAY;
  return new Date((minute + wait) * MS_PER_MINUTE);
}

// A horde's military power (difficulty.json power.weights, as for the
// group's units): each of its units' own attack, defense and health.
export function hordePower(data: GameData, front: string, composition: Readonly<Record<string, number>>): number {
  const w = data.difficulty.power.weights;
  let sum = 0;
  for (const [unit, n] of Object.entries(composition)) {
    const def = data.enemies.fronts[front as keyof typeof data.enemies.fronts]?.units[unit] ?? Object.values(data.enemies.fronts).find((f) => f?.units[unit])?.units[unit];
    if (def) sum += n * (def.attack * w.attack + def.defense * w.defense + def.health * w.health);
  }
  return sum;
}

// The least a horde comes as (difficulty.json hordeFloor), in military
// power: perPlayer x the players (at least 1) of the group's average
// player's; for a hatred band, `band` of it.
export function hordeFloorPower(data: GameData, power: Pick<GroupPower, 'players' | 'armyPower'>, band = false): number {
  const players = Math.max(1, power.players);
  const average = power.armyPower / players;
  const rules = data.difficulty.hordeFloor;
  return average * (band ? rules.band : Math.max(1, rules.perPlayer * players));
}

// A horde lifted to `needed` military power: every unit of it as many times
// more as it takes (rounded up). Unchanged when it is that strong already.
export function liftHorde(data: GameData, front: string, composition: Readonly<Record<string, number>>, needed: number): Record<string, number> {
  const power = hordePower(data, front, composition);
  if (power <= 0 || power >= needed) return { ...composition };
  const factor = needed / power;
  return Object.fromEntries(Object.entries(composition).map(([unit, n]) => [unit, Math.ceil(n * factor)]));
}

// A horde of more than `cap` troops (horde.json unitCap) keeps its power in
// better troops instead: scaled down to `cap`, its weakest troops give way,
// one at a time, to the next stronger troops of its front (any tier), until
// it is as strong as it was or none stronger is left.
export function capHorde(data: GameData, front: string, composition: Readonly<Record<string, number>>, cap: number): Record<string, number> {
  const total = Object.values(composition).reduce((sum, n) => sum + n, 0);
  if (cap <= 0 || total <= cap) return { ...composition };
  const target = hordePower(data, front, composition);
  const units = data.enemies.fronts[front as keyof typeof data.enemies.fronts]?.units ?? {};
  const powerOf = (unit: string) => hordePower(data, front, { [unit]: 1 });
  // Fewer of each, as they were mixed; what rounding leaves goes to the strongest there.
  const out: Record<string, number> = {};
  let kept = 0;
  for (const [unit, n] of Object.entries(composition)) {
    const k = Math.floor((n * cap) / total);
    if (k > 0) out[unit] = k;
    kept += k;
  }
  const present = Object.keys(composition).sort((a, b) => powerOf(b) - powerOf(a) || a.localeCompare(b));
  if (present.length) out[present[0]!] = (out[present[0]!] ?? 0) + (cap - kept);
  // The front's fighting troops, weakest first (those built on site never march).
  const ladder = Object.entries(units)
    .filter(([, def]) => def.weight > 0 || !!def.tier)
    .map(([unit]) => unit)
    .sort((a, b) => powerOf(a) - powerOf(b) || a.localeCompare(b));
  let power = hordePower(data, front, out);
  while (power < target) {
    const weakest = Object.keys(out).filter((u) => out[u]! > 0).sort((a, b) => powerOf(a) - powerOf(b) || a.localeCompare(b))[0];
    const better = weakest === undefined ? undefined : ladder.find((u) => powerOf(u) > powerOf(weakest));
    if (!weakest || !better) break;
    // As many at once as it takes, or all of the weakest.
    const gain = powerOf(better) - powerOf(weakest);
    const moved = Math.min(out[weakest]!, Math.max(1, Math.ceil((target - power) / gain)));
    out[weakest]! -= moved;
    if (out[weakest] === 0) delete out[weakest];
    out[better] = (out[better] ?? 0) + moved;
    power += moved * gain;
  }
  return out;
}

// The dark blessings a horde carries (difficulty.json hordeBlessings): as
// many as the title's `blessings`, drawn without repeats by `rng` from those
// of its own front's powers.
export function drawBlessings(data: GameData, difficulty: Difficulty, front: string, rng: () => number): string[] {
  const pool = Object.keys(data.difficulty.hordeBlessings).filter((id) => data.difficulty.hordeBlessings[id]!.fronts.includes(front)).sort();
  const out: string[] = [];
  for (let i = presetOf(data, difficulty).blessings; i > 0 && pool.length > 0; i--) out.push(pool.splice(Math.floor(rng() * pool.length), 1)[0]!);
  return out;
}

// What a horde's title and blessings add: shares of its units' attack and
// defense, its nerve and its loot.
export function hordeBoons(data: GameData, difficulty: Difficulty, blessings: readonly string[]): { attack: number; defense: number; nerve: number; loot: number } {
  const buff = presetOf(data, difficulty).unitBuff;
  const out = { attack: buff, defense: buff, nerve: 0, loot: 0 };
  for (const id of blessings) {
    const b = data.difficulty.hordeBlessings[id];
    if (!b) continue;
    out.attack += b.attack ?? 0;
    out.defense += b.defense ?? 0;
    out.nerve += b.nerve ?? 0;
    out.loot += b.loot ?? 0;
  }
  return out;
}

// Quiet hours last at most this long (minutes): the host picks the window.
export const QUIET_MAX_MINUTES = 12 * 60;

// Why a quiet window can't be set ('' when it can): it wraps midnight as
// needed, and lasts at most QUIET_MAX_MINUTES.
export function quietProblem(start: number, end: number): string {
  const span = (((end - start) % 1440) + 1440) % 1440;
  if (span === 0) return 'Quiet hours need a start and an end apart';
  if (span > QUIET_MAX_MINUTES) return `Quiet hours last at most ${QUIET_MAX_MINUTES / 60} hours`;
  return '';
}
