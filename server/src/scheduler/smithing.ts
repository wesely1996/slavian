// The Blacksmith's work done (data/smithing.json): the unit's line is a
// level better, for all the player's villages and armies; the next queued
// improvement begins.
import { onboardingStep } from './onboarding.js';
import { z } from 'zod';
import { notifyWorld } from '../db/notify.js';
import { listMembers, setSmithing, type World } from '../db/worlds.js';
import { listVillages, loadVillage, type Village } from '../db/villages.js';
import type { DbClient } from '../db/pool.js';
import type { GameData, SmithLine } from '../data/index.js';
import { villageBonuses } from '../sim/clans.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { tell } from './notices.js';
import { refreshBonuses } from './research.js';
import { BLACKSMITH, isAffliction, smithedOut, smithMs, type SmithWork } from '../sim/smithing.js';
import { unitSmithedOut } from './blessings.js';

// How many Blacksmiths `accountId` owns besides the one in `villageId`:
// each forges alongside, making every improvement quicker.
async function otherSmithies(client: DbClient, worldId: number, accountId: number, villageId: number): Promise<number> {
  return (await listVillages(client, worldId)).filter((v) => v.ownerAccountId === accountId && v.id !== villageId && !v.ruin && (v.state.levels[BLACKSMITH] ?? 0) >= 1).length;
}

// Begins forging `job` from its village: when it will be done, scheduled.
export async function beginSmithing(
  client: DbClient,
  data: GameData,
  world: World,
  accountId: number,
  job: { unit: string; line: SmithLine; level: number; villageId: number },
  at: Date,
  village?: Village,
): Promise<SmithWork> {
  const forge = village ?? (await loadVillage(client, job.villageId).catch(() => null));
  // A queued job whose village was lost still gets forged, just without its bonuses.
  const bonuses = forge && forge.ownerAccountId === accountId ? villageBonuses(data, forge.state) : {};
  const others = await otherSmithies(client, world.id, accountId, job.villageId);
  const completesAt = new Date(at.getTime() + smithMs(data, job.unit, job.line, job.level, world.speed, bonuses, !!world.blessings.forge, others));
  await scheduleEvent(client, world.id, completesAt, 'smith_done', { accountId });
  return { unit: job.unit, line: job.line, level: job.level, villageId: job.villageId, completesAt: completesAt.toISOString() };
}

const smithPayload = z.object({ accountId: z.number().int() });

export const smithingHandlers: HandlerRegistry = {
  async smith_done({ client, data, world }, event) {
    const { accountId } = smithPayload.parse(event.payload);
    const member = (await listMembers(client, world.id)).find((m) => m.accountId === accountId);
    const work = member?.smithWork;
    if (!member || !work || new Date(work.completesAt).getTime() !== event.dueAt.getTime()) return;
    const smithing = { ...member.smithing, [work.unit]: { ...(member.smithing[work.unit] ?? {}), [work.line]: work.level } };
    const [next, ...rest] = member.smithQueue;
    const work2 = next ? await beginSmithing(client, data, world, accountId, next, event.dueAt) : null;
    await setSmithing(client, world.id, accountId, smithing, work2, rest);
    await refreshBonuses(client, data, world, [accountId], event.dueAt);
    await onboardingStep(client, data, world, accountId, 'forge', event.dueAt);
    // Forged to the last level of every line: the forge god's blessing.
    if (smithedOut(data, smithing, work.unit)) await unitSmithedOut(client, data, world.id, event.dueAt);
    await tell(client, world, accountId, {
      kind: 'build_done',
      tier: 'digest',
      title: 'The Blacksmith finished: {unit}, {line} {level}',
      body: isAffliction(work.line) ? '{line} for every {unit} of yours from now on.' : '{line} for every {unit} of yours: +{share}% from now on.',
      vars: { unit: data.units.units[work.unit]?.name ?? work.unit, line: data.smithing.lines[work.line].name, level: work.level, share: Math.round(work.level * data.smithing.perLevel * 100) },
    }, event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },
};
