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
