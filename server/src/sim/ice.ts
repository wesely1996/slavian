// Frozen lakes (data/seasons.json ice, docs/mechanics/02-map-and-movement.md):
// in their season the lakes freeze. Boats keep off them; armies told to
// cross the ice, and hordes, may walk over them, each lake hex entered a
// chance to fall through and drown, all at once.
import type { GameData } from '../data/index.js';
import { hexKey } from './hex.js';
import { edgeKey, lanesOf, type Land } from './land.js';
import { createRng } from './rng.js';
import { seasonAt } from './seasons.js';
import type { PathStep } from './waves.js';

// Until when the lakes stay frozen, if they are at `at` (null: open water).
export function iceUntil(data: GameData, world: { startedAt: Date | null; speed: number }, at: Date): Date | null {
  if (!world.startedAt) return null;
  const now = seasonAt(data, world, at);
  return now.season === data.seasons.ice.season ? now.endsAt : null;
}

// The steps of `path` that walk onto a frozen lake (not along a boat's
// lane): their indices.
export function iceSteps(land: Land, path: readonly { q: number; r: number }[]): number[] {
  if (land.iceUntil === undefined) return [];
  const lanes = lanesOf(land);
  const out: number[] = [];
  for (let i = 1; i < path.length; i++) {
    const to = path[i]!;
    if (land.get(hexKey(to)) !== 'lake') continue;
    if (lanes?.has(edgeKey(path[i - 1]!, to))) continue;
    out.push(i);
  }
  return out;
}

// Whether every step onto the ice (and `lagMs` after the last, for the
// parties still to cross) comes before the thaw, the path's times counted
// from `baseAt`.
export function crossedInTime(land: Land, path: readonly PathStep[], steps: readonly number[], baseAt: number, lagMs = 0): boolean {
  if (steps.length === 0 || land.iceUntil === undefined) return true;
  return baseAt + path[steps.at(-1)!]!.atMs + lagMs < land.iceUntil;
}

// The chance that `units` crossing a lake hex together fall through.
export function drownChance(data: GameData, units: number): number {
  return Math.min(1, data.seasons.ice.drownPerUnit * Math.max(0, units));
}

// Whether a body of `units` drowns crossing `tiles` lake hexes: a roll for
// each, seeded.
export function drowns(data: GameData, units: number, tiles: number, seed: number): boolean {
  const chance = drownChance(data, units);
  if (chance <= 0) return false;
  const rng = createRng(seed >>> 0);
  for (let i = 0; i < tiles; i++) if (rng() < chance) return true;
  return false;
}

// How a horde of `units` crosses the ice: parties of at most partySize, one
// after another.
export function hordeParties(data: GameData, units: number): { size: number; count: number } {
  const size = Math.max(1, Math.min(units, data.seasons.ice.hordes.partySize));
  return { size, count: Math.max(1, Math.ceil(units / size)) };
}

// What a horde counts for a lake hex on its way (move cost): riskCost times
// a party's chance of drowning there.
export function hordeIceRisk(data: GameData, units: number): number {
  return data.seasons.ice.hordes.riskCost * drownChance(data, hordeParties(data, units).size);
}

// The parties of a horde that drown crossing `tiles` lake hexes, seeded.
export function partiesLost(data: GameData, units: number, tiles: number, seed: number): number {
  const { size, count } = hordeParties(data, units);
  let lost = 0;
  for (let p = 0; p < count; p++) {
    const inParty = p < count - 1 ? size : units - size * (count - 1);
    if (drowns(data, inParty, tiles, (seed ^ Math.imul(p + 1, 0x85ebca6b)) >>> 0)) lost++;
  }
  return lost;
}

export function iceSeed(seed: number, id: number, step: number): number {
  return (seed ^ Math.imul(id + 1, 0x9e3779b1) ^ Math.imul(step + 1, 0xc2b2ae35)) >>> 0;
}

