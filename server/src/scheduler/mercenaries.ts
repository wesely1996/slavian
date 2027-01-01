// Mercenaries (units.json mercenaries): every checkHours game hours, a
// village whose grain has run out loses the mercenaries in its garrison,
// and some of them set up a bandit camp near it. The check runs while any
// village keeps mercenaries at home or in training.
import type { GameData } from '../data/index.js';
import type { DbClient } from '../db/pool.js';
import { listVillages, saveVillageState } from '../db/villages.js';
import { listMembers, type World } from '../db/worlds.js';
import { notifyWorld } from '../db/notify.js';
import { starterSite } from '../sim/camps.js';
import { hex } from '../sim/hex.js';
import { deserterCampSize, isMercenary, mercenariesOf } from '../sim/mercenaries.js';
import { amountsAt } from '../sim/resources.js';
import { completeTraining, leaveGarrison } from '../sim/village.js';
import { composeWave } from '../sim/waves.js';
import { banditFront, createCamp, hoursMs, occupiedHexes } from './camps.js';
import { terrainOf } from './armies.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { tell } from './notices.js';

// Starts the check if some village keeps mercenaries (`kept`: the caller
// knows one does, not yet saved) and none is planned.
export async function ensureMercenaryCheck(client: DbClient, data: GameData, world: World, at: Date, kept = false): Promise<void> {
  // (An event being handled is still pending: only later ones count.)
  const { rows } = await client.query("SELECT 1 FROM scheduled_events WHERE world_id = $1 AND type = 'mercenary_check' AND status = 'pending' AND due_at > $2", [world.id, at]);
  if (rows.length) return;
  const any = kept || (await listVillages(client, world.id)).some(
    (v) => !v.ruin && (Object.keys(mercenariesOf(data, v.state.garrison)).length > 0 || v.state.training.some((b) => isMercenary(data, b.unit))),
  );
  if (!any) return;
  await scheduleEvent(client, world.id, new Date(at.getTime() + hoursMs(data.units.mercenaries.checkHours, world.speed)), 'mercenary_check', {});
}

export const mercenaryHandlers: HandlerRegistry = {
  async mercenary_check({ client, data, world }, event) {
    const at = event.dueAt;
    const players = (await listMembers(client, world.id)).length;
    for (const village of await listVillages(client, world.id)) {
      if (village.ruin) continue;
      const settled = completeTraining(village.state, at);
      const leaving = mercenariesOf(data, settled.garrison);
      const count = Object.values(leaving).reduce((sum, n) => sum + n, 0);
      if (count === 0) continue;
      // Fed: grain left, or no more eaten than made.
      if (amountsAt(settled.ledger, at).grain >= 1 || settled.ledger.ratesPerHour.grain >= 0) continue;
      await saveVillageState(client, village.id, leaveGarrison(data, village.state, leaving, at, world.speed));
      await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
      // Some of them turn bandit nearby.
      const size = deserterCampSize(data, count);
      let camped = false;
      if (size > 0) {
        const cell = starterSite(data, {
          terrain: await terrainOf(client, world.id),
          village: hex(village.q, village.r),
          villages: (await listVillages(client, world.id)).map((v) => hex(v.q, v.r)),
          taken: await occupiedHexes(client, world.id),
          rng: () => ((world.seed ^ village.id ^ at.getTime()) >>> 0) / 2 ** 32,
        });
        if (cell) {
          const front = banditFront(world, cell);
          const units = composeWave(data, front, 0, size, world.seed ^ village.id, players);
          await createCamp(client, data, world, { kind: 'bandit', front, q: cell.q, r: cell.r, units, waveId: null }, at);
          camped = true;
        }
      }
      await tell(client, world, village.ownerAccountId, {
        kind: 'camp',
        tier: 'push',
        title: 'Your mercenaries left {village}',
        body: camped
          ? 'Its grain ran out, so {count} mercenaries walked off; some of them made a bandit camp nearby.'
          : 'Its grain ran out, so {count} mercenaries walked off.',
        vars: { village: village.name, count },
      }, at);
    }
    await ensureMercenaryCheck(client, data, world, at);
  },
};
