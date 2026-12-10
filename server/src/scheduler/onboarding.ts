// The getting-started chains (data/onboarding.json, sim/onboarding.ts): the
// first time a player does each step it is marked done, and its reward waits
// on the quest card until they claim it (once its chain is open). It goes
// to their first village, and claiming a chain's last one brings the
// chain's own reward too, and opens the next.
import type { GameData, OnboardingStep } from '../data/index.js';
import { ForbiddenError, RuleError } from '../errors.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { listVillages, saveVillageState } from '../db/villages.js';
import { listMembers, markClaimed, markOnboarding, type World } from '../db/worlds.js';
import { mapResources, settle, type Resources } from '../sim/resources.js';
import { grantBuilding } from '../sim/village.js';
import { tell } from './notices.js';
import { findStep, openChain } from '../sim/onboarding.js';

export async function onboardingStep(
  client: DbClient,
  data: GameData,
  world: World,
  accountId: number | null,
  step: OnboardingStep,
  at: Date,
): Promise<void> {
  if (accountId === null || world.status !== 'running') return;
  const found = findStep(data, step);
  if (!found || !(await markOnboarding(client, world.id, accountId, step, at))) return;
  const def = found.def;
  // A step of a later chain waits quietly until its chain opens.
  const member = (await listMembers(client, world.id)).find((m) => m.accountId === accountId);
  if (member && openChain(data, member.onboardingClaimed)?.id !== found.chain.id) return;
  await tell(client, world, accountId, {
    kind: 'onboarding',
    tier: 'digest',
    title: 'Done: {step}',
    body: 'Claim its reward from the quest card.',
    vars: { step: def.title },
  }, at);
  await notifyWorld(client, { worldId: world.id, type: 'world' });
}

// Gives a reward to the player's first standing village, all of it (a
// reward may fill the stores past their capacity). Returns that village's id.
export async function reward(client: DbClient, world: World, accountId: number, amounts: Resources, at: Date): Promise<number | null> {
  const home = (await listVillages(client, world.id)).filter((v) => v.ownerAccountId === accountId && !v.ruin).sort((a, b) => a.id - b.id)[0];
  if (!home) return null;
  const ledger = settle(home.state.ledger, at);
  await saveVillageState(client, home.id, { ...home.state, ledger: { ...ledger, amounts: mapResources((kind) => ledger.amounts[kind] + amounts[kind]) } });
  await notifyWorld(client, { worldId: world.id, type: 'village', villageId: home.id });
  return home.id;
}

// Skips the open chain: its every step and its finale count as done and
// claimed, and what was not yet claimed comes now, a share of it
// (data/onboarding.json `skip`); skipping the first chain raises a
// building in the player's first village to hold it.
export async function skipOnboarding(client: DbClient, data: GameData, world: World, accountId: number, at: Date): Promise<{ villageId: number | null; reward: Resources; building: string | null }> {
  const member = (await listMembers(client, world.id)).find((m) => m.accountId === accountId);
  if (!member) throw new ForbiddenError('You are not in this world');
  const chain = openChain(data, member.onboardingClaimed);
  if (!chain) throw new RuleError('There is nothing left of the tutorial to skip');
  const sum = mapResources(() => 0);
  let any = false;
  for (const def of [...chain.steps.map((s) => ({ id: s.id as string, reward: s.reward, step: true })), { id: chain.finaleKey, reward: chain.finale.reward, step: false }]) {
    if (def.step) await markOnboarding(client, world.id, accountId, def.id, at);
    if (!(await markClaimed(client, world.id, accountId, def.id, at))) continue;
    any = true;
    for (const kind of Object.keys(sum) as (keyof Resources)[]) sum[kind] += def.reward[kind];
  }
  if (!any) throw new RuleError('There is nothing left of the tutorial to skip');
  const amounts = mapResources((kind) => Math.floor(sum[kind] * data.onboarding.skip.share));
  // The building first, so the stores are bigger when the reward lands.
  let building: string | null = null;
  const home = (await listVillages(client, world.id)).filter((v) => v.ownerAccountId === accountId && !v.ruin).sort((a, b) => a.id - b.id)[0];
  if (home && chain.id === 'start') {
    const raised = grantBuilding(data, home.state, data.onboarding.skip.building, data.onboarding.skip.level, at, world.speed);
    if (raised) {
      await saveVillageState(client, home.id, raised);
      building = data.onboarding.skip.building;
    }
  }
  const villageId = await reward(client, world, accountId, amounts, at);
  await notifyWorld(client, { worldId: world.id, type: 'world' });
  return { villageId, reward: amounts, building };
}

// Players whose open chain has every step claimed but not its finale (a
// step moved to a later chain after they claimed the rest): its finale is
// theirs now, and the next chain opens.
export async function finishSpentChains(client: DbClient, data: GameData, world: World, at: Date): Promise<number> {
  if (world.status !== 'running') return 0;
  let finished = 0;
  for (const member of await listMembers(client, world.id)) {
    const claimed: Record<string, unknown> = { ...member.onboardingClaimed };
    for (let chain = openChain(data, claimed); chain && chain.steps.every((s) => claimed[s.id]); chain = openChain(data, claimed)) {
      claimed[chain.finaleKey] = at.toISOString();
      if (!(await markClaimed(client, world.id, member.accountId, chain.finaleKey, at))) continue;
      await reward(client, world, member.accountId, chain.finale.reward, at);
      finished++;
    }
  }
  return finished;
}

// Claims a done step's reward (its chain open); with the chain's last one,
// the chain's own reward too.
export async function claimOnboarding(client: DbClient, data: GameData, world: World, accountId: number, step: string, at: Date): Promise<{ villageId: number | null; finale: boolean }> {
  const member = (await listMembers(client, world.id)).find((m) => m.accountId === accountId);
  if (!member) throw new ForbiddenError('You are not in this world');
  const found = findStep(data, step);
  if (!found) throw new RuleError(`Unknown step "${step}"`);
  const { def, chain } = found;
  if (openChain(data, member.onboardingClaimed)?.id !== chain.id && !member.onboardingClaimed[chain.finaleKey]) {
    throw new RuleError('Finish the quests before it first');
  }
  if (!member.onboarding[step]) throw new RuleError(`"${def.title}" is not done yet`);
  if (!(await markClaimed(client, world.id, accountId, step, at))) throw new RuleError('That reward is already claimed');
  const villageId = await reward(client, world, accountId, def.reward, at);
  const claimed = new Set([...Object.keys(member.onboardingClaimed), step]);
  let finale = false;
  if (chain.steps.every((s) => claimed.has(s.id)) && (await markClaimed(client, world.id, accountId, chain.finaleKey, at))) {
    await reward(client, world, accountId, chain.finale.reward, at);
    finale = true;
  }
  await notifyWorld(client, { worldId: world.id, type: 'world' });
  return { villageId, finale };
}
