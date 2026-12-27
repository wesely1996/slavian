// The Holy City's works (horde.json holyCity.works, sim/cityWorks.ts): once
// enough of the bridge stands, any member raises a work's next level from
// the vault, up to queueSlots queued, each paid when queued and started
// when the one before it is done. The sacred fire restores Sanctity when a
// level of it is done.
import { z } from 'zod';
import type { GameData } from '../data/index.js';
import type { Account } from '../db/accounts.js';
import { worldStagesStanding } from '../db/bridges.js';
import { notifyWorld } from '../db/notify.js';
import type { Db } from '../db/pool.js';
import { loadVault, saveVault } from '../db/vaults.js';
import { getWorld, listMembers, restoreSanctity, saveCityWorks, type World } from '../db/worlds.js';
import { ForbiddenError, RuleError } from '../errors.js';
import { isCityWork, plannedWorkLevel, workCost, worksQueue } from '../sim/cityWorks.js';
import { RESOURCE_KINDS } from '../sim/resources.js';
import { scheduleEvent, type HandlerRegistry, type SchedulerDeps } from './events.js';
import { tell } from './notices.js';
import { withWorld } from './world.js';

const donePayload = z.object({ work: z.string(), level: z.number().int().positive() });

export async function buildWorkCommand(db: Db, deps: SchedulerDeps, input: { account: Account; worldId: number; work: string; now: Date }): Promise<World> {
  const data = deps.data;
  return withWorld(db, input.worldId, input.now, deps, async (client, world) => {
    if (!(await listMembers(client, world.id)).some((m) => m.accountId === input.account.id)) throw new ForbiddenError('You are not in this world');
    if (world.status !== 'running') throw new RuleError('The run is over');
    const work = input.work;
    if (!isCityWork(work)) throw new RuleError(`Unknown work "${work}"`);
    const rules = data.horde.holyCity.works;
    if ((await worldStagesStanding(client, world.id)) < rules.minStages) throw new RuleError('The works begin once the bridge\'s first stage stands');
    const queue = worksQueue(world.cityWorks);
    if (queue.length >= rules.queueSlots) throw new RuleError(`The city's builders have ${rules.queueSlots} works queued already`);
    const level = plannedWorkLevel(world.cityWorks, work) + 1;
    const def = rules[work];
    if (level > def.maxLevel) throw new RuleError(`${def.name} is finished`);
    const { cost, ms } = workCost(data, work, level, world.speed);
    const vault = await loadVault(client, world.id);
    const short = RESOURCE_KINDS.filter((k) => vault.amounts[k] < cost[k]);
    if (short.length) throw new RuleError(`The vault is short of ${short.join(', ')}`);
    const amounts = { ...vault.amounts };
    for (const k of RESOURCE_KINDS) amounts[k] -= cost[k];
    await saveVault(client, { ...vault, amounts });
    const last = queue.at(-1);
    const startsAt = last && new Date(last.until) > input.now ? new Date(last.until) : input.now;
    const until = new Date(startsAt.getTime() + ms);
    await saveCityWorks(client, world.id, { levels: world.cityWorks.levels ?? {}, queue: [...queue, { work, level, until: until.toISOString() }] });
    await scheduleEvent(client, world.id, until, 'city_work_done', { work, level });
    await notifyWorld(client, { worldId: world.id, type: 'world' });
    await notifyWorld(client, { worldId: world.id, type: 'caravans' });
    return getWorld(client, world.id);
  });
}

export const cityWorkHandlers: HandlerRegistry = {
  async city_work_done({ client, data }, event) {
    const world = await getWorld(client, event.worldId);
    const { work, level } = donePayload.parse(event.payload);
    const queue = worksQueue(world.cityWorks);
    const done = queue.find((q) => q.work === work && q.level === level);
    if (!done || !isCityWork(work)) return;
    const levels = { ...(world.cityWorks.levels ?? {}), [work]: level };
    await saveCityWorks(client, world.id, { levels, queue: queue.filter((q) => q !== done) });
    const def = data.horde.holyCity.works[work];
    let body = 'The work is done.';
    const vars: Record<string, string | number> = { work: def.name, level };
    if (work === 'fire' && world.status === 'running') {
      vars.sanctity = await restoreSanctity(client, world.id, def.perLevel, data.horde.holyCity.sanctity);
      body = 'The sacred fire burns higher: the Holy City\'s Sanctity is {sanctity}.';
    }
    for (const member of await listMembers(client, world.id)) {
      await tell(client, world, member.accountId, { kind: 'bridge', tier: 'push', title: '{work} level {level} in the Holy City', body, vars }, event.dueAt);
    }
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },
};
