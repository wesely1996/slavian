// The Black Moon (bridge.json blackMoon, sim/blackMoon.ts): set when a run
// starts (or, for a run under way, when the server next starts); its omens
// come as it nears, each darker than the last, and when it rises Ritual
// Night begins, finished bridge or not.
import { addMoment } from '../db/chronicle.js';
import { z } from 'zod';
import type { GameData } from '../data/index.js';
import { worldStagesStanding } from '../db/bridges.js';
import type { DbClient } from '../db/pool.js';
import { getWorld, listMembers, setBlackMoon, type World } from '../db/worlds.js';
import { blackMoonDue, omenDue } from '../sim/blackMoon.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { tell } from './notices.js';
import { callRitualNight } from './ritual.js';

const omenPayload = z.object({ index: z.number().int().nonnegative() });

// Tells everyone an omen, with how much of the bridge stands.
async function tellOmen(client: DbClient, data: GameData, world: World, index: number, at: Date): Promise<void> {
  const omen = data.bridge.blackMoon.omens[index];
  if (!omen) return;
  const standing = await worldStagesStanding(client, world.id);
  for (const member of await listMembers(client, world.id)) {
    await tell(client, world, member.accountId, {
      kind: 'ritual',
      tier: omen.tier,
      title: omen.title,
      body: '{omen} The bridge: {standing} of {stages} stages stand.',
      vars: { omen: omen.body, standing, stages: data.bridge.stages.length },
    }, at);
  }
}

export async function ensureBlackMoon(client: DbClient, data: GameData, world: World, now: Date): Promise<void> {
  if (world.status !== 'running' || !world.startedAt || world.blackMoonAt || world.ritualAt) return;
  const at = blackMoonDue(data, world.startedAt, world.speed, now);
  await setBlackMoon(client, world.id, at);
  for (const [index, omen] of data.bridge.blackMoon.omens.entries()) {
    const due = omenDue(at, omen.daysLeft, world.speed);
    if (due.getTime() > now.getTime()) await scheduleEvent(client, world.id, due, 'black_moon_omen', { index });
    // The first is told at once if its day has come; the others only on theirs.
    else if (index === 0) await tellOmen(client, data, world, index, now);
  }
  await scheduleEvent(client, world.id, at, 'black_moon_rise', {});
}

export const blackMoonHandlers: HandlerRegistry = {
  async black_moon_omen({ client, data }, event) {
    const world = await getWorld(client, event.worldId);
    // Over, or Ritual Night already called by the Arch: no more omens.
    if (world.status !== 'running' || world.ritualAt) return;
    await tellOmen(client, data, world, omenPayload.parse(event.payload).index, event.dueAt);
  },

  // The Black Moon rises: Ritual Night, unless the Arch has called it already.
  async black_moon_rise({ client, data }, event) {
    const world = await getWorld(client, event.worldId);
    if (world.status !== 'running' || world.ritualAt) return;
    await addMoment(client, world.id, { kind: 'black_moon' }, event.dueAt);
    await callRitualNight(client, data, world, event.dueAt, { blackMoon: true });
  },
};
