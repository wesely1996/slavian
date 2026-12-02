import { loadFort } from '../db/forts.js';
import { deleteOrder, insertOrder, listOrders, type StoredOrder } from '../db/orders.js';
import { authorize } from '../db/delegations.js';
import { notifyWorld } from '../db/notify.js';
import type { Db } from '../db/pool.js';
import { loadVillage, type Village } from '../db/villages.js';
import { NotFoundError, RuleError } from '../errors.js';
import type { SchedulerDeps } from '../scheduler/events.js';
import { ensureOrdersCheck, runOrders } from '../scheduler/orders.js';
import { withWorld } from '../scheduler/world.js';
import { isOneShot, ordersLimit, validateOrder, type StandingOrder } from '../sim/orders.js';
import { scheduleEvent } from '../scheduler/events.js';
import { HALL } from '../sim/village.js';

interface OrderInput {
  accountId: number;
  villageId: number;
  now: Date;
}

async function worldOf(db: Db, villageId: number): Promise<number> {
  const { rows } = await db.query<{ world_id: number }>('SELECT world_id FROM villages WHERE id = $1', [villageId]);
  if (!rows[0]) throw new NotFoundError(`Village ${villageId} not found`);
  return rows[0].world_id;
}

// Places a standing order and runs it right away; it then runs every few
// game minutes until cancelled.
export async function placeOrderCommand(
  db: Db,
  deps: SchedulerDeps,
  input: OrderInput & { spec: StandingOrder },
): Promise<{ village: Village; order: StoredOrder }> {
  const worldId = await worldOf(db, input.villageId);
  return withWorld(db, worldId, input.now, deps, async (client, world) => {
    const village = await loadVillage(client, input.villageId);
    await authorize(client, { worldId, ownerAccountId: village.ownerAccountId, actorAccountId: input.accountId, at: input.now, action: 'placed a standing order', villageId: village.id });
    const spec = validateOrder(deps.data, input.spec);
    const existing = await listOrders(client, { villageId: village.id });
    // One-shot orders have a limit of their own.
    const oneShot = isOneShot(spec);
    const counted = existing.filter((o) => isOneShot(o.spec) === oneShot).length;
    if (oneShot) {
      if (counted >= deps.data.orders.oneShotMax) throw new RuleError(`A village keeps at most ${deps.data.orders.oneShotMax} orders waiting to be carried out`);
    } else {
      const limit = ordersLimit(deps.data, village.state.levels[HALL] ?? 0);
      if (counted >= limit) throw new RuleError(`A village keeps at most ${limit} standing orders; a bigger Elder's Hall keeps more`);
    }
    if (spec.kind === 'march') {
      const at = new Date(spec.at);
      if (at <= input.now) throw new RuleError('Pick a time still to come');
      if (at.getTime() - input.now.getTime() > deps.data.orders.marchMaxHours * 3_600_000) throw new RuleError(`An army sets out at most ${deps.data.orders.marchMaxHours} hours ahead`);
    }
    if (spec.kind === 'build' && existing.some((o) => o.spec.kind === 'build' && o.spec.plot === spec.plot)) throw new RuleError('That plot already has an order waiting; cancel it first');
    if (spec.kind === 'supply') {
      const fort = await loadFort(client, spec.fortId);
      if (!fort || fort.worldId !== worldId || fort.ownerAccountId !== village.ownerAccountId) throw new RuleError('No fort or supply point of yours there');
    }
    const same = !oneShot && existing.find(
      (o) =>
        o.spec.kind === spec.kind &&
        (spec.kind !== 'train' || (o.spec.kind === 'train' && o.spec.unit === spec.unit)) &&
        (spec.kind !== 'supply' || (o.spec.kind === 'supply' && o.spec.fortId === spec.fortId)),
    );
    if (same) throw new RuleError('This village already has that order; cancel it first');
    const order = await insertOrder(client, { worldId, villageId: village.id, spec, createdAt: input.now });
    if (spec.kind === 'march') await scheduleEvent(client, worldId, new Date(spec.at), 'order_march', { orderId: order.id });
    await runOrders(client, deps.data, world, village.id, input.now);
    await ensureOrdersCheck(client, deps.data, world, village.id, input.now);
    // (A build order carried out at once is done already.)
    const ran = (await listOrders(client, { villageId: village.id })).find((o) => o.id === order.id) ?? { ...order, lastResult: 'Done', lastRunAt: input.now };
    return { village: await loadVillage(client, village.id), order: ran };
  });
}

export async function cancelOrderCommand(db: Db, deps: SchedulerDeps, input: OrderInput & { orderId: number }): Promise<void> {
  const worldId = await worldOf(db, input.villageId);
  await withWorld(db, worldId, input.now, deps, async (client) => {
    const village = await loadVillage(client, input.villageId);
    await authorize(client, { worldId, ownerAccountId: village.ownerAccountId, actorAccountId: input.accountId, at: input.now, action: 'cancelled a standing order', villageId: village.id });
    if (!(await deleteOrder(client, village.id, input.orderId))) throw new NotFoundError('No such order');
    await notifyWorld(client, { worldId, type: 'orders' });
  });
}
