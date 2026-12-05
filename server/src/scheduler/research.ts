import { patronBonuses } from '../sim/patrons.js';
import { onboardingStep } from './onboarding.js';
import { mercyBonuses } from '../sim/mercy.js';
import { notorietyBonuses } from '../sim/notoriety.js';
import { allUnlocks, ELITE_KEY } from '../sim/unlocks.js';
import { ruinStorage } from '../sim/horde.js';
import { smithingBonuses } from '../sim/smithing.js';
import { findBridge } from '../db/bridges.js';
import { listShipyards } from '../db/shipyards.js';
import { mountainCityBonuses } from '../sim/events.js';
import { bridgeBonuses } from '../sim/bridge.js';
// Research on the scheduler: research_complete marks the tech known and
// gives every village of the group its effects (research is shared).
import { clanBonuses } from '../sim/clans.js';
import { z } from 'zod';
import type { GameData } from '../data/index.js';
import type { DbClient } from '../db/pool.js';
import { listScrolls } from '../db/sites.js';
import { listHeroes } from '../db/heroes.js';
import { getWorld, listMembers, type World } from '../db/worlds.js';
import { combine, heroBonuses, rosterBonuses } from '../sim/heroes.js';
import { loreBonuses } from '../sim/sites.js';
import { shrineBonuses } from '../sim/shrines.js';
import { notifyWorld } from '../db/notify.js';
import { deleteQueuedTech, finishResearch, insertProject, listResearch, listResearchQueue, loadResearchPoints, saveProject, saveResearchPoints } from '../db/research.js';
import { listVillages, loadVillage, saveVillageState } from '../db/villages.js';
import { bonusesOf, researchCost, researchMs, researchPointsAt } from '../sim/research.js';
import { researchPerHour, withBonuses } from '../sim/village.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { tell } from './notices.js';

export const researchPayload = z.object({ accountId: z.number().int(), tech: z.string() });
export type ResearchPayload = z.infer<typeof researchPayload>;

// Every tech the group knows (whoever started it).
export async function groupKnown(client: DbClient, worldId: number): Promise<string[]> {
  return [...new Set((await listResearch(client, worldId)).filter((r) => r.status === 'done').map((r) => r.tech))].sort();
}

// A player's bonuses: the group's research and lore scrolls, their clan
// and their roster hero.
export async function playerBonuses(client: DbClient, data: GameData, worldId: number, accountId: number): Promise<Record<string, number>> {
  const known = await groupKnown(client, worldId);
  const scrolls = (await listScrolls(client, worldId)).map((s) => s.scroll);
  const member = (await listMembers(client, worldId)).find((m) => m.accountId === accountId);
  const own = combine(clanBonuses(data, member?.clan ?? null), rosterBonuses(data, member?.heroKind ?? null));
  // The blessings of the bridge's finished stages, for everyone.
  const blessed = combine(bridgeBonuses(data, await findBridge(client, worldId)), mountainCityBonuses(data, await listShipyards(client, worldId)));
  // The gods of the player's Shrines, from every village of theirs that stands.
  const gods = shrineBonuses(data, (await listVillages(client, worldId)).filter((v) => v.ownerAccountId === accountId && !v.ruin).map((v) => v.state));
  // What their Blacksmith has forged, for their units.
  const forged = smithingBonuses(data, member?.smithing ?? {});
  // Mokosh's mercy, while it lasts.
  const mercy = mercyBonuses(data, member?.mercyUntil ? member.mercyPower : null);
  // Notoriety (PvP worlds): their Markets give less.
  const notorious = notorietyBonuses(data, member?.notoriety ?? 0);
  // What the group has unlocked beyond research: the elite troops (a
  // stronghold's secrets brought home); everything, in runs from before.
  const world = await getWorld(client, worldId);
  const unlocked = world.legacyUnlocks ? allUnlocks(data) : world.elitesUnlockedAt ? { [ELITE_KEY]: 1 } : {};
  // The run's patron god, for everyone.
  const patron = patronBonuses(data, world.patron);
  // The hero's realm skills, for everything of theirs.
  const hero = (await listHeroes(client, worldId)).find((h) => h.accountId === accountId);
  const realm = hero ? heroBonuses(data, hero, 'realm') : {};
  const all = combine(combine(combine(combine(combine(combine(combine(combine(combine(bonusesOf(data, known), loreBonuses(data, scrolls)), blessed), own), gods), forged), mercy), notorious), patron), realm);
  // (An unlock counts once, however it came.)
  for (const [key, value] of Object.entries(unlocked)) all[key] = Math.max(all[key] ?? 0, value);
  return all;
}

// Gives every village of `accountIds` its owner's current bonuses.
export async function refreshBonuses(client: DbClient, data: GameData, world: World, accountIds: readonly number[], at: Date): Promise<void> {
  for (const accountId of accountIds) {
    const bonuses = await playerBonuses(client, data, world.id, accountId);
    for (const village of await listVillages(client, world.id)) {
      if (village.ownerAccountId !== accountId) continue;
      const state = withBonuses(data, village.state, bonuses, at, world.speed);
      // A ruin's stores still hold what rebuilding it costs.
      const ledger = village.ruin ? { ...state.ledger, capacity: ruinStorage(data, state.ledger.capacity, village.ruin.plots) } : state.ledger;
      await saveVillageState(client, village.id, { ...state, ledger });
      await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
    }
  }
}

// Research per hour the player's Academies bring in, as their villages stand.
export async function researchRate(client: DbClient, data: GameData, world: World, accountId: number): Promise<number> {
  return (await listVillages(client, world.id))
    .filter((v) => v.ownerAccountId === accountId)
    .reduce((sum, v) => sum + researchPerHour(data, v.state.plots, world.speed), 0);
}

// Credits the player's research up to `at` at the rate their villages give
// now. Called before anything changes that rate, and before spending.
export async function settleResearchPoints(client: DbClient, data: GameData, world: World, accountId: number, at: Date): Promise<number> {
  const points = await loadResearchPoints(client, world.id, accountId);
  const amount = researchPointsAt(points, await researchRate(client, data, world, accountId), at);
  await saveResearchPoints(client, world.id, accountId, { amount, settledAt: at });
  return amount;
}

// The research the group's Academies have brought in, all together (each
// member's settled up to `at`).
export async function groupPoints(client: DbClient, data: GameData, world: World, at: Date): Promise<number> {
  let sum = 0;
  for (const member of await listMembers(client, world.id)) sum += await settleResearchPoints(client, data, world, member.accountId, at);
  return sum;
}

// Takes `amount` of research from the group's pool, from the members in
// turn (by account), each as far as they have; the pool must hold it.
export async function spendGroupPoints(client: DbClient, data: GameData, world: World, amount: number, at: Date): Promise<void> {
  let left = amount;
  const members = (await listMembers(client, world.id)).map((m) => m.accountId).sort((a, b) => a - b);
  for (const accountId of members) {
    if (left <= 0) break;
    const have = await settleResearchPoints(client, data, world, accountId, at);
    const take = Math.min(have, left);
    await saveResearchPoints(client, world.id, accountId, { amount: have - take, settledAt: at });
    left -= take;
  }
}

// The next queued tech begins once the scholars are free and the group's
// Academies have brought in the research it takes (research.json
// queueMax): it was paid when queued, so it goes straight to work, timed by
// the village that queued it. Short of research, it tries again when the
// group should have enough. `retry`: the research_queue event being handled.
export async function advanceResearch(client: DbClient, data: GameData, world: World, at: Date, retry?: number): Promise<void> {
  if ((await listResearch(client, world.id)).some((e) => e.status !== 'done')) return;
  const [head] = await listResearchQueue(client, world.id);
  if (!head) return;
  const needed = researchCost(data, head.tech);
  const points = await groupPoints(client, data, world, at);
  if (points < needed) {
    const { rows } = await client.query(
      "SELECT 1 FROM scheduled_events WHERE world_id = $1 AND type = 'research_queue' AND status = 'pending' AND id <> $2",
      [world.id, retry ?? 0],
    );
    if (rows.length) return;
    let rate = 0;
    for (const member of await listMembers(client, world.id)) rate += await researchRate(client, data, world, member.accountId);
    // (No Academy at all: look again in an hour.)
    const hours = rate > 0 ? (needed - points) / rate : 1;
    await scheduleEvent(client, world.id, new Date(at.getTime() + Math.ceil(hours * 60 + 1) * 60_000), 'research_queue', {});
    return;
  }
  await spendGroupPoints(client, data, world, needed, at);
  await deleteQueuedTech(client, head.id);
  const village = head.villageId === null ? null : await loadVillage(client, head.villageId).catch(() => null);
  const bonuses = village && village.ownerAccountId === head.accountId ? village.state.bonuses : {};
  const completesAt = new Date(at.getTime() + researchMs(data, head.tech, world.speed, bonuses));
  const project = await insertProject(client, { worldId: world.id, accountId: head.accountId, tech: head.tech, villageId: head.villageId, startedAt: at, cost: head.cost });
  await saveProject(client, { ...project, paid: head.cost, status: 'researching', completesAt });
  const payload: ResearchPayload = { accountId: head.accountId, tech: head.tech };
  await scheduleEvent(client, world.id, completesAt, 'research_complete', payload);
  await notifyWorld(client, { worldId: world.id, type: 'research' });
}

export const researchHandlers: HandlerRegistry = {
  async research_queue({ client, data, world }, event) {
    await advanceResearch(client, data, world, event.dueAt, event.id);
  },

  async research_complete({ client, data, world }, event) {
    const { accountId, tech } = researchPayload.parse(event.payload);
    if (!(await finishResearch(client, world.id, accountId, tech))) return;
    // The group's: every member's villages take its effects.
    const members = (await listMembers(client, world.id)).map((m) => m.accountId);
    await refreshBonuses(client, data, world, members, event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'research' });
    // The group's quests: a fortification, Timber Framing.
    const def = data.research.techs[tech];
    for (const member of members) {
      if (def?.branch === 'fortification') await onboardingStep(client, data, world, member, 'fortify', event.dueAt);
      if (def?.effects.buildLevelCap) await onboardingStep(client, data, world, member, 'unlock', event.dueAt);
    }
    for (const member of members) {
      await tell(client, world, member, {
        kind: 'research_done',
        tier: 'digest',
        title: '{tech} researched',
        body: data.research.techs[tech]?.description ?? '',
        vars: { tech: data.research.techs[tech]?.name ?? tech },
      }, event.dueAt);
    }
    await advanceResearch(client, data, world, event.dueAt);
  },
};
