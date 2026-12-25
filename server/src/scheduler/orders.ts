// Standing orders on the scheduler: every few game minutes (orders_check)
// a village with orders runs them in turn, recording what each did.
import { z } from 'zod';
import type { GameData } from '../data/index.js';
import { dispatchCaravan } from '../commands/logistics.js';
import { countVillagesOwned } from '../db/expeditions.js';
import { effectiveBonuses } from '../db/heroes.js';
import { notifyWorld } from '../db/notify.js';
import { deleteOrder, listOrders, loadOrder, recordOrderRun } from '../db/orders.js';
import type { DbClient } from '../db/pool.js';
import { loadVillage, saveVillageState, type Village } from '../db/villages.js';
import { addBought, boughtCount, type World } from '../db/worlds.js';
import { NotFoundError, RuleError } from '../errors.js';
import { hex } from '../sim/hex.js';
import { dispatchArmy } from './armies.js';
import { tell } from './notices.js';
import { CARAVAN_YARD, caravanCapacity, caravansAt, total } from '../sim/logistics.js';
import { rebuildTargets, supplyLoad, surplusLoad, trainCount, type StandingOrder } from '../sim/orders.js';
import { amountsAt, InsufficientResourcesError, mapResources, spend } from '../sim/resources.js';
import { caravansOut, grainOnTheWay } from '../db/caravans.js';
import { loadFort } from '../db/forts.js';
import { fortBonuses, grainCapacity } from '../sim/forts.js';
import { batchCompletesAt } from '../sim/training.js';
import { completeTraining, outpostHex, queueBuild, queueTraining, unitsFed, type VillageState } from '../sim/village.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';

export const ordersPayload = z.object({ villageId: z.number().int() });
export type OrdersPayload = z.infer<typeof ordersPayload>;

function checkMs(data: GameData, worldSpeed: number): number {
  return Math.round((data.orders.checkMinutes * 60_000) / worldSpeed);
}

// Makes sure the village's next orders_check is on the calendar.
export async function ensureOrdersCheck(client: DbClient, data: GameData, world: World, villageId: number, from: Date): Promise<void> {
  const { rows } = await client.query(
    `SELECT 1 FROM scheduled_events WHERE world_id = $1 AND type = 'orders_check' AND status = 'pending' AND payload @> $2::jsonb`,
    [world.id, JSON.stringify({ villageId })],
  );
  if (rows.length) return;
  const payload: OrdersPayload = { villageId };
  await scheduleEvent(client, world.id, new Date(from.getTime() + checkMs(data, world.speed)), 'orders_check', payload);
}

// One order's turn: the village state after it, and what happened.
async function runOrder(
  client: DbClient,
  data: GameData,
  world: World,
  village: Village,
  state: VillageState,
  spec: StandingOrder,
  at: Date,
): Promise<{ state: VillageState; result: string; done?: boolean }> {
  if (spec.kind === 'build') {
    // Build when affordable: queued once it can be paid for and the queue
    // has room (until then queueBuild refuses, and the order waits).
    const { state: next, queued } = queueBuild(data, state, { plot: spec.plot, ...(spec.building ? { building: spec.building } : {}) }, at, world.speed);
    await scheduleEvent(client, world.id, queued.completesAt, 'build_complete', {
      villageId: village.id,
      plot: queued.plot,
      building: queued.building,
      targetLevel: queued.targetLevel,
    });
    return { state: next, result: `Queued ${data.buildings.buildings[queued.building]?.name ?? queued.building} level ${queued.targetLevel}`, done: true };
  }
  // A march sets out at its time (order_march), not on these rounds.
  if (spec.kind === 'march') return { state, result: 'Waiting to set out' };

  if (spec.kind === 'rebuild') {
    const targets = rebuildTargets(state);
    if (!targets.length) return { state, result: 'Every outpost stands at its best' };
    const rebuilt: string[] = [];
    for (const plot of targets) {
      // Each rebuild queued keeps its place even if a later one can't be paid for.
      let step: ReturnType<typeof queueBuild>;
      try {
        step = queueBuild(data, state, { plot }, at, world.speed);
      } catch (error) {
        if (rebuilt.length === 0) throw error;
        break;
      }
      const { state: next, queued } = step;
      state = next;
      await scheduleEvent(client, world.id, queued.completesAt, 'build_complete', {
        villageId: village.id,
        plot: queued.plot,
        building: queued.building,
        targetLevel: queued.targetLevel,
      });
      const cell = outpostHex(plot)!;
      rebuilt.push(`(${cell.q}, ${cell.r})`);
    }
    return { state, result: `Rebuilding the outpost${rebuilt.length > 1 ? 's' : ''} at ${rebuilt.join(', ')}` };
  }

  if (spec.kind === 'train') {
    const name = data.units.units[spec.unit]?.name ?? spec.unit;
    const count = trainCount(spec, unitsFed(state)[spec.unit] ?? 0);
    if (count === 0) return { state, result: `${spec.target} ${name} kept` };
    const owned = await countVillagesOwned(client, world.id, village.ownerAccountId!);
    const bought = await boughtCount(client, world.id, village.ownerAccountId!, spec.unit);
    const { state: next, batch } = queueTraining(data, state, spec.unit, data.units.units[spec.unit]?.oneAtATime ? 1 : count, at, world.speed, owned, bought);
    if (data.units.units[spec.unit]?.costStep) await addBought(client, world.id, village.ownerAccountId!, spec.unit, batch.count);
    await scheduleEvent(client, world.id, batchCompletesAt(batch), 'training_complete', { villageId: village.id });
    return { state: next, result: `Training ${count} ${name}` };
  }

  const yard = state.levels[CARAVAN_YARD] ?? 0;
  if (yard < 1) throw new RuleError('Build a Caravan Yard first');
  const free = caravansAt(data, yard) - (await caravansOut(client, village.id));
  const capacity = caravanCapacity(data, await effectiveBonuses(client, data, { ...village, state }));

  if (spec.kind === 'supply') {
    const fort = await loadFort(client, spec.fortId);
    if (!fort || fort.worldId !== world.id || fort.ownerAccountId !== village.ownerAccountId) throw new RuleError('That fort is gone');
    const where = `(${fort.q}, ${fort.r})`;
    if (fort.status !== 'standing') throw new RuleError(`The store at ${where} is still being built`);
    const goal = Math.min(spec.target, grainCapacity(data, fort));
    // The fort's Caravan Yard: its caravans carry the more.
    const carry = capacity * (1 + (fortBonuses(data, fort.plots).caravanCapacity ?? 0));
    const onTheWay = await grainOnTheWay(client, fort.id);
    if (Math.floor(goal - fort.grain - onTheWay) < data.orders.supplyMinLoad) return { state, result: `${goal} grain kept at ${where}` };
    if (free <= 0) return { state, result: 'All caravans are out' };
    const grain = supplyLoad(data, { target: spec.target, stored: fort.grain, onTheWay, capacity: grainCapacity(data, fort), grain: amountsAt(state.ledger, at).grain, canCarry: free * carry });
    if (grain <= 0) return { state, result: 'Waiting for resources' };
    const load = mapResources((kind) => (kind === 'grain' ? grain : 0));
    await dispatchCaravan(client, data, world, { ...village, state }, 'deliver', { destinationVillageId: null, destinationFortId: fort.id, load }, at);
    return { state: { ...state, ledger: spend(state.ledger, at, load) }, result: `Sent ${grain} grain to ${where}` };
  }

  const load = surplusLoad(data, amountsAt(state.ledger, at), state.ledger.capacity, spec.share, free * capacity);
  if (!load) {
    return { state, result: free > 0 ? `Nothing above ${Math.round(spec.share * 100)}% of storage` : 'All caravans are out' };
  }
  await dispatchCaravan(client, data, world, { ...village, state }, 'deliver', { destinationVillageId: null, load }, at);
  return { state: { ...state, ledger: spend(state.ledger, at, load) }, result: `Sent ${total(load)} to the vault` };
}

// Runs every order of a village once. Returns whether it has any.
export async function runOrders(client: DbClient, data: GameData, world: World, villageId: number, at: Date): Promise<boolean> {
  const orders = await listOrders(client, { villageId });
  if (!orders.length) return false;
  const village = await loadVillage(client, villageId);
  let state = completeTraining(village.state, at);
  for (const order of orders) {
    let result: string;
    let done = false;
    try {
      ({ state, result, done = false } = await runOrder(client, data, world, village, state, order.spec, at));
    } catch (error) {
      if (!(error instanceof RuleError) && !(error instanceof InsufficientResourcesError)) throw error;
      result = error instanceof InsufficientResourcesError ? 'Waiting for resources' : `Waiting: ${error.message}`;
    }
    // A one-shot order carried out is done.
    if (done) await deleteOrder(client, village.id, order.id);
    else await recordOrderRun(client, order.id, result, at);
  }
  await saveVillageState(client, village.id, state);
  await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
  await notifyWorld(client, { worldId: world.id, type: 'orders' });
  return true;
}

export const marchPayload = z.object({ orderId: z.number().int() });

// A march order's time has come: the army sets out as if sent now (or the
// player hears why it couldn't); the order is done either way.
async function setOut(client: DbClient, data: GameData, world: World, orderId: number, at: Date): Promise<void> {
  const order = await loadOrder(client, orderId);
  if (!order || order.spec.kind !== 'march') return;
  await deleteOrder(client, order.villageId, order.id);
  const village = await loadVillage(client, order.villageId);
  const a = order.spec.army;
  try {
    await dispatchArmy(client, data, world, {
      homeVillageId: village.id,
      targetVillageId: a.targetVillageId,
      targetHex: a.target ? hex(a.target.q, a.target.r) : undefined,
      units: a.units,
      orders: a.orders,
      withHero: a.withHero,
      generalId: a.generalId,
      stance: a.stance,
      lastStand: a.lastStand,
      returnHome: a.returnHome,
      crossIce: a.crossIce,
      grain: a.grain,
      grainUpTo: true,
      at,
    });
    await tell(client, world, village.ownerAccountId, { kind: 'army', tier: 'digest', title: 'An army set out from {village}', body: 'It marches as you ordered.', vars: { village: village.name } }, at);
  } catch (error) {
    if (!(error instanceof RuleError) && !(error instanceof InsufficientResourcesError) && !(error instanceof NotFoundError)) throw error;
    await tell(client, world, village.ownerAccountId, { kind: 'army', tier: 'push', title: 'An army could not set out from {village}', body: '{reason}', vars: { village: village.name, reason: error.message } }, at);
  }
  await notifyWorld(client, { worldId: world.id, type: 'orders' });
  await notifyWorld(client, { worldId: world.id, type: 'armies' });
}

export const orderHandlers: HandlerRegistry = {
  async order_march({ client, data, world }, event) {
    await setOut(client, data, world, marchPayload.parse(event.payload).orderId, event.dueAt);
  },

  async orders_check({ client, data, world }, event) {
    const { villageId } = ordersPayload.parse(event.payload);
    if (!(await runOrders(client, data, world, villageId, event.dueAt))) return;
    const payload: OrdersPayload = { villageId };
    await scheduleEvent(client, world.id, new Date(event.dueAt.getTime() + checkMs(data, world.speed)), 'orders_check', payload);
  },
};
