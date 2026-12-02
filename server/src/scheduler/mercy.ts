// Mokosh's mercy (events.json blessings.mercy, sim/mercy.ts) on the
// scheduler: a player who joins a run under way, or is left with no village
// standing, is blessed for a while (stronger and longer the older the run);
// mercy_end takes it away again.
import { z } from 'zod';
import type { GameData } from '../data/index.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { listMembers, setMercy, type World } from '../db/worlds.js';
import { mercyFor } from '../sim/mercy.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { tell } from './notices.js';
import { refreshBonuses } from './research.js';

const mercyPayload = z.object({ accountId: z.number().int(), until: z.number() });

export type MercyReason = 'joined' | 'homeless';

const NOTICES: Record<MercyReason, string> = {
  joined: 'You came late to the fight, and Mokosh watches over you: for {hours} game hours your villages produce {production}% more and build and train {speed}% faster.',
  homeless: 'Your villages are ashes, and Mokosh watches over you: for {hours} game hours your villages produce {production}% more and build and train {speed}% faster.',
};

// Blesses `accountId` with Mokosh's mercy from `at`. Already blessed, they
// keep the stronger power and the later end.
export async function grantMercy(client: DbClient, data: GameData, world: World, accountId: number, reason: MercyReason, at: Date): Promise<void> {
  const member = (await listMembers(client, world.id)).find((m) => m.accountId === accountId);
  if (!member) return;
  const { power: fresh, hours } = mercyFor(data, world, at);
  if (fresh <= 0) return;
  const ends = new Date(at.getTime() + (hours * 3_600_000) / world.speed);
  const active = member.mercyUntil !== null && member.mercyUntil > at;
  const until = active && member.mercyUntil! > ends ? member.mercyUntil! : ends;
  const power = Math.max(fresh, active ? (member.mercyPower ?? 0) : 0);
  await setMercy(client, world.id, accountId, until, power);
  await scheduleEvent(client, world.id, until, 'mercy_end', { accountId, until: until.getTime() });
  await refreshBonuses(client, data, world, [accountId], at);
  const effects = data.events.blessings.mercy.effects;
  await tell(client, world, accountId, {
    kind: 'event',
    tier: 'push',
    title: "Mokosh's mercy",
    body: NOTICES[reason],
    vars: {
      hours: Math.round(((until.getTime() - at.getTime()) * world.speed) / 3_600_000),
      production: Math.round((effects['production.all'] ?? 0) * power * 100),
      speed: Math.round(-(effects['buildTime'] ?? 0) * power * 100),
    },
  }, at);
  await notifyWorld(client, { worldId: world.id, type: 'world' });
}

export const mercyHandlers: HandlerRegistry = {
  // The mercy passes (unless it was lengthened since).
  async mercy_end({ client, data, world }, event) {
    const { accountId, until } = mercyPayload.parse(event.payload);
    const member = (await listMembers(client, world.id)).find((m) => m.accountId === accountId);
    if (!member || member.mercyUntil?.getTime() !== until) return;
    await setMercy(client, world.id, accountId, null, null);
    await refreshBonuses(client, data, world, [accountId], event.dueAt);
    await tell(client, world, accountId, { kind: 'event', tier: 'digest', title: "Mokosh's mercy has passed", body: 'Your villages stand on their own again.', vars: {} }, event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },
};
