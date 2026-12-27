// Forts as strongholds on the scheduler (forts.json): levels queued and
// rising one after another, paid from the village that built the fort, and
// tearing a fort down.
import { z } from 'zod';
import type { GameData } from '../data/index.js';
import { RuleError } from '../errors.js';
import { deleteFort, loadFort, saveFortBuildings, type Fort } from '../db/forts.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { loadVillage, saveVillageState } from '../db/villages.js';
import type { World } from '../db/worlds.js';
import { fortBuildingDef, fortBuildMs, fortBuildProblem, fortLevelCost, levelOf, plannedPlots } from '../sim/forts.js';
import { spend } from '../sim/resources.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { tell } from './notices.js';

export const fortWorkPayload = z.object({ fortId: z.number().int(), plot: z.string(), level: z.number().int() });

// Queues `kind` rising a level on the fort's `plot` (forts.json queueSlots):
// paid now, it starts when the level queued before it is done.
export async function buildInFort(client: DbClient, data: GameData, world: World, fort: Fort, plot: string, kind: string, at: Date): Promise<Fort> {
  if (fort.status !== 'standing') throw new RuleError('The fort is not finished yet');
  if (fort.villageId === null) throw new RuleError('The village that built this fort is gone');
  const problem = fortBuildProblem(data, fort.plots, fort.queue, plot, kind);
  if (problem) throw new RuleError(problem);
  const def = fortBuildingDef(data, plot, kind)!;
  const level = levelOf(plannedPlots(fort.plots, fort.queue), plot) + 1;
  const village = await loadVillage(client, fort.villageId);
  if (village.ruin) throw new RuleError('The village that built this fort lies in ruins');
  await saveVillageState(client, village.id, { ...village.state, ledger: spend(village.state.ledger, at, fortLevelCost(def, level)) });
  const last = fort.queue.at(-1);
  const startsAt = last && new Date(last.completesAt) > at ? new Date(last.completesAt) : at;
  const completesAt = new Date(startsAt.getTime() + fortBuildMs(def, level, world.speed));
  const queue = [...fort.queue, { plot, kind, level, completesAt: completesAt.toISOString() }];
  await saveFortBuildings(client, fort.id, fort.plots, queue);
  await scheduleEvent(client, world.id, completesAt, 'fort_work_done', { fortId: fort.id, plot, level });
  await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
  await notifyWorld(client, { worldId: world.id, type: 'armies' });
  return { ...fort, queue };
}

// Tears a fort down: whatever it stored is lost.
export async function tearDownFort(client: DbClient, world: World, fort: Fort): Promise<void> {
  await deleteFort(client, fort.id);
  await notifyWorld(client, { worldId: world.id, type: 'armies' });
}

export const fortHandlers: HandlerRegistry = {
  async fort_work_done({ client, data, world }, event) {
    const payload = fortWorkPayload.parse(event.payload);
    const fort = await loadFort(client, payload.fortId);
    // (The Granary was the `storage` plot before migration 120.)
    const plot = payload.plot === 'storage' ? 'granary' : payload.plot;
    const work = fort?.queue.find((w) => w.plot === plot && w.level === payload.level);
    if (!fort || !work) return;
    const plots = { ...fort.plots, [work.plot]: { kind: work.kind, level: work.level } };
    await saveFortBuildings(client, fort.id, plots, fort.queue.filter((w) => w !== work));
    const def = fortBuildingDef(data, work.plot, work.kind);
    await tell(client, world, fort.ownerAccountId, {
      kind: 'build_done',
      tier: 'digest',
      title: '{building} level {level} in the fort at ({q}, {r})',
      body: 'The fort can build again.',
      vars: { building: def?.name ?? work.kind, level: work.level, q: fort.q, r: fort.r },
    }, event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'armies' });
  },
};
