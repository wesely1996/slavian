// The Garrison's defenders (buildings.json garrison, sim/garrison.ts): every
// musterHours game hours, each village with a Garrison that has grain sees
// musterShare of its full complement of fallen defenders come back (at
// least one). The muster runs while any village has a Garrison.
import type { GameData } from '../data/index.js';
import type { DbClient } from '../db/pool.js';
import { listVillages, saveVillageState } from '../db/villages.js';
import type { World } from '../db/worlds.js';
import { notifyWorld } from '../db/notify.js';
import { villageBonuses } from '../sim/clans.js';
import { defendersWanted, GARRISON, musterCount, musterDefenders } from '../sim/garrison.js';
import { amountsAt, withRates } from '../sim/resources.js';
import { villageRates } from '../sim/village.js';
import { hoursMs } from './camps.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';

// Starts the muster if some village has a Garrison (`known`: the caller
// knows one does, not yet saved) and none is planned.
export async function ensureGarrisonMuster(client: DbClient, data: GameData, world: World, at: Date, known = false): Promise<void> {
  // (An event being handled is still pending: only later ones count.)
  const { rows } = await client.query("SELECT 1 FROM scheduled_events WHERE world_id = $1 AND type = 'garrison_muster' AND status = 'pending' AND due_at > $2", [world.id, at]);
  if (rows.length) return;
  const any = known || (await listVillages(client, world.id)).some((v) => !v.ruin && (v.state.levels[GARRISON] ?? 0) > 0);
  if (!any) return;
  await scheduleEvent(client, world.id, new Date(at.getTime() + hoursMs(data.buildings.garrison.musterHours, world.speed)), 'garrison_muster', {});
}

export const garrisonHandlers: HandlerRegistry = {
  async garrison_muster({ client, data, world }, event) {
    const at = event.dueAt;
    for (const village of await listVillages(client, world.id)) {
      if (village.ruin || (village.state.levels[GARRISON] ?? 0) <= 0) continue;
      const wanted = defendersWanted(data, village.state.levels);
      const now = village.state.defenders ?? {};
      // Fed: grain left, or making more than it eats.
      const fed = amountsAt(village.state.ledger, at).grain >= 1 || village.state.ledger.ratesPerHour.grain >= 0;
      const count = fed ? musterCount(data, wanted, villageBonuses(data, village.state)) : 0;
      const defenders = musterDefenders(wanted, now, count);
      if (JSON.stringify(defenders) === JSON.stringify(now)) continue;
      const next = { ...village.state, defenders };
      await saveVillageState(client, village.id, { ...next, ledger: withRates(next.ledger, at, villageRates(data, next, world.speed), next.ledger.capacity) });
      await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
    }
    await ensureGarrisonMuster(client, data, world, at);
  },
};
