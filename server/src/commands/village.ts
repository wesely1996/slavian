import { worldStagesStanding } from '../db/bridges.js';
import { checkSlots } from '../sim/slots.js';
import { armySlotsOf } from '../scheduler/slots.js';
import { unitSpeed } from '../sim/smithing.js';
import { riverEdgesAt } from '../db/rivers.js';
import { insertRuinSearch, lastRuinSearches, planRuinSearch, type RuinSearch } from '../db/ruinSearches.js';
import { planRuin } from '../scheduler/scouting.js';
import { ruinSearchMs } from '../sim/sites.js';
import type { RuinSearchPayload } from '../scheduler/scouting.js';
import type { GameData, Stance, TerrainId } from '../data/index.js';
import { loadLand } from '../db/rivers.js';
import { damagedRoads, standingRoads } from '../db/roads.js';
import { roadConnected, roadLink } from '../sim/land.js';
import type { OnboardingStep } from '../data/index.js';
import { onboardingStep } from '../scheduler/onboarding.js';
import { authorize } from '../db/delegations.js';
import { ForbiddenError, NotFoundError, RuleError } from '../errors.js';
import { effectiveBonuses, listHeroes, loadHero, saveHero } from '../db/heroes.js';
import { listGenerals, saveGeneral } from '../db/generals.js';
import { countVillagesOwned, insertExpedition, outboundTo, type Expedition } from '../db/expeditions.js';
import { insertProject, listResearch, listResearchQueue, saveProject, type ResearchEntry } from '../db/research.js';
import { insertMission, type ScoutMission } from '../db/scouting.js';
import { loadWave } from '../db/waves.js';
import { ongoingBattleAt, saveSetup } from '../db/battles.js';
import { notifyWorld } from '../db/notify.js';
import type { Db, DbClient } from '../db/pool.js';
import { listVillages, loadVillage, saveVillageState, type Village } from '../db/villages.js';
import { addBought, addEmbers, boughtCount, listMembers, loadHexes, memberEmbers, spendEmbers, type World } from '../db/worlds.js';
import { pickDeity } from '../sim/shrines.js';
import { scheduleEvent, type SchedulerDeps } from '../scheduler/events.js';
import type { BuildCompletePayload, TrainingCompletePayload } from '../scheduler/handlers.js';
import type { ExpeditionPayload } from '../scheduler/expeditions.js';
import { beginIfReady, groupKnown, groupPoints, refreshBonuses, settleResearchPoints, spendGroupPoints, type ResearchPayload } from '../scheduler/research.js';
import type { MissionPayload } from '../scheduler/scouting.js';
import { hex, hexDistance, hexKey, type Hex } from '../sim/hex.js';
import { SETTLER, settleProblem } from '../sim/expansion.js';
import { roadRoute, store, vaultCapacity } from '../sim/logistics.js';
import { ACADEMY, researchCost, researchMs, researchProblem } from '../sim/research.js';
import { addDonation, amountsAt, mapResources, spend, type ResourceKind, type Resources } from '../sim/resources.js';
import { loadVault, saveVault } from '../db/vaults.js';
import { SCOUT_UNIT, isScout, scoutTarget, scoutTravelMs } from '../sim/scouting.js';
import { withWorld } from '../scheduler/world.js';
import { startRebuild } from '../scheduler/horde.js';
import { campAt, deleteCamp, loadCamp } from '../db/camps.js';
import { ensureMercenaryCheck } from '../scheduler/mercenaries.js';
import { hireOffer, isMercenary } from '../sim/mercenaries.js';
import { privateOwner } from '../sim/quests.js';
import { listScrolls, siteAt } from '../db/sites.js';
import { rebuildCost, rebuildsFree } from '../sim/horde.js';
import { batchCompletesAt, type TrainingBatch } from '../sim/training.js';
import { townName } from '../sim/names.js';
import { createRng } from '../sim/rng.js';
import {
  abandonOutpost,
  claimOutpost,
  completeTraining,
  demolish,
  joinGarrison,
  NotEnoughUnitsError,
  refundOf,
  researchPerHour,
  sellGear,
  trade,
  outpostHex,
  outpostPlot,
  outpostPlots,
  queueBuild,
  villageSite,
  queueTraining,
  cancelTraining,
  sendAway,
  leaveGarrison,
  type BuildOrder,
  type QueuedBuild,
  type VillageState,
  cancelBuild,
} from '../sim/village.js';

export interface VillageCommandInput {
  accountId: number;
  villageId: number;
  now: Date;
  // Commands that work on a razed village (rebuilding it).
  allowRuin?: boolean;
  // What the command does, for the delegation log ("queued a build").
  action?: string;
}

// Runs a command on the caller's own village with the world locked and
// caught up to `now`, then saves the village and announces the change.
export async function ownVillageCommand<T>(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput,
  apply: (ctx: { client: DbClient; world: World; village: Village }) => Promise<{ state: VillageState; result: T; onboarding?: OnboardingStep | null }>,
): Promise<{ village: Village; result: T }> {
  const { rows } = await db.query<{ world_id: number }>('SELECT world_id FROM villages WHERE id = $1', [
    input.villageId,
  ]);
  if (!rows[0]) throw new NotFoundError(`Village ${input.villageId} not found`);
  const worldId = rows[0].world_id;

  return withWorld(db, worldId, input.now, deps, async (client, world) => {
    const village = await loadVillage(client, input.villageId);
    await authorize(client, {
      worldId,
      ownerAccountId: village.ownerAccountId,
      actorAccountId: input.accountId,
      at: input.now,
      action: input.action ?? 'gave orders',
      villageId: village.id,
    });
    if (village.ruin && !input.allowRuin) throw new RuleError(`${village.name} lies in ruins; rebuild it first`);
    const { state, result, onboarding } = await apply({ client, world, village });
    await saveVillageState(client, village.id, state);
    await notifyWorld(client, { worldId, type: 'village', villageId: village.id });
    if (!onboarding) return { village: { ...village, state }, result };
    // A getting-started step's reward may land in this very village.
    await onboardingStep(client, deps.data, world, village.ownerAccountId, onboarding, input.now);
    return { village: await loadVillage(client, village.id), result };
  });
}

// Sends soldiers in the caller's village away for good.
export async function dismissUnitsCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { units: Record<string, number> },
): Promise<{ village: Village }> {
  const { village } = await ownVillageCommand(db, deps, { ...input, action: 'dismissed soldiers' }, async ({ world, village }) => {
    const units = Object.fromEntries(Object.entries(input.units).filter(([, n]) => n > 0));
    if (!Object.keys(units).length) throw new RuleError('Say who to dismiss');
    for (const unit of Object.keys(units)) if (!deps.data.units.units[unit]) throw new RuleError(`Unknown unit "${unit}"`);
    return { state: leaveGarrison(deps.data, village.state, units, input.now, world.speed), result: null };
  });
  return { village };
}

export async function queueBuildCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & BuildOrder,
): Promise<{ village: Village; queued: QueuedBuild }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'queued a build' }, async ({ client, world, village }) => {
    const order: BuildOrder = {
      ...(input.plot ? { plot: input.plot } : {}),
      ...(input.building ? { building: input.building } : {}),
    };
    // What the land allows: water beside the village, hills under it.
    const terrain = new Map((await loadHexes(client, world.id)).map(([q, r, t]) => [`${q},${r}`, t as string] as const));
    const site = villageSite(terrain, await riverEdgesAt(client, world.id, hex(village.q, village.r)), hex(village.q, village.r));
    const { state, queued } = queueBuild(deps.data, village.state, order, input.now, world.speed, site);
    // Some levels take the group's Svarog's Embers too (the Shrine).
    await spendBuildEmbers(client, deps.data, world, village.ownerAccountId, queued.building);
    const payload: BuildCompletePayload = {
      villageId: village.id,
      plot: queued.plot,
      building: queued.building,
      targetLevel: queued.targetLevel,
    };
    await scheduleEvent(client, world.id, queued.completesAt, 'build_complete', payload);
    return { state, result: queued, onboarding: 'build' };
  });
  return { village, queued: result };
}

export async function trainUnitsCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { unit: string; count: number },
): Promise<{ village: Village; batch: TrainingBatch }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'queued training' }, async ({ client, world, village }) => {
    checkSlots(deps.data, await armySlotsOf(client, deps.data, world.id, village.ownerAccountId!), input.unit, input.count);
    const owned = await countVillagesOwned(client, world.id, village.ownerAccountId!);
    const bought = await boughtCount(client, world.id, village.ownerAccountId!, input.unit);
    const { state, batch } = queueTraining(deps.data, village.state, input.unit, input.count, input.now, world.speed, owned, bought);
    if (deps.data.units.units[input.unit]?.costStep) await addBought(client, world.id, village.ownerAccountId!, input.unit, input.count);
    // Mercenaries stay only while fed: their check starts.
    if (isMercenary(deps.data, input.unit)) await ensureMercenaryCheck(client, deps.data, world, input.now, true);
    const payload: TrainingCompletePayload = { villageId: village.id };
    await scheduleEvent(client, world.id, batchCompletesAt(batch), 'training_complete', payload);
    return { state, result: batch, onboarding: 'train' };
  });
  return { village, batch: result };
}

// Hires a bandit camp whole (units.json mercenaries): within hireRange of a
// village with a Mercenary Camp, its soldiers become mercenaries in that
// village's garrison at once, at hireFactor times their price, and the
// camp is gone. Bandits who went off with a horde are no longer in it.
export async function hireCampCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { campId: number },
): Promise<{ village: Village; units: Record<string, number> }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'hired bandits as mercenaries' }, async ({ client, world, village }) => {
    const rules = deps.data.units.mercenaries;
    const camp = await loadCamp(client, input.campId);
    if (!camp || camp.worldId !== world.id || camp.status !== 'active') throw new NotFoundError('No such camp');
    if (camp.kind !== 'bandit' || privateOwner(camp.quest) !== null) throw new RuleError('Only a bandit camp can be hired');
    if ((village.state.levels.mercenary_camp ?? 0) < 1) throw new RuleError(`${village.name} has no Mercenary Camp`);
    if (hexDistance(hex(camp.q, camp.r), hex(village.q, village.r)) > rules.hireRange) {
      throw new RuleError(`The camp is more than ${rules.hireRange} hexes from ${village.name}`);
    }
    const offer = hireOffer(deps.data, camp.front, camp.units);
    if (!offer) throw new RuleError('These bandits will not take your silver');
    const paid = { ...village.state, ledger: spend(village.state.ledger, input.now, offer.cost) };
    const state = joinGarrison(deps.data, completeTraining(paid, input.now), offer.units, input.now, world.speed);
    await deleteCamp(client, camp.id);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
    await ensureMercenaryCheck(client, deps.data, world, input.now, true);
    return { state, result: offer.units };
  });
  return { village, units: result };
}

// Calls off a training batch: the units not yet trained are paid back
// (settlers at the dearest price, and the count of them bought drops);
// the batches after it finish sooner.
export async function cancelTrainingCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { index: number },
): Promise<{ village: Village; refund: Resources }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'cancelled training' }, async ({ client, world, village }) => {
    const settled = completeTraining(village.state, input.now);
    const unit = settled.training[input.index]?.unit ?? '';
    const owned = await countVillagesOwned(client, world.id, village.ownerAccountId!);
    const bought = unit ? await boughtCount(client, world.id, village.ownerAccountId!, unit) : 0;
    const { state, refund, batch, moved } = cancelTraining(deps.data, village.state, input.index, input.now, world.speed, owned, bought);
    if (deps.data.units.units[batch.unit]?.costStep) await addBought(client, world.id, village.ownerAccountId!, batch.unit, -batch.count);
    for (const item of moved) await scheduleEvent(client, world.id, batchCompletesAt(item), 'training_complete', { villageId: village.id } satisfies TrainingCompletePayload);
    return { state, result: refund };
  });
  return { village, refund: result };
}

// The Embers a level of `building` takes from the group, if any.
async function spendBuildEmbers(client: DbClient, data: GameData, world: World, owner: number | null, building: string): Promise<void> {
  const def = data.buildings.buildings[building];
  const embers = def?.embers ?? 0;
  if (embers > 0 && !(await spendEmbers(client, world.id, owner, embers))) {
    throw new RuleError(`Every level of the ${def!.name} takes ${embers} Svarog's Ember; you have ${await memberEmbers(client, world.id, owner)}`);
  }
  if (embers > 0) await notifyWorld(client, { worldId: world.id, type: 'world' });
}

// Gives the village's Shrine its god (another later, for Embers): the god's
// blessing reaches all the owner's villages, more with every level.
export async function pickDeityCommand(db: Db, deps: SchedulerDeps, input: VillageCommandInput & { deity: string }): Promise<{ village: Village }> {
  const { village } = await ownVillageCommand(db, deps, { ...input, action: 'chose a god for the shrine' }, async ({ client, world, village }) => {
    const { state, embers } = pickDeity(deps.data, village.state, input.deity);
    // Turning to another god takes the group's Embers.
    if (embers > 0) {
      if (!(await spendEmbers(client, world.id, village.ownerAccountId, embers))) {
        throw new RuleError(`Turning to another god takes ${embers} Svarog's Ember; you have ${await memberEmbers(client, world.id, village.ownerAccountId)}`);
      }
      await notifyWorld(client, { worldId: world.id, type: 'world' });
    }
    if (village.ownerAccountId === null) return { state, result: null };
    await saveVillageState(client, village.id, state);
    await refreshBonuses(client, deps.data, world, [village.ownerAccountId], input.now);
    return { state: (await loadVillage(client, village.id)).state, result: null };
  });
  return { village };
}

// Sends scouts from the caller's village to a wave. They report on arrival
// and walk back the same way.
export async function sendScoutsCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { waveId: number; units: Record<string, number> },
): Promise<{ village: Village; mission: ScoutMission }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'sent scouts' }, async ({ client, world, village }) => {
    const max = deps.data.scouting.maxScouts;
    const units = Object.fromEntries(Object.entries(input.units).filter(([, n]) => n > 0));
    for (const unit of Object.keys(units)) {
      if (!isScout(deps.data, unit)) throw new RuleError(`${deps.data.units.units[unit]?.name ?? unit} don't go scouting`);
    }
    const count = Object.values(units).reduce((sum, n) => sum + n, 0);
    if (count < 1 || count > max) throw new RuleError(`Send between 1 and ${max} scouts`);
    const wave = await loadWave(client, input.waveId);
    if (wave.worldId !== world.id) throw new NotFoundError(`Wave ${input.waveId} not found`);
    if (wave.status === 'dispersed' || wave.status === 'defeated') throw new RuleError('That horde has already scattered');

    let state = village.state;
    for (const [unit, n] of Object.entries(units)) state = sendAway(deps.data, state, unit, n, input.now, world.speed);
    const terrain = await loadLand(client, world.id);
    const home = hex(village.q, village.r);
    const target = scoutTarget(deps.data, terrain, wave, home, input.now);
    const travelMs = scoutTravelMs(deps.data, terrain, home, target, world.speed, await effectiveBonuses(client, deps.data, village), units);
    const arrivesAt = new Date(input.now.getTime() + travelMs);
    const mission = await insertMission(client, {
      worldId: world.id,
      villageId: village.id,
      waveId: wave.id,
      sent: count,
      units,
      target,
      departsAt: input.now,
      arrivesAt,
      returnsAt: new Date(arrivesAt.getTime() + travelMs),
    });
    const payload: MissionPayload = { missionId: mission.id };
    await scheduleEvent(client, world.id, arrivesAt, 'scout_arrive', payload);
    await notifyWorld(client, { worldId: world.id, type: 'scouting' });
    await onboardingStep(client, deps.data, world, village.ownerAccountId, 'scout_horde', input.now);
    return { state, result: mission, onboarding: 'scout' };
  });
  return { village, mission: result };
}

// When a player whose scouts last set out at `last` may search again.
export function ruinSearchReadyAt(data: GameData, last: Date, worldSpeed: number): Date {
  return new Date(last.getTime() + Math.round((data.scouting.ruinSearch.cooldownHours * 3_600_000) / worldSpeed));
}

// Sends scouts from the caller's village to search the land for a forgotten
// ruin: where (or whether) they find one is settled now, and they are back
// the sooner the nearer it lies (scouting.json ruinSearch).
export async function searchRuinsCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { count: number },
): Promise<{ village: Village; search: RuinSearch }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'sent scouts to search for ruins' }, async ({ client, world, village }) => {
    const rules = deps.data.scouting.ruinSearch;
    const max = rules.maxScouts;
    if (!Number.isInteger(input.count) || input.count < rules.minScouts || input.count > max) {
      throw new RuleError(`Send between ${rules.minScouts} and ${max} scouts`);
    }
    // One search at a time per player, and a rest after it.
    const last = village.ownerAccountId === null ? undefined : (await lastRuinSearches(client, world.id)).get(village.ownerAccountId);
    if (last && input.now.getTime() < ruinSearchReadyAt(deps.data, last, world.speed).getTime()) {
      throw new RuleError('Your scouts searched for ruins not long ago; let them rest before the next search');
    }
    const state = sendAway(deps.data, village.state, SCOUT_UNIT, input.count, input.now, world.speed);
    const inserted = await insertRuinSearch(client, { worldId: world.id, villageId: village.id, scouts: input.count, departsAt: input.now, returnsAt: input.now });
    const center = hex(village.q, village.r);
    const plan = await planRuin(client, deps.data, world, center, input.count, inserted.id);
    const returnsAt = new Date(input.now.getTime() + ruinSearchMs(deps.data, center, world.radius ?? 0, plan, world.speed));
    const search = await planRuinSearch(client, inserted.id, plan, returnsAt);
    const payload: RuinSearchPayload = { searchId: search.id };
    await scheduleEvent(client, world.id, returnsAt, 'ruin_search', payload);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
    return { state, result: search };
  });
  return { village, search: result };
}

// Sets how the village's garrison fights; takes effect from the next round.
export async function setStanceCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { stance: Stance },
): Promise<{ village: Village }> {
  const { village } = await ownVillageCommand(db, deps, { ...input, action: 'changed the stance' }, async ({ village }) => ({
    state: { ...village.state, stance: input.stance },
    result: null,
  }));
  return { village };
}

// Whether the garrison fights to the last man (never breaks); takes effect
// from the next round.
export async function setLastStandCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { lastStand: boolean },
): Promise<{ village: Village }> {
  const { village } = await ownVillageCommand(db, deps, { ...input, action: 'told the garrison how far to fight' }, async ({ village }) => {
    const { lastStand: _old, ...rest } = village.state;
    return { state: input.lastStand ? { ...rest, lastStand: true } : rest, result: null };
  });
  return { village };
}

// The garrison (and the armies with it) leave the walls and charge the
// horde before them: from the next round the fight is in the open, the
// walls giving nothing and taking nothing, and a horde still building its
// engines is fought at once. There is no going back in for this battle.
export async function sallyCommand(db: Db, deps: SchedulerDeps, input: VillageCommandInput): Promise<{ village: Village }> {
  const { village } = await ownVillageCommand(db, deps, { ...input, action: 'ordered a sally' }, async ({ client, world, village }) => {
    const battle = await ongoingBattleAt(client, village.id);
    if (!battle) throw new RuleError('No horde is fighting at this village');
    if (!battle.setup.wall || battle.setup.wall.integrity <= 0) throw new RuleError('No walls stand between you and the horde');
    if (battle.setup.sally) throw new RuleError('The garrison is already outside the walls');
    await saveSetup(client, battle.id, { ...battle.setup, sally: true });
    await notifyWorld(client, { worldId: world.id, type: 'battles' });
    return { state: village.state, result: null };
  });
  return { village };
}

// Claims a resource hex near the caller's village and starts building an
// outpost there. Upgrades go through the build queue like any plot.
export async function claimOutpostCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { q: number; r: number },
): Promise<{ village: Village; queued: QueuedBuild }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'claimed an outpost' }, async ({ client, world, village }) => {
    const cell = hex(input.q, input.r);
    const hexes = await loadHexes(client, world.id);
    const terrain = hexes.find(([q, r]) => q === cell.q && r === cell.r)?.[2];
    if (!terrain) throw new RuleError('That hex is not on the map');
    if (await campAt(client, world.id, cell.q, cell.r, village.ownerAccountId)) throw new RuleError('A camp stands there; clear it first');
    if ((await siteAt(client, world.id, cell.q, cell.r, village.ownerAccountId))?.status === 'unexplored') throw new RuleError('An ancient site lies there');
    const taken = new Set<string>();
    for (const other of await listVillages(client, world.id)) {
      taken.add(hexKey(hex(other.q, other.r)));
      for (const plot of outpostPlots(other.state.plots)) taken.add(hexKey(outpostHex(plot)!));
    }
    const home = hex(village.q, village.r);
    const site = { cell, terrain, home, taken, road: roadLink(deps.data, await standingRoads(client, world.id), cell, home, await damagedRoads(client, world.id), new Map(hexes.map(([q, r, t]) => [`${q},${r}`, t]))) };
    const { state, queued } = claimOutpost(deps.data, village.state, site, input.now, world.speed);
    const payload: BuildCompletePayload = {
      villageId: village.id,
      plot: queued.plot,
      building: queued.building,
      targetLevel: queued.targetLevel,
    };
    await scheduleEvent(client, world.id, queued.completesAt, 'build_complete', payload);
    return { state, result: queued, onboarding: 'outpost' };
  });
  return { village, queued: result };
}

// Calls off a build in the queue: a share of its cost back; the builds
// after it move up (their finishing events come sooner).
export async function cancelBuildCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { plot: string; targetLevel: number },
): Promise<{ village: Village; refund: Resources }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'cancelled a build' }, async ({ client, world, village }) => {
    const { state, refund, moved } = cancelBuild(deps.data, village.state, input.plot, input.targetLevel, input.now);
    // The Embers its levels took come back in full.
    const kept = new Set(state.queue.map((item) => `${item.plot}:${item.targetLevel}`));
    const embers = village.state.queue
      .filter((item) => !kept.has(`${item.plot}:${item.targetLevel}`))
      .reduce((sum, item) => sum + (deps.data.buildings.buildings[item.building]?.embers ?? 0), 0);
    if (embers > 0) {
      await addEmbers(client, world.id, village.ownerAccountId, embers);
      await notifyWorld(client, { worldId: world.id, type: 'world' });
    }
    for (const item of moved) {
      const payload: BuildCompletePayload = { villageId: village.id, plot: item.plot, building: item.building, targetLevel: item.targetLevel };
      await scheduleEvent(client, world.id, item.completesAt, 'build_complete', payload);
    }
    return { state, result: refund };
  });
  return { village, refund: result };
}

export async function abandonOutpostCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { q: number; r: number },
): Promise<{ village: Village }> {
  const cell: Hex = hex(input.q, input.r);
  const { village } = await ownVillageCommand(db, deps, { ...input, action: 'abandoned an outpost' }, async ({ world, village }) => ({
    state: abandonOutpost(deps.data, village.state, outpostPlot(cell), input.now, world.speed),
    result: null,
  }));
  return { village };
}

// Sends settlers from the caller's village to found a new one on a free
// hex. The site is checked again when they arrive.
export async function foundVillageCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { q: number; r: number; name?: string },
): Promise<{ village: Village; expedition: Expedition }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'sent settlers' }, async ({ client, world, village }) => {
    const cell = hex(input.q, input.r);
    const terrain = await loadLand(client, world.id);
    const villages = await listVillages(client, world.id);
    const outposts = new Set(villages.flatMap((v) => outpostPlots(v.state.plots).map((plot) => hexKey(outpostHex(plot)!))));
    const home = hex(village.q, village.r);
    const problem = settleProblem(deps.data, {
      cell,
      terrain: terrain.get(hexKey(cell)),
      home,
      villages: villages.map((v) => hex(v.q, v.r)),
      outposts,
    });
    if (problem) throw new RuleError(problem);
    if (await campAt(client, world.id, cell.q, cell.r, village.ownerAccountId)) throw new RuleError('A camp stands there; clear it first');
    if ((await siteAt(client, world.id, cell.q, cell.r, village.ownerAccountId))?.status === 'unexplored') throw new RuleError('An ancient site lies there');
    if (await outboundTo(client, world.id, cell.q, cell.r)) throw new RuleError('Settlers are already on their way there');

    const settlers = deps.data.expansion.settlersNeeded;
    let state: VillageState;
    try {
      state = sendAway(deps.data, village.state, SETTLER, settlers, input.now, world.speed);
    } catch (error) {
      if (error instanceof NotEnoughUnitsError) throw new RuleError(`Founding a village takes ${settlers} settlers at home`);
      throw error;
    }
    const path = roadRoute(deps.data, terrain, home, cell, unitSpeed(deps.data, SETTLER, village.state.bonuses), world.speed);
    const travelMs = path.at(-1)!.atMs;
    const arrivesAt = new Date(input.now.getTime() + travelMs);
    // A name of its own unless the player gave one: none the world's towns
    // or settlers on the road already carry.
    const { rows: going } = await client.query<{ name: string }>("SELECT name FROM expeditions WHERE world_id = $1 AND status = 'outbound'", [world.id]);
    const taken = [...villages.map((v) => v.name), ...going.map((e) => e.name)];
    const name = input.name?.trim() || townName(deps.data, taken, createRng((world.seed ^ Math.imul(taken.length + 1, 0x9e3779b1)) >>> 0));
    const expedition = await insertExpedition(client, {
      worldId: world.id,
      villageId: village.id,
      q: cell.q,
      r: cell.r,
      name,
      settlers,
      path,
      departsAt: input.now,
      arrivesAt,
      returnsAt: new Date(arrivesAt.getTime() + travelMs),
    });
    const payload: ExpeditionPayload = { expeditionId: expedition.id };
    await scheduleEvent(client, world.id, arrivesAt, 'settlers_arrive', payload);
    await notifyWorld(client, { worldId: world.id, type: 'expeditions' });
    return { state, result: expedition };
  });
  return { village, expedition: result };
}

// Starts the group researching `tech`, from the caller's village Academy:
// it takes its research from the group's pool now, then waits for its
// resources (fundResearchCommand). One tech at a time for the group.
export async function startResearchCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { tech: string },
): Promise<{ village: Village; research: ResearchEntry }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'started research' }, async ({ client, world, village }) => {
    const entries = await listResearch(client, world.id);
    if ((await listResearchQueue(client, world.id)).length) throw new RuleError('Techs wait in the queue; queue this one behind them');
    const problem = researchProblem(deps.data, input.tech, {
      academyLevel: village.state.levels[ACADEMY] ?? 0,
      done: new Set(await groupKnown(client, world.id)),
      researching: entries.some((e) => e.status !== 'done'),
      scrolls: new Set((await listScrolls(client, world.id)).map((s) => s.scroll)),
      bridgeStages: await worldStagesStanding(client, world.id),
    });
    if (problem) throw new RuleError(problem);
    const needed = researchCost(deps.data, input.tech, (await listMembers(client, world.id)).length);
    const points = await groupPoints(client, deps.data, world, input.now);
    if (points < needed) {
      throw new RuleError(`${deps.data.research.techs[input.tech]!.name} takes ${needed} research; the group's Academies have brought in ${Math.floor(points)}`);
    }
    // The mightiest techs take the group's Svarog's Embers as well.
    const embers = deps.data.research.techs[input.tech]!.embers ?? 0;
    if (embers > 0 && !(await spendEmbers(client, world.id, village.ownerAccountId, embers))) {
      throw new RuleError(`${deps.data.research.techs[input.tech]!.name} takes ${embers} Svarog's Ember; you have ${await memberEmbers(client, world.id, village.ownerAccountId)}`);
    }
    if (embers > 0) await notifyWorld(client, { worldId: world.id, type: 'world' });
    await spendGroupPoints(client, deps.data, world, needed, input.now);
    const research = await insertProject(client, {
      worldId: world.id,
      accountId: village.ownerAccountId!,
      tech: input.tech,
      villageId: village.id,
      startedAt: input.now,
      cost: deps.data.research.techs[input.tech]!.cost,
    });
    await notifyWorld(client, { worldId: world.id, type: 'research' });
    return { state: village.state, result: research };
  });
  return { village, research: result };
}

// Sends from the caller's village what it can of what the group's research
// still needs; once it is all paid, the research begins.
export async function fundResearchCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { amounts?: { [K in keyof Resources]?: number | undefined } },
): Promise<{ village: Village; research: ResearchEntry }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'sent resources to research' }, async ({ client, world, village }) => {
    const project = (await listResearch(client, world.id)).find((e) => e.status === 'funding');
    if (!project || !project.cost || !project.paid) throw new RuleError('The group is not gathering resources for any research');
    const paid = project.paid;
    const cost = project.cost;
    const have = amountsAt(village.state.ledger, input.now);
    // As much of each as asked (all it can, unasked), no more than it holds or the tech still needs.
    const asked = input.amounts;
    const sent = mapResources((kind) => Math.max(0, Math.min(Math.floor(have[kind]), cost[kind] - paid[kind], asked ? Math.floor(asked[kind] ?? 0) : Infinity)));
    if (Object.values(sent).every((n) => n <= 0)) {
      throw new RuleError(asked ? 'Choose how much to send of what it still needs' : `${village.name} has none of what it still needs`);
    }
    const ledger = spend(village.state.ledger, input.now, sent);
    const now = mapResources((kind) => paid[kind] + sent[kind]);
    let next: ResearchEntry = { ...project, paid: now, donors: addDonation(project.donors, village.ownerAccountId, sent) };
    await saveProject(client, next);
    // All paid (and, taken up for the goals, its Embers given): it begins.
    if (await beginIfReady(client, deps.data, world, next, input.now)) next = (await listResearch(client, world.id)).find((e) => e.tech === next.tech && e.status !== 'done') ?? next;
    await notifyWorld(client, { worldId: world.id, type: 'research' });
    return { state: { ...village.state, ledger }, result: next };
  });
  return { village, research: result };
}

// Rebuilds a razed village: pays a share of what stood, and it stands again
// after the rebuild time. A player with no village standing rebuilds one
// for free, over a little longer.
export async function rebuildCommand(db: Db, deps: SchedulerDeps, input: VillageCommandInput): Promise<{ village: Village; result: Date }> {
  const done = await ownVillageCommand(db, deps, { ...input, allowRuin: true, action: 'began rebuilding' }, async ({ client, world, village }) => {
    if (!village.ruin) throw new RuleError(`${village.name} is not in ruins`);
    if (village.ruin.rebuildingUntil) throw new RuleError(`${village.name} is already being rebuilt`);
    const free = village.ownerAccountId !== null && rebuildsFree(await listVillages(client, world.id), village.ownerAccountId);
    const state = free ? village.state : { ...village.state, ledger: spend(village.state.ledger, input.now, rebuildCost(deps.data, village.ruin.plots)) };
    const until = await startRebuild(client, deps.data, world, village, input.now, free);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
    return { state, result: until };
  });
  const { village } = done;
  return { ...done, village: { ...village, ruin: { ...village.ruin!, rebuildingUntil: done.result.toISOString() } } };
}

// Tears down the building on a slot, giving back a share of what it cost.
export async function demolishCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { plot: string },
): Promise<{ village: Village; refund: Resources }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'tore down a building' }, async ({ client, world, village }) => {
    const building = village.state.plots[input.plot]?.building;
    if (building && deps.data.buildings.buildings[building]?.research && village.ownerAccountId !== null) {
      await settleResearchPoints(client, deps.data, world, village.ownerAccountId, input.now);
    }
    const { state, refund } = demolish(deps.data, village.state, input.plot, input.now, world.speed);
    // A Shrine torn down: its god's blessing goes.
    if (building && deps.data.buildings.buildings[building]?.deities && village.ownerAccountId !== null) {
      await saveVillageState(client, village.id, state);
      await refreshBonuses(client, deps.data, world, [village.ownerAccountId], input.now);
      return { state: (await loadVillage(client, village.id)).state, result: refund };
    }
    return { state, result: refund };
  });
  return { village, refund: result };
}

// Trades one resource for another at the village's Market.
export async function tradeCommand(
  db: Db,
  deps: SchedulerDeps,
  input: VillageCommandInput & { give: ResourceKind; get: ResourceKind; amount: number },
): Promise<{ village: Village; got: number }> {
  const { village, result } = await ownVillageCommand(db, deps, { ...input, action: 'traded at the market' }, async ({ client, world, village }) => {
    // Villages joined to it by roads (its owner's, or in co-op an ally's) trade the better.
    const others = (await listVillages(client, world.id))
      .filter((v) => !v.ruin && !v.refuge && v.ownerAccountId !== null && (!world.pvp || v.ownerAccountId === village.ownerAccountId))
      .map((v) => hex(v.q, v.r));
    const connected = roadConnected((await standingRoads(client, world.id)).keys(), hex(village.q, village.r), others);
    const { state, got } = trade(deps.data, village.state, input, input.now, connected);
    return { state, result: got };
  });
  return { village, got: result };
}

// Sells a piece of the hero's spare gear (not worn) at the village's Market.
export async function sellGearCommand(db: Db, deps: SchedulerDeps, input: VillageCommandInput & { item: string }): Promise<{ village: Village }> {
  const { village } = await ownVillageCommand(db, deps, { ...input, action: 'sold gear at the market' }, async ({ client, world, village }) => {
    const hero = await loadHero(client, world.id, village.ownerAccountId!);
    const index = hero.inventory.indexOf(input.item);
    if (index < 0) throw new RuleError('The hero carries no such spare item');
    const state = sellGear(deps.data, village.state, input.now);
    await saveHero(client, { ...hero, inventory: hero.inventory.filter((_, i) => i !== index) });
    await notifyWorld(client, { worldId: world.id, type: 'heroes' });
    return { state, result: null };
  });
  return { village };
}

// Gives up a whole village: a share of everything that stood there goes to
// the Holy City vault, its garrison and the hero standing there move to the
// owner's nearest other village, and the hex is free again. Only a quiet
// village: nothing on the road from or to it, nothing still being built.
export async function abandonVillageCommand(db: Db, deps: SchedulerDeps, input: VillageCommandInput): Promise<{ worldId: number }> {
  const { rows } = await db.query<{ world_id: number }>('SELECT world_id FROM villages WHERE id = $1', [input.villageId]);
  if (!rows[0]) throw new NotFoundError(`Village ${input.villageId} not found`);
  const worldId = rows[0].world_id;
  await withWorld(db, worldId, input.now, deps, async (client, world) => {
    const village = await loadVillage(client, input.villageId);
    if (village.ownerAccountId !== input.accountId) throw new ForbiddenError('Only its owner can abandon a town');
    if (village.refuge) throw new RuleError('A refugee camp is not yours to abandon');
    const home = hex(village.q, village.r);
    const others = (await listVillages(client, world.id)).filter((v) => v.ownerAccountId === village.ownerAccountId && v.id !== village.id && !v.ruin);
    const to = others.reduce<Village | null>((best, v) => (!best || hexDistance(hex(v.q, v.r), home) < hexDistance(hex(best.q, best.r), home) ? v : best), null);
    if (!to) throw new RuleError('Its people need another standing village of yours to move to');
    const busy = async (sql: string) => Number((await client.query<{ n: string }>(sql, [village.id])).rows[0]!.n) > 0;
    if (village.state.besieged || (await busy("SELECT count(*) AS n FROM battles WHERE village_id = $1 AND status = 'ongoing'"))) {
      throw new RuleError('Not while a battle is fought there');
    }
    if (await busy("SELECT count(*) AS n FROM waves WHERE target_village_id = $1 AND status IN ('marching', 'arrived', 'battling', 'razing')")) {
      throw new RuleError('A horde is on its way there');
    }
    const state = completeTraining(village.state, input.now);
    if (state.queue.length || state.training.length) throw new RuleError('Wait for its builds and training to finish');
    if (Object.values(state.away).some((n) => n > 0)) throw new RuleError('Wait for everyone away to come home');
    if (await busy("SELECT count(*) AS n FROM caravans WHERE (village_id = $1 OR destination_village_id = $1) AND status <> 'done'")) {
      throw new RuleError('Not while caravans are on the road to or from it');
    }
    if (await busy("SELECT count(*) AS n FROM armies WHERE (home_village_id = $1 OR target_village_id = $1) AND status <> 'done'")) {
      throw new RuleError('Not while armies march from it, to it or stand guard there');
    }
    // (Its standing orders' checks go with it.)
    if (await busy("SELECT count(*) AS n FROM scheduled_events WHERE status = 'pending' AND type <> 'orders_check' AND payload->>'villageId' = $1::text")) {
      throw new RuleError('It still has work under way');
    }
    const hero = (await listHeroes(client, world.id)).find((h) => h.villageId === village.id);
    if (hero?.status === 'traveling') throw new RuleError(`${hero.name} is on the way there`);
    const generals = (await listGenerals(client, world.id)).filter((g) => g.villageId === village.id);
    const coming = generals.find((g) => g.status === 'traveling');
    if (coming) throw new RuleError(`${coming.name} is on the way there`);

    if (researchPerHour(deps.data, village.state.plots, world.speed) > 0) {
      await settleResearchPoints(client, deps.data, world, input.accountId, input.now);
    }
    const vault = await loadVault(client, world.id);
    const refund = refundOf(deps.data, village.state.plots, deps.data.buildings.village.abandonRefund);
    await saveVault(client, { ...vault, amounts: store(vault.amounts, vaultCapacity(deps.data, vault.level), refund).amounts });
    await saveVillageState(client, to.id, joinGarrison(deps.data, completeTraining(to.state, input.now), state.garrison, input.now, world.speed));
    if (hero) await saveHero(client, { ...hero, villageId: to.id });
    for (const general of generals) await saveGeneral(client, { ...general, villageId: to.id });
    await client.query("DELETE FROM scheduled_events WHERE status = 'pending' AND type = 'orders_check' AND payload->>'villageId' = $1::text", [village.id]);
    await client.query('DELETE FROM villages WHERE id = $1', [village.id]);
    await notifyWorld(client, { worldId: world.id, type: 'village', villageId: to.id });
    await notifyWorld(client, { worldId: world.id, type: 'heroes' });
    await notifyWorld(client, { worldId: world.id, type: 'generals' });
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  });
  return { worldId };
}

// Renames one of the caller's towns. Only its owner names it, not a stand-in.
export async function renameVillageCommand(db: Db, deps: SchedulerDeps, input: VillageCommandInput & { name: string }): Promise<{ village: Village }> {
  const { village } = await ownVillageCommand(db, deps, { ...input, action: 'renamed a town', allowRuin: true }, async ({ client, village }) => {
    if (village.ownerAccountId !== input.accountId) throw new ForbiddenError('Only its owner can rename a town');
    await client.query('UPDATE villages SET name = $2 WHERE id = $1', [village.id, input.name]);
    return { state: village.state, result: null };
  });
  return { village: { ...village, name: input.name } };
}
