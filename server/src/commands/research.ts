// The research queue (data/research.json queueMax): techs waiting behind
// the one the group's scholars are on, each paid in full when queued (its
// resources from the queuing village, its embers from the queuer). The
// next begins once the scholars are free and the group has the research.
import { worldStagesStanding } from '../db/bridges.js';
import { notifyWorld } from '../db/notify.js';
import type { Db } from '../db/pool.js';
import { deleteQueuedTech, insertQueuedTech, listResearch, listResearchQueue, type QueuedTech } from '../db/research.js';
import { listScrolls } from '../db/sites.js';
import { loadVillage, saveVillageState, type Village } from '../db/villages.js';
import { addEmbers, addResearchEmbers, getWorld, memberEmbers, researchEmbers, setResearchGoal, setResearchShare, spendEmbers } from '../db/worlds.js';
import { NotFoundError, RuleError } from '../errors.js';
import type { SchedulerDeps } from '../scheduler/events.js';
import { advanceResearch, beginIfReady, ensureTithe, groupKnown } from '../scheduler/research.js';
import { withWorld } from '../scheduler/world.js';
import { receive } from '../sim/logistics.js';
import { ACADEMY, researchProblem } from '../sim/research.js';
import { spend } from '../sim/resources.js';
import { ownVillageCommand, type VillageCommandInput } from './village.js';

export async function queueResearchCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { tech: string },
): Promise<{ village: Village; queued: QueuedTech }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'queued research' }, async ({ client, world, village }) => {
    const def = deps.data.research.techs[input.tech];
    if (!def) throw new RuleError(`Unknown tech "${input.tech}"`);
    const queue = await listResearchQueue(client, world.id);
    if (queue.length >= deps.data.research.queueMax) throw new RuleError(`At most ${deps.data.research.queueMax} techs can wait in the queue`);
    const underWay = (await listResearch(client, world.id)).filter((e) => e.status !== 'done').map((e) => e.tech);
    if (underWay.includes(input.tech)) throw new RuleError(`The scholars are already on ${def.name}`);
    if (queue.some((q) => q.tech === input.tech)) throw new RuleError(`${def.name} is already in the queue`);
    // What comes before it in the queue counts as known for its requirements.
    const problem = researchProblem(deps.data, input.tech, {
      academyLevel: village.state.levels[ACADEMY] ?? 0,
      done: new Set([...(await groupKnown(client, world.id)), ...underWay, ...queue.map((q) => q.tech)]),
      researching: false,
      scrolls: new Set((await listScrolls(client, world.id)).map((s) => s.scroll)),
      bridgeStages: await worldStagesStanding(client, world.id),
    });
    if (problem) throw new RuleError(problem);
    const ledger = spend(village.state.ledger, input.now, def.cost);
    const embers = def.embers ?? 0;
    if (embers > 0 && !(await spendEmbers(client, world.id, village.ownerAccountId, embers))) {
      throw new RuleError(`${def.name} takes ${embers} Svarog's Ember; you have ${await memberEmbers(client, world.id, village.ownerAccountId)}`);
    }
    const queued = await insertQueuedTech(client, {
      worldId: world.id,
      accountId: village.ownerAccountId!,
      villageId: village.id,
      tech: input.tech,
      cost: def.cost,
      embers,
      queuedAt: input.now,
    });
    // Its stores are paid before the next tech may begin.
    await saveVillageState(client, village.id, { ...village.state, ledger });
    await advanceResearch(client, deps.data, world, input.now);
    await notifyWorld(client, { worldId: world.id, type: 'research' });
    if (embers > 0) await notifyWorld(client, { worldId: world.id, type: 'world' });
    return { state: (await loadVillage(client, village.id)).state, result: queued };
  });
  return { village, queued: result };
}

// Takes a tech the caller queued off the queue, giving back what it cost;
// not one a later queued tech needs.
export async function cancelQueuedResearchCommand(
  db: Db,
  deps: SchedulerDeps,
  input: { worldId: number; accountId: number; id: number; now: Date },
): Promise<{ queue: QueuedTech[] }> {
  return withWorld(db, input.worldId, input.now, deps, async (client, world) => {
    const queue = await listResearchQueue(client, world.id);
    const at = queue.findIndex((q) => q.id === input.id);
    const entry = queue[at];
    if (!entry) throw new NotFoundError('No such tech waits in the queue');
    if (entry.accountId !== input.accountId) throw new RuleError('Only whoever queued it can take it off');
    const needing = queue.slice(at + 1).find((q) => deps.data.research.techs[q.tech]?.requires.includes(entry.tech));
    if (needing) throw new RuleError(`${deps.data.research.techs[needing.tech]!.name} later in the queue needs it; take that off first`);
    await deleteQueuedTech(client, entry.id);
    const village = entry.villageId === null ? null : await loadVillage(client, entry.villageId).catch(() => null);
    if (village && village.ownerAccountId === input.accountId && !village.ruin) {
      await saveVillageState(client, village.id, { ...village.state, ledger: receive(village.state.ledger, input.now, entry.cost).ledger });
      await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
    }
    if (entry.embers > 0) {
      await addEmbers(client, world.id, input.accountId, entry.embers);
      await notifyWorld(client, { worldId: world.id, type: 'world' });
    }
    await notifyWorld(client, { worldId: world.id, type: 'research' });
    return { queue: queue.filter((q) => q.id !== entry.id) };
  });
}

// A member's research goal (research.json goals): any tech the group does
// not know yet (null: none). The scholars take up the next tech for the
// goals at once if they are free.
export async function setResearchGoalCommand(
  db: Db,
  deps: SchedulerDeps,
  input: { accountId: number; worldId: number; tech: string | null; now: Date },
): Promise<void> {
  await withWorld(db, input.worldId, input.now, deps, async (client) => {
    if (input.tech !== null) {
      if (!deps.data.research.techs[input.tech]) throw new RuleError(`Unknown tech "${input.tech}"`);
      if ((await groupKnown(client, input.worldId)).includes(input.tech)) throw new RuleError(`${deps.data.research.techs[input.tech]!.name} is already known`);
    }
    await setResearchGoal(client, input.worldId, input.accountId, input.tech, input.now);
    const world = await getWorld(client, input.worldId);
    await advanceResearch(client, deps.data, world, input.now);
    await notifyWorld(client, { worldId: input.worldId, type: 'research' });
    await notifyWorld(client, { worldId: input.worldId, type: 'world' });
  });
}

// The share (percent) of a member's villages' production given to the
// research: 0 to research.json share.max, in steps of share.step.
export async function setResearchShareCommand(
  db: Db,
  deps: SchedulerDeps,
  input: { accountId: number; worldId: number; share: number; now: Date },
): Promise<void> {
  const rules = deps.data.research.share;
  if (!Number.isInteger(input.share) || input.share < 0 || input.share > rules.max || input.share % rules.step !== 0) {
    throw new RuleError(`Give 0 to ${rules.max}% of production, in steps of ${rules.step}`);
  }
  await withWorld(db, input.worldId, input.now, deps, async (client) => {
    await setResearchShare(client, input.worldId, input.accountId, input.share);
    if (input.share > 0) await ensureTithe(client, deps.data, await getWorld(client, input.worldId), input.now);
    await notifyWorld(client, { worldId: input.worldId, type: 'world' });
  });
}

// One of the member's Svarog's Embers given to `tech`, ahead of its turn or
// while it waits for them; spent when it begins (taken up for the goals).
export async function giveResearchEmberCommand(
  db: Db,
  deps: SchedulerDeps,
  input: { accountId: number; worldId: number; tech: string; now: Date },
): Promise<void> {
  const def = deps.data.research.techs[input.tech];
  if (!def) throw new RuleError(`Unknown tech "${input.tech}"`);
  const wanted = def.embers ?? 0;
  if (wanted <= 0) throw new RuleError(`${def.name} takes no Svarog's Ember`);
  await withWorld(db, input.worldId, input.now, deps, async (client) => {
    if ((await groupKnown(client, input.worldId)).includes(input.tech)) throw new RuleError(`${def.name} is already known`);
    const research = await listResearch(client, input.worldId);
    if (research.some((e) => e.tech === input.tech && e.status === 'researching')) throw new RuleError(`${def.name} is being researched already`);
    if (((await researchEmbers(client, input.worldId))[input.tech] ?? 0) >= wanted) throw new RuleError(`${def.name} has all its Svarog's Embers`);
    if (!(await spendEmbers(client, input.worldId, input.accountId, 1))) throw new RuleError("You have no Svarog's Ember");
    await addResearchEmbers(client, input.worldId, input.tech, 1);
    const world = await getWorld(client, input.worldId);
    const waiting = research.find((e) => e.tech === input.tech && e.status === 'funding');
    if (waiting) await beginIfReady(client, deps.data, world, waiting, input.now);
    await notifyWorld(client, { worldId: input.worldId, type: 'research' });
    await notifyWorld(client, { worldId: input.worldId, type: 'world' });
  });
}
