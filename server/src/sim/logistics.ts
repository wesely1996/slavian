// Caravans and the Holy City vault. A caravan leaves its village with a
// load (or empty, to fetch from the vault), unloads at the other end and
// walks home; whatever didn't fit rides back with it.
import { fastestStep, moveCostOn, openLand, type Land } from './land.js';
import { crossingCost, type Crossing } from './crossing.js';
import { iceSteps } from './ice.js';
import type { GameData, TerrainId } from '../data/index.js';
import { RuleError } from '../errors.js';
import { findPath, hex, hexKey, type Hex } from './hex.js';
import { mapResources, RESOURCE_KINDS, settle, type ResourceLedger, type Resources } from './resources.js';
import { bonus, type Bonuses } from './research.js';
import type { PathStep } from './waves.js';

const MS_PER_HOUR = 3_600_000;
export const CARAVAN_YARD = 'caravan_yard';
export const HOLY_CITY: Hex = hex(0, 0);

export function caravansAt(data: GameData, yardLevel: number): number {
  return yardLevel * data.logistics.caravan.caravansPerYardLevel;
}

export function total(amounts: Resources): number {
  return RESOURCE_KINDS.reduce((sum, kind) => sum + amounts[kind], 0);
}

export function caravanCapacity(data: GameData, bonuses: Bonuses = {}): number {
  return Math.floor(data.logistics.caravan.capacity * (1 + bonus(bonuses, 'caravanCapacity')));
}

// Caravans needed to carry `load`; refuses empty or negative loads.
export function caravansFor(data: GameData, load: Resources, bonuses: Bonuses = {}): number {
  if (RESOURCE_KINDS.some((kind) => !Number.isInteger(load[kind]) || load[kind] < 0)) {
    throw new RuleError('Loads are whole, non-negative amounts');
  }
  const amount = total(load);
  if (amount <= 0) throw new RuleError('Nothing to carry');
  return Math.ceil(amount / caravanCapacity(data, bonuses));
}

// The road between two hexes at `hexesPerHour` on plains (terrain move
// cost slows it, less by `relief`: pathfinders along): each step is the hex
// and the ms after departure it is entered. `iceFrom`: an army told to
// cross the ice, setting out then (ms): it walks over frozen lakes, when
// it gets there before the thaw (sim/ice.ts). `crossing`: an army (or war
// band) that throws temporary bridges over rivers and, with `walls`,
// breaks through the enemy's walls (sim/edgeWalls.ts crossingCost).
export function roadRoute(
  data: GameData,
  terrain: Land,
  from: Hex,
  to: Hex,
  hexesPerHour: number,
  worldSpeed: number,
  relief = 0,
  iceFrom?: number,
  crossing?: Crossing,
): PathStep[] {
  const route = (ice: boolean): PathStep[] | null => {
    const plain = moveCostOn(data, terrain, true, relief, ice);
    const moveCost = crossing
      ? crossingCost(data, terrain, plain, openLand(terrain, crossing.walls), moveCostOn(data, openLand(terrain, crossing.walls), true, relief, ice), hexesPerHour, crossing)
      : plain;
    const path = findPath(from, to, moveCost, ice ? Math.min(fastestStep(data, terrain), data.seasons.ice.moveCost) : fastestStep(data, terrain));
    if (!path) return null;
    const msPerCost = MS_PER_HOUR / hexesPerHour / worldSpeed;
    let atMs = 0;
    return path.map((cell, i) => {
      if (i > 0) atMs += moveCost(path[i - 1]!, cell)! * msPerCost;
      return { q: cell.q, r: cell.r, atMs: Math.max(i, Math.round(atMs)) };
    });
  };
  if (iceFrom !== undefined && terrain.iceUntil !== undefined) {
    const over = route(true);
    if (over && (iceSteps(terrain, over).length === 0 || iceFrom + over.at(-1)!.atMs < terrain.iceUntil)) return over;
  }
  const path = route(false);
  if (!path) throw new RuleError('No road leads there');
  return path;
}

export function caravanRoute(
  data: GameData,
  terrain: Land,
  from: Hex,
  to: Hex,
  worldSpeed: number,
  bonuses: Bonuses = {},
): PathStep[] {
  return roadRoute(data, terrain, from, to, data.logistics.caravan.speed * (1 + bonus(bonuses, 'caravanSpeed')), worldSpeed);
}

export function vaultCapacity(data: GameData, level: number): number {
  const v = data.logistics.vault;
  return v.baseCapacity * v.capacityGrowth ** (level - 1);
}

export function vaultUpgradeCost(data: GameData, targetLevel: number): Resources {
  const v = data.logistics.vault;
  return mapResources((kind) => Math.round(v.upgradeCost[kind] * v.costGrowth ** (targetLevel - 2)));
}

export function vaultUpgradeMs(data: GameData, targetLevel: number, worldSpeed: number): number {
  const v = data.logistics.vault;
  return Math.round((v.upgradeSeconds * v.timeGrowth ** (targetLevel - 2) * 1000) / worldSpeed);
}

// Puts `load` into stores holding `amounts` up to `capacity` each; returns
// what fits and what is left over.
export function store(amounts: Resources, capacity: number, load: Resources): { amounts: Resources; leftover: Resources } {
  const stored = mapResources((kind) => Math.min(load[kind], Math.max(0, capacity - amounts[kind])));
  return {
    amounts: mapResources((kind) => amounts[kind] + stored[kind]),
    leftover: mapResources((kind) => load[kind] - stored[kind]),
  };
}

// Takes up to `request` out of `amounts`.
export function withdraw(amounts: Resources, request: Resources): { amounts: Resources; taken: Resources } {
  const taken = mapResources((kind) => Math.min(request[kind], amounts[kind]));
  return { amounts: mapResources((kind) => amounts[kind] - taken[kind]), taken };
}

// A delivery into a village's stores: settles the ledger, fills up to its
// capacity and returns what didn't fit.
export function receive(ledger: ResourceLedger, at: Date, load: Resources): { ledger: ResourceLedger; leftover: Resources } {
  const settled = settle(ledger, at);
  const stored = mapResources((kind) => Math.min(load[kind], Math.max(0, settled.capacity[kind] - settled.amounts[kind])));
  return {
    ledger: { ...settled, amounts: mapResources((kind) => settled.amounts[kind] + stored[kind]) },
    leftover: mapResources((kind) => load[kind] - stored[kind]),
  };
}

// A road taken backwards (a road home is drawn backwards from the far end):
// the same hexes from the last, timed from leaving it.
export function reversedRoute(path: readonly PathStep[]): PathStep[] {
  const total = path.at(-1)?.atMs ?? 0;
  return [...path].reverse().map((step) => ({ q: step.q, r: step.r, atMs: total - step.atMs }));
}

// A merchant caravan's cooldown (game hours, logistics.json merchant) for
// a village whose Caravan Yard is at `yardLevel`.
export function merchantCooldownHours(data: GameData, yardLevel: number): number {
  const m = data.logistics.merchant;
  return Math.max(m.minCooldownHours, m.cooldownHours - m.cooldownPerYardLevel * Math.max(0, yardLevel - 1));
}

// What a merchant caravan on `path` brings home: perHex of each resource
// for every hex out and back (its road without halts).
export function merchantEarnings(data: GameData, path: readonly PathStep[]): Resources {
  const hexes = 2 * Math.max(0, withoutHalts(path).length - 1);
  return mapResources((k) => data.logistics.merchant.perHex[k] * hexes);
}

// A road without its halts (two steps on one hex: a wait for a fire to go
// out, or a walk back from one): the way home goes straight.
export function withoutHalts(path: readonly PathStep[]): PathStep[] {
  const out: PathStep[] = [];
  let shift = 0;
  path.forEach((step, i) => {
    const before = path[i - 1];
    if (before && before.q === step.q && before.r === step.r) {
      shift += step.atMs - before.atMs;
      return;
    }
    out.push({ q: step.q, r: step.r, atMs: step.atMs - shift });
  });
  return out;
}

// Turning something on the road `elapsedMs` after it set out: it finishes
// the hex it is crossing (or turns at once where it has just come in), then
// takes `next`, a road from that hex timed from 0. The steps already taken
// stay, so whatever is drawn or turned home along it still finds them.
export function spliceRoute(path: readonly PathStep[], elapsedMs: number, next: (from: Hex) => PathStep[]): PathStep[] {
  let i = path.findIndex((step) => step.atMs >= elapsedMs);
  if (i < 0) i = path.length - 1;
  const turn = path[i]!;
  const onward = next({ q: turn.q, r: turn.r });
  return [...path.slice(0, i + 1), ...onward.slice(1).map((step) => ({ q: step.q, r: step.r, atMs: turn.atMs + step.atMs }))];
}
