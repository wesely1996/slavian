// The run's patron (sim/patrons.ts): drawn when the run starts (or, for a
// run under way, when the server next starts), told to everyone, and its
// blessing put on every member's villages.
import type { GameData } from '../data/index.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { getWorld, listMembers, setPatron, type World } from '../db/worlds.js';
import { drawPatron } from '../sim/patrons.js';
import { tell } from './notices.js';
import { refreshBonuses } from './research.js';

export async function ensurePatron(client: DbClient, data: GameData, world: World, now: Date): Promise<void> {
  if (world.status !== 'running' || world.patron) return;
  const patron = drawPatron(data, world.seed);
  if (!patron || !(await setPatron(client, world.id, patron))) return;
  const def = data.events.blessings.patrons[patron]!;
  const members = await listMembers(client, world.id);
  await refreshBonuses(client, data, await getWorld(client, world.id), members.map((m) => m.accountId), now);
  for (const member of members) {
    await tell(client, world, member.accountId, {
      kind: 'event',
      tier: 'push',
      title: '{god} watches over this run',
      body: '{blessing}: {story}',
      vars: { god: def.god, blessing: def.name, story: def.story },
    }, now);
  }
  await notifyWorld(client, { worldId: world.id, type: 'world' });
}
