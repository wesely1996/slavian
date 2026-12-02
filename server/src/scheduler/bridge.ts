import { addMoment } from '../db/chronicle.js';
import { onboardingStep } from './onboarding.js';
import { achieveAll } from './achievements.js';
import { reward } from './onboarding.js';
import { refreshBonuses } from './research.js';
import { total } from '../sim/battle.js';
// The Kalinov Bridge on the scheduler (PLAN.md §10): donations from the
// vault, quests completed by what happens in the world, and bridge_raised
// when a stage has been built.
import type { BridgeQuest, GameData } from '../data/index.js';
import { findBridge, loadBridge, saveBridge } from '../db/bridges.js';
import { notifyWorld } from '../db/notify.js';
import type { Db, DbClient } from '../db/pool.js';
import { loadVault, saveVault } from '../db/vaults.js';
import { getWorld, isMember, listMembers, memberEmbers, spendEmbers, type World } from '../db/worlds.js';
import { ForbiddenError, RuleError } from '../errors.js';
import { completeQuest, currentStage, donate, embersWanted, isReady, raised, startRaising, type BridgeState } from '../sim/bridge.js';
import { withdraw } from '../sim/logistics.js';
import type { Resources } from '../sim/resources.js';
import { scheduleEvent, type HandlerRegistry, type SchedulerDeps } from './events.js';
import { tell } from './notices.js';
import { callRitualNight } from './ritual.js';
import { revealSite } from './sites.js';
import { revealLair } from './camps.js';
import { withWorld } from './world.js';
import { openStage, sendConstructionRaids } from './bridgeQuests.js';

// Saves the bridge, and starts raising the stage once nothing is missing.
async function settleBridge(client: DbClient, data: GameData, world: World, bridge: BridgeState, at: Date): Promise<BridgeState> {
  let next = bridge;
  if (isReady(data, next)) {
    next = startRaising(data, next, at, world.speed);
    await scheduleEvent(client, world.id, new Date(next.raisedAt!), 'bridge_raised', { stage: next.stage });
    // Nav strikes at the builders.
    await sendConstructionRaids(client, data, world, next, at);
    for (const member of await listMembers(client, world.id)) {
      await tell(client, world, member.accountId, {
        kind: 'bridge',
        tier: 'digest',
        title: 'Raising {stage}',
        body: 'Everything it needs is in place; the builders are at work.',
        vars: { stage: currentStage(data, next)!.name },
      }, at);
    }
  }
  await saveBridge(client, world.id, next);
  await notifyWorld(client, { worldId: world.id, type: 'world' });
  return next;
}

// Something happened that may answer a quest of the open stage.
export async function bridgeQuest(client: DbClient, data: GameData, world: World, quest: BridgeQuest, at: Date): Promise<void> {
  if (world.status !== 'running') return;
  const bridge = await loadBridge(client, world.id, at, (await getWorld(client, world.id)).sanctity);
  if (quest === 'unscathed') {
    const sanctity = (await getWorld(client, world.id)).sanctity;
    if (sanctity < bridge.sanctityAtStart) return;
  }
  const done = completeQuest(data, bridge, quest, at);
  if (!done) return;
  const stage = currentStage(data, done)!;
  for (const member of await listMembers(client, world.id)) {
    await tell(client, world, member.accountId, {
      kind: 'bridge',
      tier: 'digest',
      title: '{stage}: {quest}',
      body: stage.quests.find((q) => q.kind === quest)?.story ?? '',
      vars: { stage: stage.name, quest: data.bridge.quests[quest].name },
    }, at);
  }
  await settleBridge(client, data, world, done, at);
}

async function memberCommand<T>(
  db: Db,
  deps: SchedulerDeps,
  input: { accountId: number; worldId: number; now: Date },
  apply: (client: DbClient, world: World, bridge: BridgeState) => Promise<T>,
): Promise<T> {
  return withWorld(db, input.worldId, input.now, deps, async (client, world) => {
    if (!(await isMember(client, input.worldId, input.accountId))) throw new ForbiddenError('Not a member of this world');
    if (world.status !== 'running') throw new RuleError('This world is not running');
    return apply(client, world, await loadBridge(client, world.id, input.now, world.sanctity));
  });
}

// Moves resources (and Ember) from the group's vault into the open stage,
// as much as it still needs.
export async function donateCommand(
  db: Db,
  deps: SchedulerDeps,
  input: { accountId: number; worldId: number; resources: Resources; embers: number; now: Date },
): Promise<BridgeState> {
  return memberCommand(db, deps, input, async (client, world, bridge) => {
    const vault = await loadVault(client, world.id);
    const fromVault = withdraw(vault.amounts, input.resources);
    const own = await memberEmbers(client, world.id, input.accountId);
    if (input.embers > own) throw new RuleError(`You have ${own} Svarog's Ember`);
    const result = donate(deps.data, bridge, { resources: fromVault.taken, embers: input.embers });
    await saveVault(client, { ...vault, amounts: withdraw(vault.amounts, result.taken).amounts });
    if (result.embers > 0 && !(await spendEmbers(client, world.id, input.accountId, result.embers))) throw new RuleError("Not enough Svarog's Ember");
    await notifyWorld(client, { worldId: world.id, type: 'caravans' });
    await onboardingStep(client, deps.data, world, input.accountId, 'bridge', input.now);
    return settleBridge(client, deps.data, world, result.bridge, input.now);
  });
}

// Forges the ritual torc from the group's Ember (the ritual quest).
export async function craftRitualCommand(db: Db, deps: SchedulerDeps, input: { accountId: number; worldId: number; now: Date }): Promise<BridgeState> {
  return memberCommand(db, deps, input, async (client, world, bridge) => {
    const done = completeQuest(deps.data, bridge, 'ritual', input.now);
    if (!done) throw new RuleError('No stage needs the ritual torc now');
    if (!(await spendEmbers(client, world.id, input.accountId, deps.data.bridge.ritualEmbers))) {
      throw new RuleError(`The torc takes ${deps.data.bridge.ritualEmbers} Svarog's Ember`);
    }
    return settleBridge(client, deps.data, world, done, input.now);
  });
}

export const bridgeHandlers: HandlerRegistry = {
  async bridge_raised({ client, data, world }, event) {
    const bridge = await findBridge(client, world.id);
    if (!bridge || bridge.status !== 'raising' || !bridge.raisedAt || new Date(bridge.raisedAt) > event.dueAt) return;
    const done = currentStage(data, bridge)!;
    const name = done.name;
    const next = raised(data, bridge, event.dueAt, world.sanctity);
    await saveBridge(client, world.id, next);
    const day = world.startedAt ? ((event.dueAt.getTime() - world.startedAt.getTime()) * world.speed) / 86_400_000 : 0;
    await addMoment(client, world.id, { kind: 'stage', stage: bridge.stage + 1, name, day: Math.round(day * 10) / 10 }, event.dueAt);
    const nextStage = currentStage(data, next);
    // Its reward: resources for every member, and its blessing from now on.
    const members = await listMembers(client, world.id);
    const gift = done.reward.resources;
    const blessing = done.reward.name ?? '';
    for (const member of members) {
      if (total(gift) > 0) await reward(client, world, member.accountId, gift, event.dueAt);
    }
    if (Object.keys(done.reward.effects).length) await refreshBonuses(client, data, world, members.map((m) => m.accountId), event.dueAt);
    for (const member of members) {
      await tell(client, world, member.accountId, {
        kind: 'bridge',
        tier: 'push',
        title: '{name} stands',
        body:
          next.status === 'complete'
            ? world.ritualAt
              ? 'The Kalinov Bridge is whole under the Black Moon. Hold the night, and the road from Nav is shut for good.'
              : 'The Kalinov Bridge is whole. Ritual Night is coming.'
            : blessing
              ? 'The builders send {wood} wood, {stone} stone, {grain} grain and {iron} iron, and the {blessing} is on every village of the group. Next: {stage}.'
              : 'Next: {stage}.',
        vars: nextStage ? { name, stage: nextStage.name, blessing, ...gift } : { name },
      }, event.dueAt);
    }
    await achieveAll(client, data, world, 'bridge_stage', event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
    // The Arch: Ritual Night, unless the Black Moon has called it already
    // (then the night is fought for the full victory).
    if (next.status === 'complete') await callRitualNight(client, data, await getWorld(client, world.id), event.dueAt);
    // The next stage's quests raise their places and host.
    else await openStage(client, data, world, next.stage, event.dueAt);
    // A lair is wanted (for the quest, or for the Embers the group lacks) and
    // none stands: the North sends one.
    const stage = currentStage(data, next);
    const embersShort = (await getWorld(client, world.id)).embers < embersWanted(data, next);
    if (stage && (stage.quests.some((q) => q.kind === 'lair') || embersShort) && (await revealLair(client, data, world, event.dueAt))) {
      for (const member of await listMembers(client, world.id)) {
        await tell(client, world, member.accountId, {
          kind: 'bridge',
          tier: 'digest',
          title: 'A lair in the woods',
          body: 'Beasts of the North have made a lair by the road their last horde took. {stage} needs it cleared.',
          vars: { stage: stage.name },
        }, event.dueAt);
      }
    }
    // A relic is wanted and every ruin has been searched: one more is remembered.
    if (stage?.quests.some((q) => q.kind === 'site') && (await revealSite(client, data, world))) {
      for (const member of await listMembers(client, world.id)) {
        await tell(client, world, member.accountId, {
          kind: 'bridge',
          tier: 'digest',
          title: 'A forgotten ruin',
          body: 'The builders of {stage} remember a ruin nobody has searched yet. It is marked on the map.',
          vars: { stage: stage.name },
        }, event.dueAt);
      }
    }
  },
};
