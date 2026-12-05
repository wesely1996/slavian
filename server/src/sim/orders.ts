// Standing orders: what each kind would do now. The scheduler applies it.
import { RuleError } from '../errors.js';
import { validateArmy, type ArmyOrders } from './armies.js';
import type { GameData, Stance } from '../data/index.js';
import { grainCapacity } from './forts.js';
import { mapResources, RESOURCE_KINDS, type Resources } from './resources.js';
import { outpostPlots, type VillageState } from './village.js';

export type StandingOrder =
  | { kind: 'train'; unit: string; batch: number; target: number }
  | { kind: 'rebuild' }
  | { kind: 'surplus'; share: number }
  // A supply route: keep the fort or supply point `fortId` stocked to
  // `target` grain, sent by caravan from the order's village.
  | { kind: 'supply'; fortId: number; target: number }
  // One-shot: build when affordable. Queues `building` on the empty slot
  // `plot` (or the plot's next level) once the village can pay and its
  // queue has room; then it is done.
  | { kind: 'build'; plot: string; building?: string | undefined }
  // One-shot: an army that sets out at `at` (ISO time), as if sent then.
  | { kind: 'march'; at: string; army: MarchArmy };

// An army a march order sends: what sending one takes.
export interface MarchArmy {
  targetVillageId: number | null;
  target?: { q: number; r: number } | undefined;
  units: Record<string, number>;
  orders: ArmyOrders;
  withHero?: boolean | undefined;
  generalId?: number | undefined;
  stance?: Stance | undefined;
  lastStand?: boolean | undefined;
  returnHome?: boolean | undefined;
  crossIce?: boolean | undefined;
  grain?: number | undefined;
}

// Orders carried out once and then done (they don't count against the
// standing orders' limit, but have their own).
export function isOneShot(order: StandingOrder): boolean {
  return order.kind === 'build' || order.kind === 'march';
}

// Standing orders a village may keep: one more every few Hall levels.
export function ordersLimit(data: GameData, hallLevel: number): number {
  return data.orders.maxPerVillage + Math.floor(hallLevel / data.orders.hallLevelsPerOrder);
}

export function validateOrder(data: GameData, order: StandingOrder): StandingOrder {
  if (order.kind === 'train') {
    if (!data.units.units[order.unit]) throw new RuleError(`Unknown unit "${order.unit}"`);
    if (!Number.isInteger(order.batch) || order.batch < 1 || order.batch > data.units.maxBatch) {
      throw new RuleError(`Batches are 1 to ${data.units.maxBatch}`);
    }
    if (!Number.isInteger(order.target) || order.target < order.batch) throw new RuleError('Keep at least one batch');
  }
  if (order.kind === 'surplus') {
    const { min, max } = data.orders.surplusShare;
    if (!(order.share >= min && order.share <= max)) {
      throw new RuleError(`Keep between ${Math.round(min * 100)}% and ${Math.round(max * 100)}% of storage`);
    }
  }
  if (order.kind === 'build' && !order.plot) throw new RuleError('Say which plot to build on');
  if (order.kind === 'march') {
    if (Number.isNaN(Date.parse(order.at))) throw new RuleError('Say when the army sets out');
    validateArmy(data, order.army.units, order.army.orders);
  }
  if (order.kind === 'supply') {
    const most = Math.max(grainCapacity(data, { kind: 'fort', plots: { storage: { kind: 'storage', level: data.forts.buildings.storage.maxLevel } } }), data.field.supplyPoint.grainCapacity);
    if (!Number.isInteger(order.target) || order.target < data.orders.supplyMinLoad || order.target > most) {
      throw new RuleError(`Keep between ${data.orders.supplyMinLoad} and ${most} grain there`);
    }
  }
  return order;
}

// The grain to send on a supply route now: what the store lacks of
// `target` (counting what is on the way), trimmed to what the village has
// and its caravans at home can carry; 0 when that is too little to bother.
export function supplyLoad(data: GameData, input: { target: number; stored: number; onTheWay: number; capacity: number; grain: number; canCarry: number }): number {
  const missing = Math.floor(Math.min(input.target, input.capacity) - input.stored - input.onTheWay);
  const load = Math.min(missing, Math.floor(input.grain), Math.floor(input.canCarry));
  return load < data.orders.supplyMinLoad ? 0 : load;
}

// How many to train now to work towards `target`, counting units at home,
// away and in training.
export function trainCount(order: { batch: number; target: number }, have: number): number {
  return Math.max(0, Math.min(order.batch, order.target - have));
}

// Outposts below the best level they ever had, with nothing queued for them.
export function rebuildTargets(state: VillageState): string[] {
  return outpostPlots(state.plots).filter((plot) => {
    const p = state.plots[plot]!;
    return p.level < (p.peak ?? p.level) && !state.queue.some((item) => item.plot === plot);
  });
}

// What lies above `share` of storage, trimmed to what the caravans at home
// can carry; null when it's too little to bother.
export function surplusLoad(
  data: GameData,
  amounts: Resources,
  capacity: Resources,
  share: number,
  canCarry: number,
): Resources | null {
  const above = mapResources((kind) => Math.max(0, Math.floor(amounts[kind] - capacity[kind] * share)));
  const total = RESOURCE_KINDS.reduce((sum, kind) => sum + above[kind], 0);
  if (total < Math.max(1, data.orders.minSurplus) || canCarry <= 0) return null;
  if (total <= canCarry) return above;
  const scale = canCarry / total;
  return mapResources((kind) => Math.floor(above[kind] * scale));
}
