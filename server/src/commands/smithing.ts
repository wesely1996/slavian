// The Blacksmith (data/smithing.json): a player starts forging an
// improvement for one of their units, from a village with a Blacksmith,
// paid from its stores; one at a time per player, more waiting in a queue
// (paid when queued, timed when they begin).
import type { Db } from '../db/pool.js';
import { listMembers, setSmithing, type Member } from '../db/worlds.js';
import { notifyWorld } from '../db/notify.js';
import { NotFoundError, RuleError } from '../errors.js';
import type { SchedulerDeps } from '../scheduler/events.js';
import { withWorld } from '../scheduler/world.js';
import { receive } from '../sim/logistics.js';
import { spend } from '../sim/resources.js';
import { BLACKSMITH, nextSmithLevel, smithCost, type SmithQueued, type SmithWork } from '../sim/smithing.js';
import { beginSmithing } from '../scheduler/smithing.js';
import type { SmithLine } from '../data/index.js';
import { loadVillage, saveVillageState, type Village } from '../db/villages.js';
import { ownVillageCommand, type VillageCommandInput } from './village.js';
import type { Resources } from '../sim/resources.js';

export async function startSmithingCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { unit: string; line: string },
): Promise<{ village: Village; work: SmithWork | null; queued: SmithQueued | null }> {
  const { village, result } = await ownVillageCommand<{ work: SmithWork | null; queued: SmithQueued | null }>(db, deps, { ...input, action: 'set the Blacksmith to work' }, async ({ client, world, village }) => {
    const smithy = village.state.levels[BLACKSMITH] ?? 0;
    if (smithy < 1) throw new RuleError('Build a Blacksmith first');
    const member = (await listMembers(client, world.id)).find((m) => m.accountId === village.ownerAccountId);
    if (!member) throw new RuleError('Only a member of this world can forge');
    const busy = member.smithWork !== null;
    if (busy && member.smithQueue.length >= deps.data.smithing.queueMax) throw new RuleError(`At most ${deps.data.smithing.queueMax} improvements can wait in the Blacksmith's queue`);
    const ahead = [...(member.smithWork ? [member.smithWork] : []), ...member.smithQueue];
    const level = nextSmithLevel(deps.data, member.smithing, input.unit, input.line, smithy, ahead);
    const line = input.line as SmithLine;
    // Blessed by the forge god: cheaper and quicker for everyone.
    const cost = smithCost(deps.data, input.unit, line, level, !!world.blessings.forge);
    const ledger = spend(village.state.ledger, input.now, cost);
    const job = { unit: input.unit, line, level, villageId: village.id };
    if (busy) {
      const queued: SmithQueued = { ...job, cost };
      await setSmithing(client, world.id, member.accountId, member.smithing, member.smithWork, [...member.smithQueue, queued]);
      await notifyWorld(client, { worldId: world.id, type: 'world' });
      return { state: { ...village.state, ledger }, result: { work: null, queued } };
    }
    const work = await beginSmithing(client, deps.data, world, member.accountId, job, input.now, village);
    await setSmithing(client, world.id, member.accountId, member.smithing, work, member.smithQueue);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
    return { state: { ...village.state, ledger }, result: { work, queued: null } };
  });
  return { village, ...result };
}

// Takes an improvement off the Blacksmith's queue (`index`, 0 the first
// waiting), giving what it cost back to the village that paid; not one a
// later queued level of the same line builds on.
export async function cancelSmithingCommand(
  db: Db,
  deps: SchedulerDeps,
  input: { worldId: number; accountId: number; index: number; now: Date },
): Promise<{ refund: Resources; queue: SmithQueued[] }> {
  return withWorld(db, input.worldId, input.now, deps, async (client, world) => {
    const member: Member | undefined = (await listMembers(client, world.id)).find((m) => m.accountId === input.accountId);
    const job = member?.smithQueue[input.index];
    if (!member || !job) throw new NotFoundError('No such improvement waits in the queue');
    if (member.smithQueue.some((w, i) => i > input.index && w.unit === job.unit && w.line === job.line)) {
      throw new RuleError('A later improvement in the queue builds on this one; cancel that first');
    }
    const queue = member.smithQueue.filter((_, i) => i !== input.index);
    await setSmithing(client, world.id, member.accountId, member.smithing, member.smithWork, queue);
    const village = await loadVillage(client, job.villageId).catch(() => null);
    if (village && village.ownerAccountId === input.accountId && !village.ruin) {
      await saveVillageState(client, village.id, { ...village.state, ledger: receive(village.state.ledger, input.now, job.cost).ledger });
      await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
    }
    await notifyWorld(client, { worldId: world.id, type: 'world' });
    return { refund: job.cost, queue };
  });
}
