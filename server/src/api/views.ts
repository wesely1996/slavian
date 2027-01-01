import { worksQueue } from '../sim/cityWorks.js';
import { frontStateOf } from '../sim/frontMap.js';
import { settlementChampion } from '../sim/enemyChampions.js';
import { sightOf } from '../sim/enemyLands.js';
import { listTerraforms } from '../db/terraforms.js';
// JSON shapes sent to clients. Timestamps are ISO strings; clients compute
// current resources from the ledger and their offset to `serverTime`.
import { researchPerHour } from '../sim/village.js';
import { listLeaders, type EnemyLeader } from '../db/leaders.js';
import { leaderEffects, leaderTitle, leaderXpToNext } from '../sim/leaders.js';
import { listRoadEdges } from '../db/roads.js';
import { listEdgeWalls } from '../db/edgeWalls.js';
import { listEnemySettlements, sacked } from '../db/enemySettlements.js';
import { listEnemyBands } from '../db/enemyBands.js';
import { bandsView } from '../scheduler/enemyForces.js';
import { settlementLevel, settlementName } from '../sim/enemySettlements.js';
import { listShipyards } from '../db/shipyards.js';
import { listAchievements } from '../db/achievements.js';
import { listRiverEdges } from '../db/rivers.js';
import { activeDelegations, recentDelegationLog } from '../db/delegations.js';
import { runSummary } from '../db/runs.js';
import { listForts, type Fort } from '../db/forts.js';
import { listCamps } from '../db/camps.js';
import { hireOffer } from '../sim/mercenaries.js';
import { loadFear } from '../db/fear.js';
import { listScrolls, listSites } from '../db/sites.js';
import { findBridge } from '../db/bridges.js';
import { newBridge } from '../sim/bridge.js';
import { total } from '../sim/battle.js';
import { memoReads, type DbClient } from '../db/pool.js';
import type { Village } from '../db/villages.js';
import { batchCompletesAt } from '../sim/training.js';
import { listVillages } from '../db/villages.js';
import { listRecentBattles, type Battle } from '../db/battles.js';
import { listRecentRaids, type Raid } from '../db/raids.js';
import { listCaravans, type Caravan } from '../db/caravans.js';
import { openBounties, type Bounty } from '../db/bounties.js';
import { listExpeditions, type Expedition } from '../db/expeditions.js';
import { listResearch, listResearchQueue, type QueuedTech, type ResearchEntry } from '../db/research.js';
import { listHeroes, type Hero } from '../db/heroes.js';
import { listGenerals, type General } from '../db/generals.js';
import { generalBonuses, generalXpToNext, generalTrait } from '../sim/generals.js';
import { listOrders, type StoredOrder } from '../db/orders.js';
import { listArmies, type Army } from '../db/armies.js';
import { expeditionProgress } from '../scheduler/frontMaps.js';
import { listNotifications, unreadCount, type Notification } from '../db/notifications.js';
import { heroBonuses, xpToNext } from '../sim/heroes.js';
import { loadVault, type Vault } from '../db/vaults.js';
import { seasonAt } from '../sim/seasons.js';
import type { GameData } from '../data/index.js';
import { vaultCapacity } from '../sim/logistics.js';
import { listMissions, type ScoutMission } from '../db/scouting.js';
import { lastRuinSearches, listRuinSearches, type RuinSearch } from '../db/ruinSearches.js';
import { ruinSearchReadyAt } from '../commands/village.js';
import { listActiveWaves, type Wave } from '../db/waves.js';
import { armySlotsOf } from '../scheduler/slots.js';
import { protectedUntil } from '../sim/pvp.js';
import { getWorld, listMembers, loadHexes, quietWindow, researchEmbers, type World } from '../db/worlds.js';
import { armyQuestOf, heroQuestOffers, type ArmyQuest } from '../scheduler/quests.js';
import { forecastMarches } from '../scheduler/waves.js';
import type { March } from '../sim/waves.js';
import { privateOwner, type ArmyQuestOffer, type QuestOffer } from '../sim/quests.js';
import { listArmyGroups, type ArmyGroup } from '../db/armyGroups.js';

export interface VillageView {
  id: number;
  worldId: number;
  ownerAccountId: number | null;
  name: string;
  q: number;
  r: number;
  // Fields "f0"…, center slots "c0"… and outposts "o<q>,<r>" (with the
  // terrain of their hex).
  plots: Record<string, { building: string | null; level: number; terrain?: string; road?: number; deity?: string }>;
  levels: Record<string, number>;
  queue: { plot: string; building: string; targetLevel: number; startsAt: string; completesAt: string }[];
  // Units at home as of the last settle; units finished since are counted
  // from `training` (each batch trains one unit every perUnitMs).
  garrison: Record<string, number>;
  defenders: Record<string, number>;
  away: Record<string, number>;
  stance: string;
  // The garrison fights to the last man.
  lastStand: boolean;
  // A battle at the gates: outposts produce nothing until it ends.
  besieged: boolean;
  // Grain per hour (world speed 1) for administration (founded villages).
  adminUpkeep: number;
  // The owner's research effects.
  bonuses: Record<string, number>;
  // How low its grain may fall for armies quartered in it or filling up,
  // as its owner set it (null: data/armies.json quarters.settlementFloor of
  // its grain storage; sim/quarters.ts).
  armyFloor: number | null;
  // Razed: what stood (plots), since when, and while rebuilding when it
  // stands again; with what rebuilding costs.
  // A refugee camp: hordes raid it but never raze it.
  refuge: boolean;
  // Its garrison's fighters march out to battles within armies.json
  // respond.range, and come back after.
  answerBattles: boolean;
  ruin: { plots: Record<string, { building: string | null; level: number }>; since: string; rebuildingUntil: string | null } | null;
  training: { unit: string; count: number; startsAt: string; perUnitMs: number; completesAt: string }[];
  resources: {
    amounts: Record<string, number>;
    ratesPerHour: Record<string, number>;
    capacity: Record<string, number>;
    settledAt: string;
  };
}

export function villageView(village: Village): VillageView {
  const { levels, queue, ledger, garrison, training } = village.state;
  return {
    id: village.id,
    worldId: village.worldId,
    ownerAccountId: village.ownerAccountId,
    name: village.name,
    q: village.q,
    r: village.r,
    plots: { ...village.state.plots },
    levels: { ...levels },
    queue: queue.map((item) => ({
      plot: item.plot,
      building: item.building,
      targetLevel: item.targetLevel,
      startsAt: item.startsAt.toISOString(),
      completesAt: item.completesAt.toISOString(),
    })),
    garrison: { ...garrison },
    // The Garrison's defenders (buildings.json garrison).
    defenders: { ...(village.state.defenders ?? {}) },
    away: { ...village.state.away },
    stance: village.state.stance,
    lastStand: village.state.lastStand ?? false,
    besieged: village.state.besieged,
    adminUpkeep: village.state.adminUpkeep,
    bonuses: { ...village.state.bonuses },
    armyFloor: village.state.armyFloor ?? null,
    ruin: village.ruin ?? null,
    refuge: village.refuge === true,
    answerBattles: village.answerBattles === true,
    training: training.map((batch) => ({
      unit: batch.unit,
      count: batch.count,
      startsAt: batch.startsAt.toISOString(),
      perUnitMs: batch.perUnitMs,
      completesAt: batchCompletesAt(batch).toISOString(),
      // Recruited for an army group (null: for the garrison).
      group: batch.group ?? null,
    })),
    resources: {
      amounts: ledger.amounts,
      ratesPerHour: ledger.ratesPerHour,
      capacity: ledger.capacity,
      settledAt: ledger.settledAt.toISOString(),
    },
  };
}

// What everyone knows about a wave. Its composition stays hidden until
// scouted (M1 step 4).
export function waveView(wave: Wave, forecast: March | null = null) {
  return {
    id: wave.id,
    index: wave.index,
    front: wave.front,
    status: wave.status,
    threat: wave.threat,
    spawnAt: wave.spawnAt.toISOString(),
    spawn: wave.spawn,
    targetVillageId: wave.targetVillageId,
    // Each step: [q, r, ms after spawnAt when the horde enters that hex].
    path: wave.path?.map((step) => [step.q, step.r, step.atMs]) ?? null,
    arrivesAt: wave.arrivesAt?.toISOString() ?? null,
    endsAt: wave.endsAt?.toISOString() ?? null,
    // Its rampage clock (from its first target) and the villages it struck.
    rampageEndsAt: wave.rampageEndsAt?.toISOString() ?? null,
    struck: wave.struck,
    ritual: wave.ritual,
    // Which of Ritual Night's watches it came in (dusk, midnight, dawn; null: none).
    watch: wave.watch,
    // The enemy leader at its head (see leaders), if any.
    leaderId: wave.leaderId,
    // Added to its attack and defense: its front's hatred, taken as it set out.
    hatred: wave.hatred,
    // The dark gods' blessings it carries (difficulty.json hordeBlessings), foretold.
    blessings: wave.blessings,
    // The horde it broke away from, for a band a hating horde sent out.
    bandOf: wave.bandOf,
    // A horde on an errand of its own (a bridge quest's host, or a band sent
    // while a stage is raised): {kind, target}.
    errand: wave.errand,
    // A scheduled wave: where it is expected to set out from, its target,
    // its road (as path) and its arrival, were it to set out today.
    forecast: forecast
      ? {
          spawn: { q: forecast.spawn.q, r: forecast.spawn.r },
          targetVillageId: forecast.targetVillageId,
          path: forecast.path.map((step) => [step.q, step.r, step.atMs]),
          arrivesAt: forecast.arrivesAt.toISOString(),
        }
      : null,
  };
}

// Enemy leaders, living and fallen: who they are, how strong, their record.
export function leaderView(data: GameData, leader: EnemyLeader) {
  return {
    id: leader.id,
    front: leader.front,
    name: leader.name,
    title: leaderTitle(data, leader.front, leader),
    level: leader.level,
    xp: leader.xp,
    xpToNext: leader.level >= data.leaders.maxLevel ? null : leaderXpToNext(data, leader.level),
    skills: leader.skills,
    effects: leaderEffects(data, leader),
    status: leader.status,
    woundedUntil: leader.woundedUntil?.toISOString() ?? null,
    battles: leader.battles,
    wins: leader.wins,
    losses: leader.losses,
    razed: leader.razed,
    kills: leader.kills,
    grudgeVillageId: leader.grudgeVillageId,
    diedAt: leader.diedAt?.toISOString() ?? null,
  };
}

export async function leadersView(client: DbClient, data: GameData, worldId: number) {
  return (await listLeaders(client, worldId)).map((l) => leaderView(data, l));
}

export async function wavesView(client: DbClient, data: GameData, world: World) {
  const waves = await listActiveWaves(client, world.id);
  const forecasts = await forecastMarches(client, data, world, waves);
  return waves.map((wave) => waveView(wave, forecasts.get(wave.id) ?? null));
}

// Scout missions and their reports are shared with the whole group.
export function missionView(mission: ScoutMission) {
  return {
    id: mission.id,
    villageId: mission.villageId,
    waveId: mission.waveId,
    sent: mission.sent,
    // Scouts sent by kind.
    units: mission.units,
    status: mission.status,
    target: mission.target,
    departsAt: mission.departsAt.toISOString(),
    arrivesAt: mission.arrivesAt.toISOString(),
    returnsAt: mission.returnsAt.toISOString(),
    report: mission.report,
  };
}

export async function scoutingView(client: DbClient, worldId: number) {
  return (await listMissions(client, worldId)).map(missionView);
}

// Scouts out searching for ruins, and the latest back (siteId: what they found).
export function ruinSearchView(search: RuinSearch) {
  return {
    id: search.id,
    villageId: search.villageId,
    scouts: search.scouts,
    status: search.status,
    departsAt: search.departsAt.toISOString(),
    returnsAt: search.returnsAt.toISOString(),
    siteId: search.foundSiteId,
  };
}

// Battles are fought in the open: both sides' numbers are visible.
// `front`: whose horde or camp the enemy came from (null when unknown).
export function battleView(battle: Battle, attackerNow: Record<string, number>, front: string | null = null, leaderId: number | null = null) {
  return {
    id: battle.id,
    front,
    leaderId,
    waveId: battle.waveId,
    campId: battle.campId,
    siteId: battle.siteId,
    villageId: battle.villageId,
    q: battle.q,
    r: battle.r,
    setup: battle.setup,
    status: battle.status,
    round: battle.round,
    attackerStance: battle.attackerStance,
    attackerInitial: battle.attackerInitial,
    attackerNow,
    defenderInitial: battle.defenderInitial,
    rounds: battle.rounds,
    loot: battle.loot,
    decision: battle.decision,
    startedAt: battle.startedAt.toISOString(),
    endedAt: battle.endedAt?.toISOString() ?? null,
  };
}

export async function battlesView(client: DbClient, worldId: number) {
  const battles = await listRecentBattles(client, worldId);
  const waves = new Map<number, { composition: Record<string, number>; front: string; leader_id: number | null }>();
  const camps = new Map<number, string>();
  if (battles.length) {
    const { rows } = await client.query<{ id: number; composition: Record<string, number>; front: string; leader_id: number | null }>(
      'SELECT id, composition, front, leader_id FROM waves WHERE id = ANY($1)',
      [battles.map((b) => b.waveId).filter((id) => id !== null)],
    );
    for (const row of rows) waves.set(row.id, row);
    const campRows = await client.query<{ id: number; front: string }>('SELECT id, front FROM camps WHERE id = ANY($1)', [
      battles.map((b) => b.campId).filter((id) => id !== null),
    ]);
    for (const row of campRows.rows) camps.set(row.id, row.front);
  }
  // A camp's numbers after the assault: its start minus what fell.
  const after = (battle: Battle) => {
    const left: Record<string, number> = { ...battle.attackerInitial };
    for (const round of battle.rounds) for (const [unit, n] of Object.entries(round.attackerLosses)) left[unit] = (left[unit] ?? 0) - n;
    return Object.fromEntries(Object.entries(left).filter(([, n]) => n > 0));
  };
  return battles.map((battle) =>
    battleView(
      battle,
      battle.waveId === null ? after(battle) : (waves.get(battle.waveId)?.composition ?? {}),
      battle.waveId !== null ? (waves.get(battle.waveId)?.front ?? null) : battle.campId !== null ? (camps.get(battle.campId) ?? null) : null,
      battle.waveId !== null ? (waves.get(battle.waveId)?.leader_id ?? null) : null,
    ),
  );
}

export function raidView(raid: Raid) {
  return {
    id: raid.id,
    waveId: raid.waveId,
    villageId: raid.villageId,
    q: raid.q,
    r: raid.r,
    levelAfter: raid.levelAfter,
    at: raid.at.toISOString(),
  };
}

export async function raidsView(client: DbClient, worldId: number) {
  return (await listRecentRaids(client, worldId)).map(raidView);
}

export function caravanView(caravan: Caravan) {
  return {
    id: caravan.id,
    villageId: caravan.villageId,
    // null: the Holy City vault (unless destinationFortId names the fort
    // it fills).
    destinationVillageId: caravan.destinationVillageId,
    destinationFortId: caravan.destinationFortId,
    // A shipyard it brings resources to.
    destinationShipyardId: caravan.destinationShipyardId,
    kind: caravan.kind,
    caravans: caravan.caravans,
    cargo: caravan.cargo,
    carriedBack: caravan.carriedBack,
    status: caravan.status,
    // Each step: [q, r, ms after departsAt]; the way home is the same road
    // backwards, starting at arrivesAt.
    path: caravan.path.map((step) => [step.q, step.r, step.atMs]),
    departsAt: caravan.departsAt.toISOString(),
    arrivesAt: caravan.arrivesAt.toISOString(),
    returnsAt: caravan.returnsAt.toISOString(),
    // Troops guarding it, and what happened if a camp ambushed it.
    escort: caravan.escort,
    ambush: caravan.ambush,
    // What it brings back from where it goes (its owner's own), or null.
    retrieve: caravan.retrieve,
    // Hero gear it carries (out, or home).
    gear: caravan.gear,
  };
}

export function vaultView(data: GameData, vault: Vault) {
  return {
    level: vault.level,
    amounts: vault.amounts,
    capacity: vaultCapacity(data, vault.level),
    upgradingTo: vault.upgradingTo,
    upgradeCompletesAt: vault.upgradeCompletesAt?.toISOString() ?? null,
    // Hero gear any player may fetch.
    armory: vault.armory,
    // What each player brought in (account id -> resources).
    donors: vault.donors,
  };
}

export function bountyView(bounty: Bounty) {
  return {
    id: bounty.id,
    villageId: bounty.villageId,
    ownerAccountId: bounty.ownerAccountId,
    // What the poster gives, and asks for (they get it less the fee).
    offer: bounty.offer,
    want: bounty.want,
    // The fee they paid when posting it.
    fee: bounty.fee,
    // Gear offered too (item ids).
    items: bounty.items,
    status: bounty.status,
    createdAt: bounty.createdAt.toISOString(),
  };
}

export async function logisticsView(client: DbClient, data: GameData, worldId: number) {
  return {
    caravans: (await listCaravans(client, worldId)).map(caravanView),
    vault: vaultView(data, await loadVault(client, worldId)),
    // The Market's bounty board: every open bounty.
    bounties: (await openBounties(client, worldId)).map(bountyView),
  };
}

export function expeditionView(expedition: Expedition) {
  return {
    id: expedition.id,
    villageId: expedition.villageId,
    q: expedition.q,
    r: expedition.r,
    name: expedition.name,
    settlers: expedition.settlers,
    status: expedition.status,
    failure: expedition.failure,
    foundedVillageId: expedition.foundedVillageId,
    // Like caravans: [q, r, ms after departsAt]; home is the road backwards.
    path: expedition.path.map((step) => [step.q, step.r, step.atMs]),
    departsAt: expedition.departsAt.toISOString(),
    arrivesAt: expedition.arrivesAt.toISOString(),
    returnsAt: expedition.returnsAt.toISOString(),
  };
}

export async function expeditionsView(client: DbClient, worldId: number) {
  return (await listExpeditions(client, worldId)).map(expeditionView);
}

// Everyone's research is visible to the group (co-op specialization).
export function researchView(entry: ResearchEntry) {
  return {
    accountId: entry.accountId,
    tech: entry.tech,
    status: entry.status,
    villageId: entry.villageId,
    startedAt: entry.startedAt.toISOString(),
    // While funding, not yet known (its start time).
    completesAt: entry.completesAt.toISOString(),
    // The group's: what it costs and what has been sent (null: research from
    // before it was shared).
    cost: entry.cost,
    paid: entry.paid,
    // What each member sent toward it (account id -> resources).
    donors: entry.donors,
  };
}

export async function researchListView(client: DbClient, worldId: number) {
  return (await listResearch(client, worldId)).map(researchView);
}

// The techs waiting behind the one under way, in order, each already paid.
export function queuedTechView(entry: QueuedTech) {
  return { id: entry.id, accountId: entry.accountId, villageId: entry.villageId, tech: entry.tech, cost: entry.cost, embers: entry.embers, queuedAt: entry.queuedAt.toISOString() };
}

export async function researchQueueView(client: DbClient, worldId: number) {
  return (await listResearchQueue(client, worldId)).map(queuedTechView);
}

// Heroes are visible to the whole group, with the quests each is offered.
export function heroView(data: GameData, hero: Hero, offers: readonly (QuestOffer | ArmyQuestOffer)[] = [], armyQuest: ArmyQuest | null = null) {
  return {
    accountId: hero.accountId,
    // Who it is in the roster (data/heroes.json), for its portrait and traits.
    kind: hero.kind,
    name: hero.name,
    status: hero.status,
    // Where it stands (or, travelling, where it is heading).
    villageId: hero.villageId,
    // Leading this army (status 'with_army').
    armyId: hero.armyId,
    level: hero.level,
    xp: hero.xp,
    xpToNext: hero.level >= data.heroes.maxLevel ? null : xpToNext(data, hero.level),
    skillPoints: hero.skillPoints,
    skills: hero.skills,
    // The legend it became at the highest level (heroes.json legends; null: none).
    legend: hero.legend ?? null,
    gear: hero.gear,
    inventory: hero.inventory,
    // What it adds to the troops it leads (battle skills, gear, legend), and
    // to everything of its player's (realm skills).
    bonuses: heroBonuses(data, hero),
    realmBonuses: heroBonuses(data, hero, 'realm'),
    path: hero.path?.map((step) => [step.q, step.r, step.atMs]) ?? null,
    departsAt: hero.departsAt?.toISOString() ?? null,
    arrivesAt: hero.arrivesAt?.toISOString() ?? null,
    woundedUntil: hero.woundedUntil?.toISOString() ?? null,
    // The quest it is on (status 'questing'), and the ones it is offered.
    quest: hero.quest,
    offers,
    // The army quest it leads its army on: its place, and when it is gone.
    armyQuest,
  };
}

export async function heroesView(base: DbClient, data: GameData, worldId: number, at: Date = new Date()) {
  const client = memoReads(base);
  const world = await getWorld(client, worldId);
  const out = [];
  for (const hero of await listHeroes(client, worldId)) out.push(heroView(data, hero, await heroQuestOffers(client, data, world, hero, at), await armyQuestOf(client, worldId, hero.accountId)));
  return out;
}

// Generals are visible to the whole group.
export function generalView(data: GameData, general: General) {
  return {
    id: general.id,
    accountId: general.accountId,
    name: general.name,
    status: general.status,
    // Where it stands (or is recruited, or heading).
    villageId: general.villageId,
    // Leading this army (status 'with_army').
    armyId: general.armyId,
    level: general.level,
    xp: general.xp,
    xpToNext: general.level >= data.heroes.generals.maxLevel ? null : generalXpToNext(data, general.level),
    // Its combat skills by rank, points left to spend, and what it wears.
    skills: general.skills,
    skillPoints: general.skillPoints,
    gear: general.gear,
    // What it adds to the troops it leads.
    bonuses: generalBonuses(data, general),
    // Its trait: how it maneuvers (battle.json lines).
    trait: generalTrait(data, general.id),
    path: general.path?.map((step) => [step.q, step.r, step.atMs]) ?? null,
    departsAt: general.departsAt?.toISOString() ?? null,
    // Ready (recruiting) or arriving (traveling).
    until: general.until?.toISOString() ?? null,
  };
}

export async function generalsView(client: DbClient, data: GameData, worldId: number) {
  return (await listGenerals(client, worldId)).map((g) => generalView(data, g));
}

export function orderView(order: StoredOrder) {
  return {
    id: order.id,
    villageId: order.villageId,
    ...order.spec,
    lastResult: order.lastResult,
    lastRunAt: order.lastRunAt?.toISOString() ?? null,
  };
}

export async function ordersView(client: DbClient, worldId: number) {
  return (await listOrders(client, { worldId })).map(orderView);
}

export function notificationView(n: Notification) {
  return {
    id: n.id,
    kind: n.kind,
    tier: n.tier,
    title: n.title,
    body: n.body,
    createdAt: n.createdAt.toISOString(),
    read: n.readAt !== null,
  };
}

// A player's own notifications in a world, newest first.
export async function inboxView(client: DbClient, accountId: number, worldId: number) {
  return {
    notifications: (await listNotifications(client, accountId, worldId)).map(notificationView),
    unread: await unreadCount(client, accountId, worldId),
  };
}

export function armyView(army: Army) {
  return {
    id: army.id,
    ownerAccountId: army.ownerAccountId,
    homeVillageId: army.homeVillageId,
    targetVillageId: army.targetVillageId,
    target: [army.targetQ, army.targetR],
    heroAccountId: army.heroAccountId,
    generalId: army.generalId,
    orders: army.orders,
    // Its own battle stance.
    stance: army.stance,
    // It fights to the last man.
    lastStand: army.lastStand,
    // Carried home from a cleared camp.
    loot: army.loot,
    units: army.units,
    status: army.status,
    battleId: army.battleId,
    // [q, r, ms after departsAt]; home is the same road backwards from leavesAt.
    path: army.path.map((step) => [step.q, step.r, step.atMs]),
    departsAt: army.departsAt.toISOString(),
    arrivesAt: army.arrivesAt.toISOString(),
    leavesAt: army.leavesAt?.toISOString() ?? null,
    returnsAt: army.returnsAt?.toISOString() ?? null,
    // Grain carried at supplyAt (null: fed by its home village), and when
    // the food ran out, once settled.
    supply: army.supply,
    supplyAt: army.supplyAt?.toISOString() ?? null,
    hungrySince: army.hungrySince?.toISOString() ?? null,
    // When its wagons stand ready in a ring (a wagon fort), or null.
    wagonFortAt: army.wagonFortAt?.toISOString() ?? null,
    // It comes home by itself once its errand is done.
    returnHome: army.returnHome,
    crossIce: army.crossIce,
    // A raid beyond the map's edge: front, depth, stage reached, battles, finds.
    // An expedition on a front map keeps its map's seed to itself (the
    // map is read through /v1/armies/:id/front-map, fogged).
    raid: army.raid?.expedition ? { ...army.raid, expedition: expeditionProgress(army.raid.expedition) } : army.raid,
    // Quartered in a settlement or fort since then: the place
    // feeds it, and its own grain keeps (null: it eats its own).
    quarteredAt: army.quarteredAt?.toISOString() ?? null,
    // It answers battles nearby; where it stood before it went to one.
    respond: army.respond,
    post: army.post,
    // The army group it marches to join (null: none).
    groupId: army.groupId,
  };
}

export async function armiesView(client: DbClient, worldId: number) {
  return (await listArmies(client, worldId)).map(armyView);
}

// An army group: its name, home, the troops it should hold and the army it
// fields (null: none standing yet).
export function armyGroupView(group: ArmyGroup) {
  return {
    id: group.id,
    ownerAccountId: group.ownerAccountId,
    name: group.name,
    homeVillageId: group.homeVillageId,
    composition: group.composition,
    armyId: group.armyId,
  };
}

export async function armyGroupsView(client: DbClient, worldId: number) {
  return (await listArmyGroups(client, worldId)).map(armyGroupView);
}

export function fortView(fort: Fort) {
  return {
    id: fort.id,
    // Always 'fort' (a Camp, Fort, Fortress or Castle by its Keep).
    kind: fort.kind,
    ownerAccountId: fort.ownerAccountId,
    villageId: fort.villageId,
    q: fort.q,
    r: fort.r,
    status: fort.status,
    completesAt: fort.completesAt.toISOString(),
    grain: fort.grain,
    // How low its grain may fall for armies, as its owner set it (null: 0).
    armyFloor: fort.armyFloor,
    // A fort's buildings (forts.json; plot -> {kind, level}) and the one
    // rising ({plot, kind, level, completesAt}, or null).
    plots: fort.plots,
    // The levels queued, the first rising (forts.json queueSlots).
    queue: fort.queue,
    work: fort.queue[0] ?? null,
    // Its Militia Garrison's defenders (unit -> count), who never leave it.
    defenders: fort.defenders,
    // When an army last held it, or it last had grain (bandits take it
    // forts.json takeoverHours after, once it has neither).
    mannedAt: fort.mannedAt?.toISOString() ?? null,
  };
}

export async function fortsView(client: DbClient, worldId: number) {
  return (await listForts(client, worldId)).map(fortView);
}

// The enemy lands of a world as the map shows them: the seed they are made
// from (sim/enemyLands.ts, the client makes them the same way) and how many
// bands of each front are seen; deeper ones lie in fog.
export function enemyView(data: GameData, world: World): { seed: number; sight: Record<string, number> } {
  return { seed: world.seed, sight: Object.fromEntries(world.activeFronts.map((f) => [f, sightOf(data, world, f)])) };
}

export function worldSummary(world: World) {
  return {
    id: world.id,
    name: world.name,
    status: world.status,
    inviteCode: world.inviteCode,
    speed: world.speed,
    maxPlayers: world.maxPlayers,
    hostAccountId: world.hostAccountId,
    startedAt: world.startedAt?.toISOString() ?? null,
    sanctity: world.sanctity,
    embers: world.embers,
    // Each front's hatred (horde.json hatred), by front: its next horde to
    // set out takes it all.
    hatred: world.hatred,
    // The gods' blessings (events.json blessings): when each came (null: not
    // yet), and the longest river line the players have dug.
    blessings: { water: world.blessings.water ?? null, forge: world.blessings.forge ?? null, riverLine: world.blessings.riverLine ?? 0 },
    difficulty: world.difficulty,
    // Players may attack each other's villages (armies.json pvp).
    pvp: world.pvp,
    // A solo world: one player, nobody joins.
    solo: world.solo,
    // The enemy lands as front maps (sim/frontMap.ts), and what each front
    // remembers between expeditions.
    frontMaps: world.frontMaps,
    clockUtcOffset: world.clockUtcOffset,
    frontStates: world.frontMaps ? Object.fromEntries(world.activeFronts.map((f) => [f, frontStateOf(world.frontStates, f)])) : {},
    // Hordes don't arrive in the group's quiet hours (minutes after local midnight).
    quietHours: quietWindow(world),
    // When Ritual Night's hordes set out, and when the run ended.
    ritualAt: world.ritualAt?.toISOString() ?? null,
    endedAt: world.endedAt?.toISOString() ?? null,
    // How the run is remembered (sim/grades.ts): the oaths sworn and kept,
    // its grade (0 lost .. 3; null until over), its chronicle of moments.
    oaths: world.oaths,
    oathsKept: world.oathsKept,
    grade: world.grade,
    chronicle: world.chronicle,
    // When the Black Moon rises (bridge.json blackMoon), and how the run
    // was won: 'full' with the Arch, 'lesser' without (null: not won).
    blackMoonAt: world.blackMoonAt?.toISOString() ?? null,
    // Ritual Night's watch ('called' until dusk, then dusk, midnight, dawn;
    // null: not called, or a night from before the watches), and when it
    // was called (the group may set its hour until chooseHours after).
    ritualWatch: world.ritualWatch,
    ritualCalledAt: world.ritualCalledAt?.toISOString() ?? null,
    // The run's patron god (events.json blessings.patrons; null: none yet).
    patron: world.patron,
    // The Holy City's works (horde.json holyCity.works): each one's level,
    // and the one being built ({work, level, until}).
    // The works' levels, and those queued (the first being raised).
    cityWorks: { levels: world.cityWorks.levels ?? {}, queue: worksQueue(world.cityWorks), building: worksQueue(world.cityWorks)[0] ?? null },
    victory: world.victory,
  };
}

// Everything a member needs to render the world. Co-op: every member sees
// every village in full.
export async function worldView(base: DbClient, data: GameData, world: World, at: Date = new Date()) {
  // Its parts share their sources: each is read once.
  const client = memoReads(base);
  const members = await listMembers(client, world.id);
  const villages = await listVillages(client, world.id);
  const waves = await wavesView(client, data, world);
  const scouting = await scoutingView(client, world.id);
  const ruinSearches = (await listRuinSearches(client, world.id)).map(ruinSearchView);
  const lastSearches = await lastRuinSearches(client, world.id);
  const battles = await battlesView(client, world.id);
  const raids = await raidsView(client, world.id);
  const expeditions = await expeditionsView(client, world.id);
  const research = await researchListView(client, world.id);
  const researchQueue = await researchQueueView(client, world.id);
  const heroes = await heroesView(client, data, world.id, at);
  const generals = await generalsView(client, data, world.id);
  const leaders = await leadersView(client, data, world.id);
  const orders = await ordersView(client, world.id);
  const armies = await armiesView(client, world.id);
  const forts = await fortsView(client, world.id);
  const armyGroups = await armyGroupsView(client, world.id);
  // Captives (a daily event) carry what freeing them brings, and when they go.
  const camps = (await listCamps(client, world.id)).map((c) => ({
    id: c.id,
    kind: c.kind,
    front: c.front,
    q: c.q,
    r: c.r,
    size: total(c.units),
    waveId: c.waveId,
    reward: c.reward ?? null,
    endsAt: c.endsAt?.toISOString() ?? null,
    // A bridge quest's lair: the quest it answers.
    quest: c.quest ?? null,
    // The one player it is for, who alone sees it (a hero's army quest, a
    // starter camp); null: everyone's.
    owner: privateOwner(c.quest),
    // A bandit camp anyone may hire whole as mercenaries (units.json
    // mercenaries): who they become and what it costs; null: not for hire.
    hire: c.kind === 'bandit' && privateOwner(c.quest) === null ? hireOffer(data, c.front, c.units) : null,
  }));
  const sites = (await listSites(client, world.id)).map((s) => ({
    id: s.id,
    kind: s.kind,
    q: s.q,
    r: s.r,
    status: s.status,
    // How many guard it, once someone has fought them (null: unknown).
    guardians: s.guardiansSeen ? total(s.guardians) : null,
    exploredBy: s.exploredBy,
    find: s.find,
    exploredAt: s.exploredAt?.toISOString() ?? null,
    // A hard ruin (a daily event), and when it goes if nobody comes.
    hard: s.hard ?? false,
    endsAt: s.endsAt?.toISOString() ?? null,
    // A bridge quest's ruin: the quest it answers.
    quest: s.quest ?? null,
    // The one player it is for (a hero's army quest's barrow); null: everyone's.
    owner: privateOwner(s.quest),
  }));
  // Shipyards (a daily event): what the boat costs and what is paid, while
  // it is built when raiders come next, and the river edge it sails from.
  // A mountain city (kind 'mountain_city') is built the same way.
  const shipyards = (await listShipyards(client, world.id)).map((s) => ({
    id: s.id,
    kind: s.kind,
    q: s.q,
    r: s.r,
    edge: [s.edge.a.q, s.edge.a.r, s.edge.b.q, s.edge.b.r],
    status: s.status,
    cost: s.cost,
    paid: s.paid,
    // What each player paid toward it (account id -> resources).
    donors: s.donors,
    // The land whose raiders strike it.
    front: s.front,
    raiders: total(s.raiders),
    raids: s.raids,
    // Times raiders burned its work (data/events.json shipyard.maxBurns: it is lost).
    burns: s.burns,
    endsAt: s.endsAt?.toISOString() ?? null,
    completesAt: s.completesAt?.toISOString() ?? null,
    nextRaidAt: s.nextRaidAt?.toISOString() ?? null,
  }));
  // Achievements earned this run, in the order earned.
  const achievements = (await listAchievements(client, world.id)).map((a) => ({ accountId: a.accountId, achievement: a.achievement, earnedAt: a.earnedAt.toISOString() }));
  const lore = (await listScrolls(client, world.id)).map((l) => ({ scroll: l.scroll, accountId: l.accountId, siteId: l.siteId, foundAt: l.foundAt.toISOString() }));
  const bridge = (await findBridge(client, world.id)) ?? (world.startedAt ? newBridge(world.startedAt, world.sanctity) : null);
  const fear = [...(await loadFear(client, world.id)).entries()].map(([key, value]) => [...key.split(',').map(Number), Math.round(value * 10) / 10]);
  const logistics = world.status === 'lobby' ? { caravans: [], vault: null, bounties: [] } : await logisticsView(client, data, world.id);
  const map =
    world.status === 'lobby'
      ? null
      : {
          radius: world.radius,
          activeFronts: world.activeFronts,
          hexes: await loadHexes(client, world.id),
          // [aq, ar, bq, br, crossing]: river edges, and their bridges ('standing', 'building' or 'none').
          rivers: (await listRiverEdges(client, world.id)).map((e) => [e.a.q, e.a.r, e.b.q, e.b.r, e.crossing, e.size]),
          // [aq, ar, bq, br, status, level]: roads ('building', 'standing',
          // or 'upgrading': standing at `level` while improved to the next).
          roads: (await listRoadEdges(client, world.id)).map((e) => [e.a.q, e.a.r, e.b.q, e.b.r, e.status, e.level, ...(e.damaged ? [true] : [])]),
          // [aq, ar, bq, br, kind, status, tier, ownerAccountId, completesAt, front, side]:
          // walls ('wall') and gatehouses ('gate') along edges (field.json
          // edgeWalls); 'building' (tier 0), 'standing', or 'upgrading':
          // standing at `tier` while raised to the next. `front`: the enemy
          // front's, in its lands (null: a player's). `side`: 0 along a dry
          // edge, 1 or 2 on the bank of a or b of a river edge.
          walls: (await listEdgeWalls(client, world.id)).map((w) => [w.a.q, w.a.r, w.b.q, w.b.r, w.kind, w.status, w.tier, w.ownerAccountId, w.completesAt?.toISOString() ?? null, w.front, w.side]),
          // [q, r, action, villageId, completesAt]: land being reshaped (field.json terraform).
          terraforms: (await listTerraforms(client, world.id)).map((t) => [t.cell.q, t.cell.r, t.action, t.villageId, t.completesAt.toISOString()]),
          // The enemy lands beyond the edge: their seed and each front's bands seen.
          // Front maps: no lands beyond the edge to draw.
          enemy: world.frontMaps ? null : enemyView(data, world),
          // The enemy's settlements in the bands seen (sim/enemySettlements.ts).
          settlements: (await listEnemySettlements(client, world.id))
            .filter((s) => s.band <= sightOf(data, world, s.front))
            .map((s) => ({
              id: s.id, front: s.front, kind: s.kind, name: settlementName(data, s.front, s.kind), band: s.band, q: s.cell.q, r: s.cell.r, status: s.status,
              level: settlementLevel(data, s.foundedAt, at, world.speed), foundedAt: s.foundedAt.toISOString(),
              // The hero or general stationed there (enemy-lands.json
              // champions; null: none, or slain), and until when a raid's
              // sack left it without a garrison (null: not sacked).
              champion: s.championSlainAt ? null : settlementChampion(data, world.seed, s, seasonAt(data, world, at).day),
              sackedUntil: sacked(s, at) ? s.sackedUntil!.toISOString() : null,
            })),
          // The enemy's war bands seen (scheduler/enemyForces.ts bandsView).
          bands: bandsView(data, world, await listEnemyBands(client, world.id), at),
        };
  // Each member's army slots (sim/slots.ts): used and given.
  const slots = new Map<number, { used: number; cap: number }>();
  for (const m of members) slots.set(m.accountId, await armySlotsOf(client, data, world.id, m.accountId));
  return {
    ...worldSummary(world),
    members: members.map((m) => ({
      accountId: m.accountId,
      displayName: m.displayName,
      clan: m.clan,
      heroKind: m.heroKind,
      onboarding: m.onboarding,
      onboardingClaimed: m.onboardingClaimed,
      // Units bought that grow dearer (units.json costStep): unit -> count.
      bought: m.bought,
      // Their rally point: where newly trained troops march (null: none).
      rallyVillageId: m.rallyVillageId,
      // Or their rally fort: troops march there and hold it.
      rallyFortId: m.rallyFortId,
      // When they may send their next merchant caravan (null: now).
      merchantReadyAt: m.merchantReadyAt?.toISOString() ?? null,
      // Their Blacksmith's forged levels (unit -> line -> level) and the
      // improvement being forged ({unit, line, level, villageId, completesAt} or null).
      smithing: m.smithing,
      smithWork: m.smithWork,
      smithQueue: m.smithQueue,
      // Mokosh's mercy on them (sim/mercy.ts): until when and how strong (null: none).
      mercyUntil: m.mercyUntil?.toISOString() ?? null,
      mercyPower: m.mercyPower,
      // Since when a caretaker runs their villages while they are away (null: none).
      caretakerSince: m.caretakerSince?.toISOString() ?? null,
      // How notorious they are for attacking other players (PvP worlds).
      notoriety: m.notoriety,
      // What they did in the run, for its epilogue (db/chronicle.ts).
      tally: m.tally,
      // Their own Svarog's Embers (the world's `embers` is everyone's together).
      embers: m.embers,
      // Their army slots (units.json armySlots): {used, cap}.
      armySlots: slots.get(m.accountId),
      // When their scouts may next search for ruins (null: never searched).
      ruinSearchReadyAt: lastSearches.has(m.accountId) ? ruinSearchReadyAt(data, lastSearches.get(m.accountId)!, world.speed).toISOString() : null,
      // Research their Academies brought in by settledAt (null: none yet),
      // and what comes in per hour since.
      // Their research goal and share of production (research.json goals).
      researchGoal: m.researchGoal,
      researchShare: m.researchShare,
      // How much each front's hordes are after them (horde.json aggro): front -> amount.
      aggro: m.aggro ?? {},
      research: {
        points: m.researchPoints,
        perHour: villages.filter((v) => v.ownerAccountId === m.accountId).reduce((sum, v) => sum + researchPerHour(data, v.state.plots, world.speed), 0),
        settledAt: m.researchSettledAt?.toISOString() ?? null,
      },
    })),
    villages: villages.map(villageView),
    // PvP worlds: until when each village is safe from other players (armies.json pvp).
    ...(world.pvp
      ? { protectedUntil: Object.fromEntries(villages.map((v) => [v.id, protectedUntil(data, world, v.foundedAt)?.toISOString() ?? null])) }
      : {}),
    waves,
    scouting,
    ruinSearches,
    battles,
    raids,
    expeditions,
    research,
    researchQueue,
    // Svarog's Embers given to techs ahead of their turn (tech -> how many).
    researchEmbers: await researchEmbers(client, world.id),
    heroes,
    generals,
    leaders,
    orders,
    armies,
    armyGroups,
    forts,
    camps,
    // Ancient sites, and the group's lore scrolls.
    sites,
    lore,
    achievements,
    shipyards,
    // The Kalinov Bridge (see sim/bridge.ts).
    bridge,
    // [q, r, fear]: where hordes were beaten, and how much they remember it.
    fear,
    // Hand-overs still running, and what delegates did lately.
    delegations: (await activeDelegations(client, world.id, at)).map((d) => ({ ...d, since: d.since.toISOString(), until: d.until.toISOString() })),
    delegationLog: (await recentDelegationLog(client, world.id)).map((e) => ({ ...e, at: e.at.toISOString() })),
    // How a finished run went (null while it goes on).
    run: await runSummary(client, world),
    ...logistics,
    map,
  };
}
