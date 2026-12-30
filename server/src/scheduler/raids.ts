// Raids on the scheduler (data/raids.json): an army sent to raid a front
// marches to the map's edge on its side (army_arrive), then fights one
// stage every stageHours (raid_stage): `depth` field battles, then the
// siege of the front's stronghold. Battles won bring loot (as much as it
// can carry), the North's rare finds, and the front's hatred; a raid beaten,
// or done, comes home with what it carries.
import { presetOf } from '../sim/difficulty.js';
import { deleteEnemyBand, listEnemyBands, saveEnemyBand } from '../db/enemyBands.js';
import { deleteEdgeWall, edgeWallsAt } from '../db/edgeWalls.js';
import { addToGarrison, listEnemySettlements, refugeOf, sacked, setChampionSlain, setSacked } from '../db/enemySettlements.js';
import { breachEdgeWall } from './edgeWalls.js';
import { bandHexAt } from './enemyForces.js';
import { championEmber, championFactors, settlementChampion } from '../sim/enemyChampions.js';
import { settlementLevel, settlementName } from '../sim/enemySettlements.js';
import { addMoment } from '../db/chronicle.js';
import { onboardingStep } from './onboarding.js';
import { seasonAt, seasonDefense } from '../sim/seasons.js';
import { achieve } from './achievements.js';
import { bridgeQuest } from './bridge.js';
import { villageBonuses } from '../sim/clans.js';
import { z } from 'zod';
import type { GameData, Stance } from '../data/index.js';
import { loadArmy, saveArmy, type Army, type ArmyRaid } from '../db/armies.js';
import { insertBattle, recordRound, type RoundLog } from '../db/battles.js';
import { heroWithArmy, loadHero, saveHero, type Hero } from '../db/heroes.js';
import { generalWithArmy } from '../db/generals.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { addScroll, listScrolls } from '../db/sites.js';
import { loadVillage } from '../db/villages.js';
import { addEmbers, getWorld, listMembers, widenSight, type World } from '../db/worlds.js';
import { lastingHatred } from './blessings.js';
import { RuleError } from '../errors.js';
import { playerStats, total } from '../sim/battle.js';
import { combine, commonItems, handGear, heroBonuses } from '../sim/heroes.js';
import { loadVault, saveVault } from '../db/vaults.js';
import { championsFall, championsOf, commandBonuses } from './champions.js';
import { generalBonuses } from '../sim/generals.js';
import { hex, hexEquals } from '../sim/hex.js';
import { edgeKey } from '../sim/land.js';
import type { Front } from '../sim/mapgen.js';
import { carryHome, northFinds, raidBattle, raidStance, siegeWallDefense, type RaidStage, raidCapacity, raidEdge, raidLoot, raidRoad, raidStage, raidStageTimes, raidSupplies, strikeShare, strikeStage, type RaidFind } from '../sim/raids.js';
import { addSupply, type Supplied } from '../sim/supply.js';
import { addUnits, armySpeed } from '../sim/armies.js';
import { garrisonOf, scoutsIn } from '../sim/enemyForces.js';
import { sightOf } from '../sim/enemyLands.js';
import { emptyResources, mapResources } from '../sim/resources.js';
import { createRng } from '../sim/rng.js';
import { combatants, withIntel } from '../sim/scouting.js';
import { waveLevel } from '../sim/waves.js';
import { armyLand, armyLosses, dispatchArmy, moveArmy, planHunger, sendHome, terrainOf } from './armies.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { generalAfterBattle } from './generals.js';
import { heroAfterBattle } from './heroes.js';
import { tell } from './notices.js';
import { refreshBonuses } from './research.js';
import { angerFront, announceNext } from './waves.js';
import { endWave, loadWave, setWaveStrength } from '../db/waves.js';
import { commandOf } from '../sim/lines.js';
import { armyWallPayload, roadOf } from './armyWalls.js';
import type { EdgeWall } from '../db/edgeWalls.js';
import { crossingWeakness, overTemporaryBridge, weakened } from '../sim/crossing.js';
import { bandOf as enemyBandOf } from '../sim/enemyLands.js';
import type { Hex } from '../sim/hex.js';
import { armyPower } from '../sim/retaliation.js';

const MS_PER_HOUR = 3_600_000;

export const raidStagePayload = z.object({ armyId: z.number().int(), stage: z.number().int().positive() });
const raidWallPayload = z.object({ armyId: z.number().int(), q: z.number().int(), r: z.number().int() });
export type RaidStagePayload = z.infer<typeof raidStagePayload>;

export interface RaidOrder {
  homeVillageId: number;
  front: Front;
  depth: number;
  units: Record<string, number>;
  withHero?: boolean | undefined;
  generalId?: number | undefined;
  stance?: Stance | undefined;
  lastStand?: boolean | undefined;
  at: Date;
}

function stageMs(data: GameData, worldSpeed: number): number {
  return (data.raids.stageHours * MS_PER_HOUR) / worldSpeed;
}

// Sends an army from a village to raid a front's lands.
export async function startRaid(client: DbClient, data: GameData, world: World, input: RaidOrder): Promise<Army> {
  if (world.frontMaps) throw new RuleError("This world's enemy lands are front maps: plan an expedition on one");
  if (!world.activeFronts.includes(input.front)) throw new RuleError('No enemy comes from that side in this world');
  if (!Number.isInteger(input.depth) || input.depth < 1 || input.depth > data.raids.maxDepth) throw new RuleError(`A raid goes 1 to ${data.raids.maxDepth} fields deep`);
  if (world.radius === null) throw new RuleError('This world has no map yet');
  const home = await loadVillage(client, input.homeVillageId);
  const edge = raidEdge(data, await terrainOf(client, world.id), world.radius, input.front, hex(home.q, home.r));
  if (!edge) throw new RuleError('There is no way out to that side of the map');
  const army = await dispatchArmy(client, data, world, {
    homeVillageId: home.id,
    targetVillageId: null,
    targetHex: edge,
    units: input.units,
    orders: 'raid',
    withHero: input.withHero,
    generalId: input.generalId,
    stance: input.stance,
    lastStand: input.lastStand,
    at: input.at,
  });
  const raid: ArmyRaid = { front: input.front, depth: input.depth, stage: 0, battles: [], finds: [] };
  const raiding: Army = { ...army, raid, loot: emptyResources() };
  await saveArmy(client, raiding);
  return raiding;
}

export interface StrikeOrder {
  homeVillageId: number;
  waveId: number;
  units: Record<string, number>;
  withHero?: boolean | undefined;
  generalId?: number | undefined;
  stance?: Stance | undefined;
  lastStand?: boolean | undefined;
  at: Date;
}

// Sends an army from a village to strike a horde still gathering beyond
// the map's edge, before it sets out (raids.json strike).
export async function startStrike(client: DbClient, data: GameData, world: World, input: StrikeOrder): Promise<Army> {
  if (world.frontMaps) throw new RuleError("In this world a horde gathers at its front's muster ground: strike it there on an expedition");
  const wave = await loadWave(client, input.waveId).catch(() => null);
  if (!wave || wave.worldId !== world.id || wave.bandOf !== null) throw new RuleError('No such horde');
  if (wave.status !== 'scheduled') throw new RuleError('That horde has already set out');
  if (world.radius === null) throw new RuleError('This world has no map yet');
  const home = await loadVillage(client, input.homeVillageId);
  const edge = raidEdge(data, await terrainOf(client, world.id), world.radius, wave.front, hex(home.q, home.r));
  if (!edge) throw new RuleError('There is no way out to that side of the map');
  const army = await dispatchArmy(client, data, world, {
    homeVillageId: home.id,
    targetVillageId: null,
    targetHex: edge,
    units: input.units,
    orders: 'raid',
    withHero: input.withHero,
    generalId: input.generalId,
    stance: input.stance,
    lastStand: input.lastStand,
    at: input.at,
  });
  const raid: ArmyRaid = { front: wave.front, depth: 0, stage: 0, battles: [], finds: [], waveId: wave.id };
  const striking: Army = { ...army, raid, loot: emptyResources() };
  await saveArmy(client, striking);
  return striking;
}

// An army out in the field (or in a fort) sets out on a raid or a strike
// from where it stands: to the map's edge on the front's side, nearest to
// it. What it wins it carries home, to its home settlement, at the end.
export async function expedition(
  client: DbClient,
  data: GameData,
  world: World,
  army: Army,
  order: { front: Front; depth: number } | { waveId: number },
  at: Date,
): Promise<Army> {
  if (army.status !== 'stationed' || army.targetVillageId !== null) throw new RuleError('Only an army standing out in the field or in a fort sets out from where it stands');
  if (army.raid) throw new RuleError('They are on a raid already');
  if (total(combatants(data, army.units)) === 0) throw new RuleError('Scouts alone don\'t raid');
  if (world.radius === null) throw new RuleError('This world has no map yet');
  if (world.frontMaps) throw new RuleError("This world's enemy lands are front maps: plan an expedition on one");
  let raid: ArmyRaid;
  if ('waveId' in order) {
    const wave = await loadWave(client, order.waveId).catch(() => null);
    if (!wave || wave.worldId !== world.id || wave.bandOf !== null) throw new RuleError('No such horde');
    if (wave.status !== 'scheduled') throw new RuleError('That horde has already set out');
    raid = { front: wave.front, depth: 0, stage: 0, battles: [], finds: [], waveId: wave.id };
  } else {
    if (!world.activeFronts.includes(order.front)) throw new RuleError('No enemy comes from that side in this world');
    if (!Number.isInteger(order.depth) || order.depth < 1 || order.depth > data.raids.maxDepth) throw new RuleError(`A raid goes 1 to ${data.raids.maxDepth} fields deep`);
    raid = { front: order.front, depth: order.depth, stage: 0, battles: [], finds: [] };
  }
  const edge = raidEdge(data, await terrainOf(client, world.id), world.radius, raid.front as Front, hex(army.targetQ, army.targetR));
  if (!edge) throw new RuleError('There is no way out to that side of the map');
  const marching = await moveArmy(client, data, world, army, { hex: edge, orders: 'raid' }, at);
  const raiding: Army = { ...marching, raid, loot: emptyResources() };
  await saveArmy(client, raiding);
  await notifyWorld(client, { worldId: world.id, type: 'armies' });
  return raiding;
}

// At the map's edge: it stands there (beyond it, in the enemy's lands) and
// the first battle comes one stage later.
export async function reachEdge(client: DbClient, data: GameData, world: World, army: Army, at: Date): Promise<void> {
  if (!army.raid) {
    await sendHome(client, world, army, at, data);
    return;
  }
  let raid = army.raid;
  // Its road into the front's lands: straight deeper, slower in fog.
  if (raid.waveId === undefined) {
    const home = await loadVillage(client, army.homeVillageId);
    const land = await armyLand(client, data, world);
    const road = raidRoad(data, {
      land,
      world,
      from: hex(army.targetQ, army.targetR),
      front: raid.front,
      toBand: Math.min(raid.depth + 1, data.enemyLands.bands.length),
      sight: sightOf(data, world, raid.front),
      scouts: scoutsIn(data, army.units),
      hexesPerHour: armySpeed(data, army.units, villageBonuses(data, home.state)),
      worldSpeed: world.speed,
    });
    if (road) {
      raid = { ...raid, road, edgeAt: at.toISOString(), stageAt: raidStageTimes(data, world, road, raid.depth) };
      // Each of the enemy's walls it breaks through on the way: a siege if
      // anyone stands behind it when it gets there (raid_wall).
      for (let i = 1; i < road.length; i++) {
        if (!land.walls?.get(edgeKey(road[i - 1]!, road[i]!))?.some((w) => w.enemy)) continue;
        await scheduleEvent(client, world.id, new Date(at.getTime() + road[i - 1]!.atMs + 1), 'raid_wall', { armyId: army.id, q: road[i]!.q, r: road[i]!.r });
      }
    }
  }
  await saveArmy(client, { ...army, status: 'stationed', raid: { ...raid, power: armyPower(data, army.units) } });
  const payload: RaidStagePayload = { armyId: army.id, stage: raid.stage + 1 };
  // A strike falls on the encampment at once.
  const delay = raid.waveId !== undefined ? 0 : raid.stageAt ? raid.stageAt[0]! : stageMs(data, world.speed);
  await scheduleEvent(client, world.id, new Date(at.getTime() + delay), 'raid_stage', payload);
}

// A raid's battle against `stage.enemy` (a field, the stronghold, or with
// `wallDefense` a siege at the enemy's walls): its losses, the loot it
// carries off (won), the supplies it takes, the report, and what befalls
// its champions. What it means for the raid is the caller's.
export async function fightRaid(
  client: DbClient,
  data: GameData,
  world: World,
  army: Army,
  stage: RaidStage,
  at: Date,
  // `front` and `cell`: an army at the enemy's walls on its own march (not
  // a raid); `weakness`: how much weaker it fights for how it got across
  // (sim/crossing.ts).
  opts: { id: number; wallDefense?: number; enemyFactors?: { attack: number; defense: number }; front?: Front; cell?: Hex; weakness?: number },
) {
  const front = opts.front ?? army.raid!.front;
  const home = await loadVillage(client, army.homeVillageId);
  const hero = await heroWithArmy(client, army.id);
  const general = await generalWithArmy(client, army.id);
  // The home village's buildings count (a Ranch's riders).
  const owned = villageBonuses(data, home.state);
  // The hero commands, else the general, who takes over if the hero falls.
  const bonuses = commandBonuses(data, owned, hero, general);
  const succession = commandBonuses(data, owned, null, general);
  const fighters = combatants(data, army.units);
  const result = raidBattle(data, {
    army: fighters,
    armyStats: weakened(withIntel(data, army.units, playerStats(data, bonuses, false)), opts.weakness ?? 0),
    statsWithoutHero: weakened(withIntel(data, army.units, playerStats(data, succession, false)), opts.weakness ?? 0),
    champions: championsOf(data, hero, general, owned),
    armyStance: army.stance,
    armyLastStand: army.lastStand,
    stage,
    front,
    seed: world.seed,
    season: seasonDefense(data, seasonAt(data, world, at).season),
    id: opts.id,
    lines: { attacker: commandOf(data, [{ hero, general }]), defender: commandOf(data, []) },
    wallDefense: opts.wallDefense,
    enemyFactors: opts.enemyFactors,
  });
  // Reports keep the enemy as the attacker, like every other battle.
  const battle = await insertBattle(client, {
    worldId: world.id,
    waveId: null,
    villageId: null,
    q: opts.cell?.q ?? army.targetQ,
    r: opts.cell?.r ?? army.targetR,
    setup: { raid: { front, name: stage.name, stronghold: stage.stronghold, stage: stage.stage, ...((opts.wallDefense ?? 0) > 0 ? { siege: true } : {}) } },
    attackerStance: raidStance(data, stage, opts.wallDefense),
    attackerInitial: stage.enemy,
    defenderInitial: army.units,
    startedAt: at,
  });
  const kills = total(stage.enemy) - total(result.enemyNow);
  const lost: Record<string, number> = {};
  for (const [unit, n] of Object.entries(fighters)) if (n - (result.armyNow[unit] ?? 0) > 0) lost[unit] = n - (result.armyNow[unit] ?? 0);
  let after = await armyLosses(client, data, world, army, lost, at);
  const carried = after.loot ?? emptyResources();
  // The more the front hates (and the North, what the blessings set for good), the richer.
  const hatred = ((await getWorld(client, world.id)).hatred[front] ?? 0) + lastingHatred(data, world, front);
  const loot = result.won ? carryHome(carried, raidLoot(data, front, kills, stage.stronghold, stage.stage, hatred), raidCapacity(data, after.units)) : carried;
  // The enemy's stores feed it too.
  let fed = 0;
  if (result.won && after.supply !== null && after.supplyAt !== null) {
    const supplied = after as Army & Supplied;
    fed = raidSupplies(data, supplied, stage.stronghold, at, world.speed);
    if (fed > 0) after = addSupply(data, supplied, fed, at, world.speed);
  }
  for (const [i, round] of result.rounds.entries()) {
    const log: RoundLog = {
      round: round.round,
      at: at.toISOString(),
      attackerLosses: round.defenderLosses,
      defenderLosses: round.attackerLosses,
      attackerLeft: round.defenderLeft,
      defenderLeft: round.attackerLeft,
      ...(round.wallsFell ? { wallsFell: true } : {}),
      // Reports keep the enemy as the attacker.
      ...(round.rout ? { rout: { side: round.rout.side === 'attacker' ? 'defender' : 'attacker', lost: round.rout.lost } } : {}),
    };
    const last = i === result.rounds.length - 1;
    await recordRound(client, battle.id, log, last ? { status: result.won ? 'cleared' : 'repelled', at, loot: result.won ? loot : null } : null);
  }
  // Champions struck down fell; the others share the outcome.
  await championsFall(client, data, world, result.fallen, { hero, general, homeVillageId: army.homeVillageId }, { kills, battleId: battle.id, at });
  if (hero && !result.fallen.includes('hero')) {
    await heroAfterBattle(client, data, world, result.won ? hero : { ...hero, villageId: army.homeVillageId, armyId: null }, { kills, won: result.won, battleId: battle.id, at });
  }
  if (general && !result.fallen.includes('general')) await generalAfterBattle(client, data, world, general, { kills, won: result.won, at });
  return { result, battle, kills, lost, carried, loot, fed, hero, fighters, after };
}

// Waves so far (the newest wave's index, + 1): the enemy grows with them.
// How far on the hordes are by `at`, for the enemy's numbers: one past the
// level (sim/waves.ts waveLevel) of the latest to set out, 0 before any.
async function wavesSoFar(client: DbClient, data: GameData, world: World, at: Date): Promise<number> {
  const { rows } = await client.query<{ at: Date | null }>(
    'SELECT MAX(spawn_at) AS at FROM waves WHERE world_id = $1 AND band_of IS NULL AND spawn_at <= $2',
    [world.id, at],
  );
  const last = rows[0]?.at;
  return last ? waveLevel(data, { startedAt: world.startedAt ?? last, worldSpeed: world.speed }, new Date(last)) + 1 : 0;
}

// A North find made concrete, seeded by the raid: gear the hero lacks, a
// scroll the group lacks (else nothing), or an Ember.
function pickFind(data: GameData, find: RaidFind, owned: Set<string>, found: Set<string>, seed: number): { kind: 'gear'; item: string } | { kind: 'scroll'; scroll: string } | { kind: 'ember' } | null {
  const rng = createRng(seed >>> 0);
  if (find.type === 'ember') return { kind: 'ember' };
  if (find.type === 'gear') {
    const items = commonItems(data).filter((i) => !owned.has(i)).sort();
    return items.length ? { kind: 'gear', item: items[Math.floor(rng() * items.length)]! } : null;
  }
  const scrolls = Object.keys(data.lore.scrolls).filter((s) => !found.has(s)).sort();
  return scrolls.length ? { kind: 'scroll', scroll: scrolls[Math.floor(rng() * scrolls.length)]! } : null;
}

// Rare finds made concrete and given (a raid's in the North, a seat's on a
// front map): gear for the hero (the army's, or its owner's), a scroll the
// group lacks, an Ember. What they were, as told.
export async function takeFinds(client: DbClient, data: GameData, world: World, army: Army, hero: Hero | null, found: readonly RaidFind[], salt: number, at: Date): Promise<string[]> {
  const finds: string[] = [];
  const ownerHero = hero ?? (army.ownerAccountId !== null ? await loadHero(client, world.id, army.ownerAccountId).catch(() => null) : null);
  for (const [i, find] of found.entries()) {
    const current = ownerHero ? await loadHero(client, world.id, ownerHero.accountId) : null;
    const owned = new Set(current ? [...current.inventory, ...Object.values(current.gear)] : []);
    const scrolls = new Set((await listScrolls(client, world.id)).map((s) => s.scroll));
    const picked = pickFind(data, find, owned, scrolls, world.seed ^ Math.imul(army.id + 1, 0x9e3779b1) ^ (salt + i));
    if (!picked) continue;
    if (picked.kind === 'ember') {
      await addEmbers(client, world.id, army.ownerAccountId, 1);
      finds.push("a Svarog's Ember");
    } else if (picked.kind === 'gear' && current) {
      await saveHero(client, { ...current, inventory: [...current.inventory, picked.item] });
      await notifyWorld(client, { worldId: world.id, type: 'heroes' });
      finds.push(data.heroes.items[picked.item]?.name ?? picked.item);
    } else if (picked.kind === 'scroll') {
      await addScroll(client, world.id, { scroll: picked.scroll, accountId: army.ownerAccountId, siteId: null, foundAt: at });
      await refreshBonuses(client, data, world, (await listMembers(client, world.id)).map((m) => m.accountId), at);
      await notifyWorld(client, { worldId: world.id, type: 'research' });
      finds.push(`the scroll "${data.lore.scrolls[picked.scroll]?.name ?? picked.scroll}"`);
    }
  }
  return finds;
}

// The battle at a gathering horde's encampment: the share of it gathered
// by now, behind its walls. Its dead are gone from the horde; win or lose,
// the front's next horde hates the more. Then the army comes home.
async function strikeBattle(client: DbClient, data: GameData, world: World, army: Army, at: Date): Promise<void> {
  const raid = army.raid!;
  const wave = await loadWave(client, raid.waveId!);
  if (wave.status !== 'scheduled') {
    await sendHome(client, world, army, at, data);
    await tell(client, world, army.ownerAccountId, {
      kind: 'battle_result',
      tier: 'push',
      title: 'The horde had already set out',
      body: 'Your army found its encampment empty and turns for home.',
      vars: {},
    }, at);
    await notifyWorld(client, { worldId: world.id, type: 'armies' });
    return;
  }
  const stage = strikeStage(data, wave.composition, strikeShare(data, ((wave.spawnAt.getTime() - at.getTime()) / MS_PER_HOUR) * world.speed));
  const home = await loadVillage(client, army.homeVillageId);
  const hero = await heroWithArmy(client, army.id);
  const general = await generalWithArmy(client, army.id);
  const owned = villageBonuses(data, home.state);
  // The hero commands, else the general, who takes over if the hero falls.
  const bonuses = commandBonuses(data, owned, hero, general);
  const succession = commandBonuses(data, owned, null, general);
  const fighters = combatants(data, army.units);
  const result = raidBattle(data, {
    army: fighters,
    armyStats: withIntel(data, army.units, playerStats(data, bonuses, false)),
    statsWithoutHero: withIntel(data, army.units, playerStats(data, succession, false)),
    champions: championsOf(data, hero, general, owned),
    armyStance: army.stance,
    armyLastStand: army.lastStand,
    stage,
    front: wave.front,
    seed: world.seed,
    season: seasonDefense(data, seasonAt(data, world, at).season),
    id: army.id * 8 + 1,
    lines: { attacker: commandOf(data, [{ hero, general }]), defender: commandOf(data, []) },
  });
  const battle = await insertBattle(client, {
    worldId: world.id,
    waveId: null,
    villageId: null,
    q: army.targetQ,
    r: army.targetR,
    setup: { raid: { front: wave.front, name: stage.name, stronghold: true, stage: 1, strike: true } },
    attackerStance: data.raids.stronghold.stance,
    attackerInitial: stage.enemy,
    defenderInitial: army.units,
    startedAt: at,
  });
  const kills = total(stage.enemy) - total(result.enemyNow);
  const lost: Record<string, number> = {};
  for (const [unit, n] of Object.entries(fighters)) if (n - (result.armyNow[unit] ?? 0) > 0) lost[unit] = n - (result.armyNow[unit] ?? 0);
  let after = await armyLosses(client, data, world, army, lost, at);
  for (const [i, round] of result.rounds.entries()) {
    const log: RoundLog = {
      round: round.round,
      at: at.toISOString(),
      attackerLosses: round.defenderLosses,
      defenderLosses: round.attackerLosses,
      attackerLeft: round.defenderLeft,
      defenderLeft: round.attackerLeft,
      ...(round.wallsFell ? { wallsFell: true } : {}),
      ...(round.rout ? { rout: { side: round.rout.side === 'attacker' ? 'defender' : 'attacker', lost: round.rout.lost } } : {}),
    };
    const last = i === result.rounds.length - 1;
    await recordRound(client, battle.id, log, last ? { status: result.won ? 'cleared' : 'repelled', at, loot: null } : null);
  }
  // Champions struck down fell; the others share the outcome.
  await championsFall(client, data, world, result.fallen, { hero, general, homeVillageId: army.homeVillageId }, { kills, battleId: battle.id, at });
  if (hero && !result.fallen.includes('hero')) {
    await heroAfterBattle(client, data, world, result.won ? hero : { ...hero, villageId: army.homeVillageId, armyId: null }, { kills, won: result.won, battleId: battle.id, at });
  }
  if (general && !result.fallen.includes('general')) await generalAfterBattle(client, data, world, general, { kills, won: result.won, at });
  // Its dead are gone from the horde; routed once the walls were down,
  // those who fled scatter and are gone too.
  const scattered = result.routed === 'defender';
  const left: Record<string, number> = {};
  for (const [unit, n] of Object.entries(wave.composition)) {
    const now = n - Math.max(0, (stage.enemy[unit] ?? 0) - (scattered ? 0 : (result.enemyNow[unit] ?? 0)));
    if (now > 0) left[unit] = now;
  }
  if (total(left) === 0) {
    await endWave(client, wave.id, 'dispersed', at);
    await announceNext(client, data, world);
  } else {
    await setWaveStrength(client, wave.id, left);
  }
  // Its front hates the more.
  await angerFront(client, data, world, wave.front, data.raids.strike.hatred, at, army.ownerAccountId);
  const entry = {
    stage: 1,
    name: stage.name,
    stronghold: true,
    won: result.won,
    battleId: battle.id,
    kills,
    lost: total(lost),
    army: total(fighters),
    enemy: total(stage.enemy),
    rounds: result.rounds.length,
    loot: emptyResources(),
  };
  after = { ...after, raid: { ...raid, stage: 1, battles: [entry] } };
  await sendHome(client, world, after, at, data, { rout: result.routed === 'attacker' });
  await tell(client, world, army.ownerAccountId, {
    kind: 'battle_result',
    tier: 'push',
    title: result.won ? 'Your army broke the horde in its encampment' : "Your army was thrown back from the horde's encampment",
    body: '{kills} of the horde fell before it set out, {lost} of ours. The next horde hates us the more for it.',
    vars: { kills, lost: total(lost) },
  }, at);
  await notifyWorld(client, { worldId: world.id, type: 'battles' });
  await notifyWorld(client, { worldId: world.id, type: 'armies' });
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
}

// Who stands behind the enemy's walls into `cell` at `at`: the settlement
// there, unless sacked (its champion with it, unless slain), and the war
// bands there now.
async function wallDefenders(client: DbClient, data: GameData, world: World, cell: Hex, at: Date) {
  const settlement = (await listEnemySettlements(client, world.id)).find((s) => hexEquals(s.cell, cell) && !sacked(s, at)) ?? null;
  const garrison = settlement
    ? garrisonOf(data, settlement, settlementLevel(data, settlement.foundedAt, at, world.speed), world.seed, (await listMembers(client, world.id)).length, presetOf(data, world.difficulty).landsScale)
    : {};
  const bands = (await listEnemyBands(client, world.id)).filter((b) => hexEquals(bandHexAt(b, at), cell));
  // With those who fled into it from battles lost (its garrison column).
  const enemy = bands.reduce<Record<string, number>>((sum, b) => addUnits(sum, b.units), addUnits(garrison, settlement?.garrison ?? {}));
  const champion = settlement && !settlement.championSlainAt ? settlementChampion(data, world.seed, settlement, seasonAt(data, world, at).day) : null;
  const name = settlement ? settlementName(data, settlement.front, settlement.kind) : bands[0]?.kind === 'sally' ? 'Sally' : 'Patrol';
  return { settlement, bands, enemy, champion, name };
}

// What is left of the war bands behind a wall after a siege, each in the
// same share; all gone when the walls were stormed.
async function bandsAfter(client: DbClient, bands: Awaited<ReturnType<typeof wallDefenders>>['bands'], left: number, won: boolean): Promise<void> {
  for (const b of bands) {
    const units = Object.fromEntries(Object.entries(b.units).map(([u, n]) => [u, Math.floor(n * left)]).filter(([, n]) => (n as number) > 0));
    if (won || total(units) === 0) await deleteEnemyBand(client, b.id);
    else await saveEnemyBand(client, { ...b, units });
  }
}

// The defenders broke once their walls were down: those left after the
// rout flee to their front's nearest standing settlement, else another
// front's (none: they are gone).
async function wallRefugees(client: DbClient, world: World, front: string, cell: Hex, survivors: Readonly<Record<string, number>>, except: number | null, at: Date): Promise<void> {
  if (total(survivors) === 0) return;
  const refuge = refugeOf(await listEnemySettlements(client, world.id), front, cell, at, except);
  if (refuge) await addToGarrison(client, refuge.id, survivors);
}

// A slain enemy hero's blessed item: to the hero leading the army that beat
// it, or (with none, or one that has it) to the Holy City's armory.
export async function takeBlessed(client: DbClient, data: GameData, world: World, army: Army, item: string, at: Date): Promise<void> {
  const hero = await heroWithArmy(client, army.id);
  const name = data.heroes.items[item]?.name ?? item;
  if (hero && handGear(hero, [item]).taken.length > 0) {
    await saveHero(client, { ...hero, inventory: [...hero.inventory, item] });
    await tell(client, world, army.ownerAccountId, { kind: 'hero', tier: 'digest', title: '{name} took the {item}', body: 'The enemy hero carried a blessed item.', vars: { name: hero.name, item: name } }, at);
  } else {
    const vault = await loadVault(client, world.id);
    await saveVault(client, { ...vault, armory: [...vault.armory, item] });
    await tell(client, world, army.ownerAccountId, { kind: 'hero', tier: 'digest', title: 'The {item} went to the armory', body: 'The enemy hero carried a blessed item; it waits in the Holy City for any hero to fetch.', vars: { item: name } }, at);
  }
  await notifyWorld(client, { worldId: world.id, type: 'heroes' });
  await notifyWorld(client, { worldId: world.id, type: 'caravans' });
}

// The walls stormed: each a tier lower (the last: gone); the settlement
// sacked, its champion slain, a hero leaving an Ember now and then; the
// front's hatred up. Whether an Ember was found.
async function wallsStormed(
  client: DbClient,
  data: GameData,
  world: World,
  army: Army,
  walls: readonly EdgeWall[],
  defenders: Awaited<ReturnType<typeof wallDefenders>>,
  front: Front,
  at: Date,
): Promise<boolean> {
  const { settlement, champion } = defenders;
  for (const w of walls) await breachEdgeWall(client, world.id, w.a, w.b, w.side);
  let ember = false;
  if (settlement) {
    await setSacked(client, settlement.id, new Date(at.getTime() + (data.raids.siege.sackHours * MS_PER_HOUR) / world.speed));
    if (champion) {
      await setChampionSlain(client, settlement.id, at);
      if (champion.blessed) await takeBlessed(client, data, world, army, champion.blessed, at);
      ember = champion.kind === 'hero' && championEmber(data, world.seed, settlement.id, army.id);
      if (ember) await addEmbers(client, world.id, army.ownerAccountId, 1);
    }
  }
  await angerFront(client, data, world, front, data.raids.hatred.perBattle, at, army.ownerAccountId);
  return ember;
}

export const raidHandlers: HandlerRegistry = {
  // A raid comes up to the enemy's walls on its road: with a settlement's
  // garrison (and its champion) or a war band behind them, a siege; with
  // nobody, it breaks them down and marches on.
  async raid_wall({ client, data, world }, event) {
    const { armyId, q, r } = raidWallPayload.parse(event.payload);
    const army = await loadArmy(client, armyId).catch(() => null);
    const road = army?.raid?.road;
    if (!army || army.status !== 'stationed' || army.orders !== 'raid' || !road) return;
    const i = road.findIndex((s) => s.q === q && s.r === r);
    if (i < 1) return;
    const cell = hex(q, r);
    const walls = (await edgeWallsAt(client, world.id, road[i - 1]!, cell)).filter((w) => w.front !== null && w.status !== 'building');
    if (!walls.length) return;
    const at = event.dueAt;
    const { settlement, bands, enemy } = await wallDefenders(client, data, world, cell, at);
    if (total(enemy) === 0) {
      // Nobody: it breaks them down as it goes through.
      for (const w of walls) await deleteEdgeWall(client, world.id, w.a, w.b, w.side);
      await notifyWorld(client, { worldId: world.id, type: 'world' });
      return;
    }
    const defenders = { settlement, bands, enemy, champion: settlement && !settlement.championSlainAt ? settlementChampion(data, world.seed, settlement, seasonAt(data, world, at).day) : null, name: '' };
    const { champion } = defenders;
    const name = settlement ? settlementName(data, settlement.front, settlement.kind) : bands[0]!.kind === 'sally' ? 'Sally' : 'Patrol';
    const stage: RaidStage = { stage: army.raid!.stage, name, stronghold: false, field: null, enemy };
    const { result, battle, kills, lost, carried, loot, fed, fighters, after } = await fightRaid(client, data, world, army, stage, at, {
      id: army.id * 8 + 7 + i * 64,
      wallDefense: siegeWallDefense(data, walls),
      enemyFactors: championFactors(data, champion),
    });
    // What is left of the defenders, each in the same share.
    await bandsAfter(client, bands, total(result.enemyNow) / total(enemy), result.won);
    const ember = result.won ? await wallsStormed(client, data, world, army, walls, defenders, army.raid!.front, at) : false;
    if (result.routed === 'defender') await wallRefugees(client, world, army.raid!.front, cell, result.enemyNow, settlement?.id ?? null, at);
    const entry = {
      stage: army.raid!.stage,
      name,
      stronghold: false,
      siege: true,
      won: result.won,
      battleId: battle.id,
      kills,
      lost: total(lost),
      army: total(fighters),
      enemy: total(enemy),
      rounds: result.rounds.length,
      loot: mapResources((kind) => loot[kind] - carried[kind]),
      supplies: fed,
    };
    const raid = army.raid!;
    const next: Army = { ...after, raid: { ...raid, battles: [...raid.battles, entry], finds: ember ? [...raid.finds, "a Svarog's Ember"] : raid.finds }, loot };
    const done = !result.won || total(combatants(data, next.units)) === 0;
    // Routed, it flees to the nearest village of its owner's, else an ally's.
    if (done) await sendHome(client, world, next, at, data, { rout: result.routed === 'attacker' });
    else await saveArmy(client, next);
    await tell(client, world, army.ownerAccountId, {
      kind: 'battle_result',
      tier: done ? 'push' : 'digest',
      title: result.won ? 'Your raid stormed the walls of the {name}' : 'Your raid was beaten at the walls of the {name}',
      body: result.won
        ? champion
          ? '{kills} of the enemy fell, and {champion} with them.{ember}'
          : '{kills} of the enemy fell behind their walls.'
        : 'It comes home with what is left.',
      vars: { name, kills, champion: champion?.name ?? '', ember: ember ? " They found a Svarog's Ember." : '' },
    }, at);
    await notifyWorld(client, { worldId: world.id, type: 'armies' });
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },

  // An army on its own march comes up to the enemy's walls on its road
  // (scheduler/armyWalls.ts): with a garrison or a war band behind them, a
  // siege at the raid's rules; with nobody, it breaks them down. Stormed,
  // it marches on; beaten, it stops outside them, holding the hex.
  async army_wall({ client, data, world }, event) {
    const { armyId, q, r, atMs } = armyWallPayload.parse(event.payload);
    const army = await loadArmy(client, armyId).catch(() => null);
    if (!army || (army.status !== 'marching' && army.status !== 'returning')) return;
    const { road, base } = roadOf(army);
    const i = road.findIndex((s) => s.q === q && s.r === r && s.atMs === atMs);
    if (i < 1 || base.getTime() + road[i - 1]!.atMs + 1 !== event.dueAt.getTime()) return;
    const prev = hex(road[i - 1]!.q, road[i - 1]!.r);
    const cell = hex(q, r);
    const walls = (await edgeWallsAt(client, world.id, prev, cell)).filter((w) => w.front !== null && w.status !== 'building');
    if (!walls.length || total(combatants(data, army.units)) === 0) return;
    const at = event.dueAt;
    const defenders = await wallDefenders(client, data, world, cell, at);
    const { enemy, champion, name } = defenders;
    if (total(enemy) === 0) {
      for (const w of walls) await deleteEdgeWall(client, world.id, w.a, w.b, w.side);
      await notifyWorld(client, { worldId: world.id, type: 'world' });
      return;
    }
    const front = walls[0]!.front as Front;
    // Weaker for how it got here, and off a temporary bridge if the wall
    // stands on a river's bank.
    const land = await armyLand(client, data, world, at);
    const weakness = Math.max(
      crossingWeakness(data, land, road, base, at, world.speed),
      overTemporaryBridge(land, prev, cell) ? data.field.bridge.temporary.vulnerability : 0,
    );
    const band = world.radius === null ? 1 : (enemyBandOf(data, cell, world.radius) ?? 1);
    const stage: RaidStage = { stage: Math.max(1, band), name, stronghold: false, field: null, enemy };
    const { result, kills, loot, after } = await fightRaid(client, data, world, army, stage, at, {
      id: army.id * 8 + 5 + i * 64,
      wallDefense: siegeWallDefense(data, walls),
      enemyFactors: championFactors(data, champion),
      front,
      cell,
      weakness,
    });
    await bandsAfter(client, defenders.bands, total(result.enemyNow) / total(enemy), result.won);
    const ember = result.won ? await wallsStormed(client, data, world, army, walls, defenders, front, at) : false;
    if (result.routed === 'defender') await wallRefugees(client, world, front, cell, result.enemyNow, defenders.settlement?.id ?? null, at);
    const next: Army = { ...after, loot };
    // Beaten, or none left to fight: it stops outside the walls.
    const halted: Army = { ...next, status: 'stationed', orders: 'hold', targetVillageId: null, targetQ: prev.q, targetR: prev.r, path: road.slice(0, i), arrivesAt: at, battleId: null };
    if (total(combatants(data, next.units)) === 0) await sendHome(client, world, halted, at, data);
    // Routed, it flees to the nearest village of its owner's, else an ally's.
    else if (result.routed === 'attacker') await sendHome(client, world, halted, at, data, { rout: true });
    else if (!result.won) await saveArmy(client, halted);
    else await saveArmy(client, next);
    await tell(client, world, army.ownerAccountId, {
      kind: 'battle_result',
      tier: 'push',
      title: result.won ? 'Your army stormed the walls of the {name}' : 'Your army was beaten at the walls of the {name}',
      body: result.won
        ? champion
          ? '{kills} of the enemy fell, and {champion} with them.{ember}'
          : '{kills} of the enemy fell behind their walls.'
        : 'What is left of it stands outside the walls at ({q}, {r}).',
      vars: { name, kills, champion: champion?.name ?? '', ember: ember ? " They found a Svarog's Ember." : '', q: prev.q, r: prev.r },
    }, at);
    await notifyWorld(client, { worldId: world.id, type: 'armies' });
    await notifyWorld(client, { worldId: world.id, type: 'world' });
    await notifyWorld(client, { worldId: world.id, type: 'battles' });
  },

  async raid_stage({ client, data, world }, event) {
    const payload = raidStagePayload.parse(event.payload);
    const army = await loadArmy(client, payload.armyId).catch(() => null);
    if (!army || army.status !== 'stationed' || army.orders !== 'raid' || !army.raid || army.raid.stage + 1 !== payload.stage) return;
    const at = event.dueAt;
    if (army.raid.waveId !== undefined) return strikeBattle(client, data, world, army, at);
    const raid = army.raid;
    const front = raid.front;
    // Marching its road it sees a band past where it fights.
    if (raid.stageAt) {
      const reached = Math.min(payload.stage, data.enemyLands.bands.length);
      if (await widenSight(client, world.id, front, Math.min(data.enemyLands.bands.length, reached + 1))) await notifyWorld(client, { worldId: world.id, type: 'world' });
    }
    const stage = raidStage(data, {
      front,
      depth: raid.depth,
      stage: payload.stage,
      waves: await wavesSoFar(client, data, world, at),
      seed: world.seed,
      id: army.id,
      players: (await listMembers(client, world.id)).length,
    });
    const { result, battle, kills, lost, carried, loot, fed, hero, fighters, after: fought } = await fightRaid(client, data, world, army, stage, at, { id: army.id * 8 + payload.stage });
    let after = fought;
    const finds: string[] = [];
    if (result.won) {
      await onboardingStep(client, data, world, army.ownerAccountId, 'raid', at);
      await angerFront(client, data, world, front, data.raids.hatred.perBattle + (stage.stronghold ? data.raids.hatred.stronghold : 0), at, army.ownerAccountId);
      // The North's stronghold sacked at the full depth: the Eye of Veles (a bridge quest).
      if (front === 'north' && stage.stronghold && raid.depth === data.raids.maxDepth) await bridgeQuest(client, data, world, 'artifact', at);
      if (stage.stronghold) {
        await achieve(client, data, world, army.ownerAccountId, 'stronghold_sacked', at);
        await addMoment(client, world.id, { kind: 'stronghold', front, accountId: army.ownerAccountId }, at);
      }
      // The North: rare finds besides.
      if (front === 'north') {
        finds.push(...(await takeFinds(client, data, world, army, hero, northFinds(data, { stronghold: stage.stronghold, seed: world.seed, id: army.id, stage: payload.stage }), payload.stage * 16, at)));
      }
    }
    const entry = {
      stage: payload.stage,
      name: stage.name,
      stronghold: stage.stronghold,
      won: result.won,
      battleId: battle.id,
      kills,
      lost: total(lost),
      army: total(fighters),
      enemy: total(stage.enemy),
      rounds: result.rounds.length,
      loot: mapResources((kind) => loot[kind] - carried[kind]),
      supplies: fed,
    };
    const nextRaid: ArmyRaid = { ...raid, stage: payload.stage, battles: [...raid.battles, entry], finds: [...raid.finds, ...finds] };
    after = { ...after, raid: nextRaid, loot };
    const done = !result.won || stage.stronghold || total(combatants(data, after.units)) === 0;
    if (done) {
      await sendHome(client, world, after, at, data, { rout: result.routed === 'attacker' });
    } else {
      // Fed again: hunger comes at another time.
      if (fed > 0) await planHunger(client, data, world, after, at);
      else await saveArmy(client, after);
      const next: RaidStagePayload = { armyId: army.id, stage: payload.stage + 1 };
      // Along its road: when it gets to the next band (or the stronghold).
      const due = raid.stageAt && raid.edgeAt ? Math.max(at.getTime(), new Date(raid.edgeAt).getTime() + raid.stageAt[payload.stage]!) : at.getTime() + stageMs(data, world.speed);
      await scheduleEvent(client, world.id, new Date(due), 'raid_stage', next);
    }
    const found = finds.length ? ` and ${finds.join(', ')}` : '';
    await tell(client, world, army.ownerAccountId, {
      kind: 'battle_result',
      tier: done ? 'push' : 'digest',
      title: result.won
        ? stage.stronghold
          ? 'Your raid sacked the {name}'
          : 'Your raid won the battle of the {name}'
        : 'Your raid was beaten at the {name}',
      body: result.won
        ? stage.stronghold
          ? 'It comes home with {loot} resources{found}.'
          : '{kills} of the enemy fell; it carries {loot} resources{found} and marches on.'
        : 'It turns for home with {loot} resources; {lost} of its men fell.',
      vars: { name: stage.name, kills, loot: total(loot), found, lost: total(lost) },
    }, at);
    await notifyWorld(client, { worldId: world.id, type: 'battles' });
    await notifyWorld(client, { worldId: world.id, type: 'armies' });
  },
};
