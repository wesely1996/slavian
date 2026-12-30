// The horde AI on the scheduler (PLAN.md §7.3): after beating a village a
// horde raids or razes it (wave_raze), then moves on to the next village it
// hasn't struck until its rampage clock runs out and its survivors settle
// into a bandit camp. Razed villages are ruins until rebuilt
// (village_rebuilt); a player left with only ruins gets a refugee camp. A
// horde reaching the Holy City fights its guard there (see field.ts).
import type { WallRing } from './edgeWalls.js';
import { addMoment } from '../db/chronicle.js';
import { hordeLureFor } from './pvp.js';
import { grantMercy } from './mercy.js';
import { hordeCrossing, landAt, planWaveIce } from './ice.js';
import { listShipyards } from '../db/shipyards.js';
import { SETTLER } from '../sim/expansion.js';
import { addBought } from '../db/worlds.js';
import { achieve } from './achievements.js';
import { z } from 'zod';
import type { GameData } from '../data/index.js';
import { armiesInBattle, listArmies, saveArmy } from '../db/armies.js';
import { answerBattle, callGarrisonHome, rehomeArmies, respondersTo } from './armies.js';
import { addAttackers, insertBattle, loadBattle, saveSetup, type Battle } from '../db/battles.js';
import { listCamps } from '../db/camps.js';
import { listSites } from '../db/sites.js';
import { afterSettling, createCamp, finishWave } from './camps.js';
import { addFear } from '../db/fear.js';
import { presetOf } from '../sim/difficulty.js';
import { fearOf, holdForQuiet } from './waves.js';
import { playerBonuses, settleResearchPoints } from './research.js';
import { listForts } from '../db/forts.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { insertVillage, listVillages, loadVillage, markRefuge, saveRuin, saveVillageState, type Village } from '../db/villages.js';
import {
  loadWave,
  markBattling,
  markRazing,
  markSettled,
  markStruck,
  marchOnward,
  endWave,
  isWrath,
  setWaveStrength,
  startRampage,
  type Wave,
} from '../db/waves.js';
import { getWorld, listMembers, scaleAggro, type World } from '../db/worlds.js';
import { fighters, total } from '../sim/armies.js';
import { roundMs, subtractUnits } from '../sim/battle.js';
import { cityWallsDefense, guardWithHall, towerStrike } from '../sim/cityWorks.js';
import {
  campSite,
  decideRaze,
  fearLeft,
  holyCityGuard,
  razeMs,
  rebuildMs,
  recruit,
  refugeeSite,
  ruinPlots,
  ruinStorage,
  type Decision,
} from '../sim/horde.js';
import { hex, hexDistance, hexKey, type Hex } from '../sim/hex.js';
import { combatants } from '../sim/scouting.js';
import { capacity, levelsOf, newVillage, outpostHex, outpostPlots, researchPerHour, villageRates, type VillageState } from '../sim/village.js';
import { withRates } from '../sim/resources.js';
import { rngFor, routeFrom, targetsOf, type Target } from '../sim/waves.js';
import { nextConstructionTarget } from '../sim/bridge.js';
import { terrainOf } from './armies.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { cancelPlans, planIntercepts } from './field.js';
import { planWaveWarning, tell, tellTurned } from './notices.js';
import { outpostSites, planRaids } from './outposts.js';
import { seasonAt, seasonBonuses } from '../sim/seasons.js';
import { isRetaliation } from './retaliation.js';

const MS_PER_HOUR = 3_600_000;

export const razePayload = z.object({ waveId: z.number().int(), villageId: z.number().int() });
export type RazePayload = z.infer<typeof razePayload>;
export const rebuildPayload = z.object({ villageId: z.number().int() });
export type RebuildPayload = z.infer<typeof rebuildPayload>;

// The horde reached a target: its rampage clock starts (once).
export async function beginRampage(client: DbClient, data: GameData, world: World, wave: Wave, at: Date): Promise<void> {
  await startRampage(client, wave.id, new Date(at.getTime() + (data.horde.rampageHours * MS_PER_HOUR) / world.speed));
}

// A horde was beaten here: hordes remember.
export async function hordeBeaten(client: DbClient, data: GameData, world: World, cell: Hex, killed: number): Promise<void> {
  await addFear(client, world.id, cell.q, cell.r, fearLeft(data, killed));
}

// Troops that could reach `village` in time: every army standing near
// enough to answer a battle there.
async function helpNearby(client: DbClient, data: GameData, world: World, village: Village): Promise<number> {
  let help = 0;
  for (const army of await respondersTo(client, data, world.id, hex(village.q, village.r))) help += total(fighters(data, army.units));
  return help;
}

// The horde beat the village's defenders: raid or raze? Returns the
// decision; for a raid the caller takes the loot and the horde moves on.
export async function hordeWins(
  client: DbClient,
  data: GameData,
  world: World,
  wave: Wave,
  village: Village,
  attackerNow: Record<string, number>,
  at: Date,
): Promise<Decision> {
  const fresh = await loadWave(client, wave.id);
  const rampageLeftMs = (fresh.rampageEndsAt?.getTime() ?? at.getTime()) - at.getTime();
  const preset = presetOf(data, world.difficulty);
  // The Avatar of Černobog and the Leshen spare nothing they beat.
  const wrath = wave.errand?.kind === 'leshen' ? 'the Leshen spares nothing' : 'the Avatar of Černobog spares nothing';
  const decision: Decision = isWrath(wave) ? { choice: 'raze', reasons: [wrath] } : decideRaze(data, {
    front: wave.front,
    waveIndex: wave.index,
    graceWaves: preset.graceWaves,
    thresholdOffset: preset.razeThreshold,
    refuge: village.refuge === true,
    hordeNow: total(attackerNow),
    hordeInitial: total(fresh.initial),
    helpNearby: await helpNearby(client, data, world, village),
    rampageLeftMs,
    worldSpeed: world.speed,
  });
  await markStruck(client, wave.id, village.id);
  if (decision.choice === 'raze') {
    const endsAt = new Date(at.getTime() + razeMs(data, world.speed));
    await markRazing(client, wave.id, endsAt);
    const payload: RazePayload = { waveId: wave.id, villageId: village.id };
    await scheduleEvent(client, world.id, endsAt, 'wave_raze', payload);
  } else {
    await setWaveStrength(client, wave.id, recruit(data, fresh.initial, attackerNow));
  }
  return decision;
}

// Where the Avatar of Černobog goes: every player village still standing
// (refugee camps aside), and the Holy City only once none is left.
export function avatarTargets(villages: readonly { id: number; q: number; r: number; ownerAccountId: number | null; refuge?: boolean; ruin?: unknown }[]): Target[] {
  const standing = villages.filter((v) => !v.ruin && v.ownerAccountId !== null && v.refuge !== true);
  return standing.length > 0 ? standing.map((v) => ({ id: v.id, cell: hex(v.q, v.r) })) : [{ id: null, cell: hex(0, 0) }];
}

// Every hex something stands on: villages, outposts, forts, camps and sites.
export async function takenHexes(client: DbClient, worldId: number): Promise<Set<string>> {
  const taken = new Set<string>();
  for (const v of await listVillages(client, worldId)) {
    taken.add(hexKey(hex(v.q, v.r)));
    for (const plot of outpostPlots(v.state.plots)) taken.add(hexKey(outpostHex(plot)!));
  }
  for (const f of await listForts(client, worldId)) taken.add(hexKey(hex(f.q, f.r)));
  for (const c of await listCamps(client, worldId)) taken.add(hexKey(hex(c.q, c.r)));
  for (const s of await listSites(client, worldId)) taken.add(hexKey(hex(s.q, s.r)));
  // Shipyards and mountain cities.
  for (const y of await listShipyards(client, worldId)) taken.add(hexKey(hex(y.q, y.r)));
  return taken;
}

// The rampage is over: survivors make camp near where they stand.
async function settle(client: DbClient, data: GameData, world: World, wave: Wave, from: Hex, at: Date): Promise<void> {
  const units = wave.composition;
  // The Avatar (or the Leshen) never makes camp: its rampage over, it sinks into the earth.
  if (isWrath(wave)) return finishWave(client, data, world, wave.id, 'dispersed', at);
  const site = total(units) > 0 ? campSite(data, await terrainOf(client, world.id), from, await takenHexes(client, world.id)) : null;
  if (!site) {
    await finishWave(client, data, world, wave.id, 'dispersed', at);
  } else {
    await createCamp(
      client,
      data,
      world,
      { kind: wave.front === 'north' ? 'lair' : 'bandit', front: wave.front, q: site.q, r: site.r, units, waveId: wave.id },
      at,
    );
    await markSettled(client, wave.id, at);
    await afterSettling(client, data, world, wave.id, at);
    for (const member of await listMembers(client, world.id)) {
      await tell(client, world, member.accountId, {
        kind: 'camp',
        tier: 'digest',
        title: wave.front === 'north' ? 'Monsters made a lair at ({q}, {r})' : 'Raiders made camp at ({q}, {r})',
        body: '{count} survivors of wave {wave} settled there.',
        vars: { q: site.q, r: site.r, count: total(units), wave: wave.index + 1 },
      }, at);
    }
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  }
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
}

// After a raid or raze at `from`: on to the next village it hasn't struck
// (or the Holy City), if the rampage clock allows; otherwise settle.
export async function moveOn(client: DbClient, data: GameData, world: World, waveId: number, from: Hex, at: Date): Promise<void> {
  const wave = await loadWave(client, waveId);
  // The Avatar of Černobog's (and the Leshen's) rampage never ends while a village stands.
  const avatar = isWrath(wave);
  const endsAt = avatar ? null : wave.rampageEndsAt;
  if ((!avatar && (!endsAt || at >= endsAt)) || total(wave.composition) === 0) return settle(client, data, world, wave, from, at);
  // A retaliation goes on only against the raider's villages.
  const raider = isRetaliation(wave) ? wave.errand!.raider : undefined;
  const villages = (await listVillages(client, world.id)).filter((v) => !v.ruin && !wave.struck.includes(v.id) && (raider === undefined || v.ownerAccountId === raider));
  // A band sent at the bridge's builders goes on to the nearest village it hasn't struck.
  const bridgeBand = wave.errand?.kind === 'bridge';
  const sinceSpawn = at.getTime() - wave.spawnAt.getTime();
  const route = routeFrom(data, {
    terrain: await landAt(client, data, world, at),
    from,
    targets: (avatar ? avatarTargets(villages) : bridgeBand ? [nextConstructionTarget(from, villages.filter((v) => v.ownerAccountId !== null && v.refuge !== true))] : raider !== undefined ? targetsOf(villages).filter((t) => t.id !== null) : targetsOf(villages)).filter(
      (t) => t.cell.q !== from.q || t.cell.r !== from.r,
    ),
    front: wave.front,
    composition: wave.composition,
    fear: await fearOf(client, data, world),
    lure: await hordeLureFor(client, data, world, wave.front),
    rng: rngFor(world.seed, wave.index, 0x90 + wave.struck.length),
    startMs: sinceSpawn,
    baseAt: wave.spawnAt.getTime(),
    worldSpeed: world.speed,
    // A horde on its rampage may go out of its way for outposts' supplies
    // (not the Avatar or the Leshen, nor a band after the bridge's builders).
    ...(avatar || bridgeBand ? {} : { outposts: outpostSites(await listVillages(client, world.id)) }),
  });
  if (!route) return settle(client, data, world, wave, from, at);
  const march = holdForQuiet(world, wave.spawnAt, { path: route.path, arrivesAt: new Date(wave.spawnAt.getTime() + route.arrivesMs) });
  const arrivesAt = march.arrivesAt;
  if (endsAt && arrivesAt > endsAt) return settle(client, data, world, wave, from, at);
  await marchOnward(client, wave.id, route.targetVillageId, march.path, arrivesAt);
  await cancelPlans(client, world.id, wave.id);
  await scheduleEvent(client, world.id, arrivesAt, 'wave_arrive', { waveId: wave.id });
  await planRaids(client, data, world, wave.id, sinceSpawn + 1);
  await planIntercepts(client, world, wave.id, sinceSpawn + 1);
  await planWaveIce(client, data, world, wave.id, at);
  // Its new target's owner hears of it at once (instead of a warning at
  // once as well, when it is that close already).
  const turned = route.targetVillageId !== null && route.targetVillageId !== wave.targetVillageId && (await tellTurned(client, world, wave, route.targetVillageId, arrivesAt, at));
  await planWaveWarning(client, data, world, wave.id, at, turned);
  await callGarrisonHome(client, data, world, route.targetVillageId, at);
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
}

// Everything burned: fields and buildings at 0, stores and troops gone.
function ruinedState(data: GameData, state: VillageState, at: Date, worldSpeed: number): VillageState {
  const plots = ruinPlots(state.plots);
  const levels = levelsOf(plots);
  const next: VillageState = {
    ...state,
    plots,
    levels,
    queue: [],
    training: [],
    garrison: {},
    besieged: false,
    ledger: { ...state.ledger, amounts: { wood: 0, stone: 0, grain: 0, iron: 0 }, settledAt: at },
  };
  // Its stores hold at least what rebuilding costs (sim/horde.ts ruinStorage).
  return { ...next, ledger: withRates(next.ledger, at, villageRates(data, next, worldSpeed), ruinStorage(data, capacity(data, plots, state.bonuses), state.plots)) };
}

export async function ruinVillage(client: DbClient, data: GameData, world: World, village: Village, at: Date): Promise<void> {
  // Losing a settlement softens the hordes' grudge against its player (horde.json aggro).
  if (village.ownerAccountId !== null) await scaleAggro(client, world.id, village.ownerAccountId, null, data.horde.aggro.lossShare);
  if (village.ruin) return;
  await addMoment(client, world.id, { kind: 'razed', village: village.name, accountId: village.ownerAccountId }, at);
  if (researchPerHour(data, village.state.plots, world.speed) > 0 && village.ownerAccountId !== null) {
    await settleResearchPoints(client, data, world, village.ownerAccountId, at);
  }
  // Settlers lost with the village make the next ones cheaper again.
  const settlers = village.state.garrison[SETTLER] ?? 0;
  if (settlers > 0 && village.ownerAccountId !== null) await addBought(client, world.id, village.ownerAccountId, SETTLER, -settlers);
  await saveVillageState(client, village.id, ruinedState(data, village.state, at, world.speed));
  await saveRuin(client, village.id, { plots: { ...village.state.plots }, since: at.toISOString(), rebuildingUntil: null });
  await tell(client, world, village.ownerAccountId, {
    kind: 'razed',
    tier: 'push',
    title: '{village} was razed',
    body: 'Only ruins are left. Rebuild them, or start over from what remains.',
    vars: { village: village.name },
  }, at);
  await achieve(client, data, world, village.ownerAccountId, 'village_ruined', at);
  // Nothing left standing: a refugee camp by the Holy City, and Mokosh's mercy.
  const owner = village.ownerAccountId;
  if (owner !== null) {
    const standing = (await listVillages(client, world.id)).filter((v) => v.ownerAccountId === owner && !v.ruin && v.id !== village.id);
    if (standing.every((v) => v.refuge)) await grantMercy(client, data, world, owner, 'homeless', at);
    const site = standing.length === 0 ? refugeeSite(data, await terrainOf(client, world.id), await takenHexes(client, world.id)) : null;
    if (site) {
      const member = (await listMembers(client, world.id)).find((m) => m.accountId === owner);
      const camp = await insertVillage(client, {
        worldId: world.id,
        ownerAccountId: owner,
        name: data.horde.refugeeCamp.name.replace('{owner}', member?.displayName ?? 'Refugees'),
        q: site.q,
        r: site.r,
        state: newVillage(data, at, world.speed, {
          startingResources: data.buildings.village.startingResources,
          adminUpkeep: 0,
          // Its owner's bonuses, and the season's.
          bonuses: { ...(await playerBonuses(client, data, world.id, owner)), ...seasonBonuses(data, seasonAt(data, world, at).season) },
        }),
      });
      await markRefuge(client, camp.id);
      await tell(client, world, owner, {
        kind: 'refuge',
        tier: 'push',
        title: 'A refuge by the Holy City',
        body: '{camp} takes in your people at ({q}, {r}).',
        vars: { camp: camp.name, q: site.q, r: site.r },
      }, at);
    }
  }
  // Armies on their way home there turn for their shelter.
  await rehomeArmies(client, data, world, village, at);
  await notifyWorld(client, { worldId: world.id, type: 'world' });
}

// Paid for (or free, for a player with no village standing) and started by
// rebuildCommand: the village stands again.
export async function startRebuild(client: DbClient, data: GameData, world: World, village: Village, at: Date, free = false): Promise<Date> {
  const until = new Date(at.getTime() + rebuildMs(data, world.speed, free));
  await saveRuin(client, village.id, { ...village.ruin!, rebuildingUntil: until.toISOString() });
  const payload: RebuildPayload = { villageId: village.id };
  await scheduleEvent(client, world.id, until, 'village_rebuilt', payload);
  return until;
}

// A horde at the Holy City fights its guard and anyone holding the city.
// Hordes on one hex fight together, as armies do: one reaching a hex where
// another horde is already fighting joins its battle, its troops added to
// the attackers (a quest's host keeps to its own errand). Returns whether
// it joined.
export async function joinHordeBattle(client: DbClient, data: GameData, world: World, wave: Wave, cell: Hex, at: Date, field = false): Promise<boolean> {
  if (wave.errand?.kind === 'quest' || total(wave.composition) === 0) return false;
  const { rows } = await client.query<{ id: number }>(
    `SELECT b.id FROM battles b JOIN waves w ON w.id = b.wave_id
     WHERE b.world_id = $1 AND b.q = $2 AND b.r = $3 AND b.status = 'ongoing' AND b.wave_id <> $4 AND w.status = 'battling'
     ORDER BY b.id LIMIT 1`,
    [world.id, cell.q, cell.r, wave.id],
  );
  if (!rows[0]) return false;
  const battle = await loadBattle(client, rows[0].id);
  const host = await loadWave(client, battle.waveId!);
  const joined: Record<string, number> = { ...host.composition };
  for (const [unit, n] of Object.entries(wave.composition)) joined[unit] = (joined[unit] ?? 0) + n;
  await setWaveStrength(client, host.id, joined);
  await addAttackers(client, battle.id, wave.composition);
  await cancelPlans(client, world.id, wave.id);
  if (field && (isRetaliation(wave) || isRetaliation(host))) {
    // In the field a retaliation (or the horde beside it) keeps to its own
    // road: it fights as one with the horde there, and takes its share of
    // the survivors after.
    await saveSetup(client, battle.id, { ...battle.setup, joined: [...(battle.setup.joined ?? []), { waveId: wave.id, units: wave.composition }] });
    await setWaveStrength(client, wave.id, {});
    await markBattling(client, wave.id);
  } else {
    await endWave(client, wave.id, 'dispersed', at);
  }
  // Those fighting it hear of it.
  const told = new Set<number>();
  if (battle.villageId !== null) {
    const owner = (await loadVillage(client, battle.villageId)).ownerAccountId;
    if (owner !== null) told.add(owner);
  }
  for (const army of await armiesInBattle(client, battle.id)) if (army.ownerAccountId !== null) told.add(army.ownerAccountId);
  for (const accountId of [...told].sort((a, b) => a - b)) {
    await tell(client, world, accountId, {
      kind: 'under_attack',
      tier: 'push',
      title: 'Another horde joins the battle at ({q}, {r})',
      body: '{enemy} more from the {front} fight alongside the horde already there.',
      vars: { q: cell.q, r: cell.r, enemy: total(wave.composition), front: wave.front },
    }, at);
    await achieve(client, data, world, accountId, 'hordes_united', at);
  }
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
  await notifyWorld(client, { worldId: world.id, type: 'battles' });
  return true;
}

export async function startHolyCityBattle(client: DbClient, data: GameData, world: World, wave: Wave, at: Date, outer: readonly WallRing[] = []): Promise<Battle> {
  world = await getWorld(client, world.id);
  // The guard (more of them with the guard hall); the temple towers strike
  // the horde before it reaches the walls.
  const guard = guardWithHall(data, world.cityWorks, holyCityGuard(data, wave.index));
  const struck = towerStrike(data, world.cityWorks, wave.composition);
  if (Object.keys(struck).length) {
    wave = { ...wave, composition: subtractUnits(wave.composition, struck) };
    await setWaveStrength(client, wave.id, wave.composition);
  }
  await markBattling(client, wave.id);
  const holders = (await listArmies(client, world.id)).filter(
    (a) => a.targetVillageId === null && a.targetQ === 0 && a.targetR === 0 && a.status === 'stationed',
  );
  const defenders: Record<string, number> = { ...guard };
  const crossing = await hordeCrossing(client, data, world, wave, at);
  for (const army of holders) for (const [unit, n] of Object.entries(combatants(data, army.units))) defenders[unit] = (defenders[unit] ?? 0) + n;
  const battle = await insertBattle(client, {
    worldId: world.id,
    waveId: wave.id,
    villageId: null,
    q: 0,
    r: 0,
    setup: {
      holyCity: true,
      guard,
      home: { initial: guard },
      ...(cityWallsDefense(data, world.cityWorks) > 0 ? { cityWalls: cityWallsDefense(data, world.cityWorks) } : {}),
      ...(Object.keys(struck).length ? { towersStruck: struck } : {}),
      // The walls on its edge the horde came up against, battered first.
      ...(outer.length ? { rings: [...outer] } : {}),
      ...(crossing ? { crossing } : {}),
    },
    attackerStance: wave.stance,
    attackerInitial: wave.composition,
    defenderInitial: defenders,
    startedAt: at,
  });
  for (const army of holders) await saveArmy(client, { ...army, status: 'engaged', battleId: battle.id, joinsRound: 1, joinBonus: 0, engagedUnits: army.units });
  await scheduleEvent(client, world.id, new Date(at.getTime() + roundMs(data)), 'battle_round', { battleId: battle.id });
  // Armies standing nearby answer it.
  await answerBattle(client, data, world, hex(0, 0), null, at);
  for (const member of await listMembers(client, world.id)) {
    await tell(client, world, member.accountId, {
      kind: 'under_attack',
      tier: 'push',
      title: 'A horde is at the Holy City',
      body: Object.keys(struck).length
        ? '{enemy} of them against its guard of {defenders}. The temple towers struck down {struck} before they reached the walls.'
        : '{enemy} of them against its guard of {defenders}.',
      vars: { enemy: total(wave.composition), defenders: total(defenders), struck: total(struck) },
    }, at);
  }
  await notifyWorld(client, { worldId: world.id, type: 'battles' });
  await notifyWorld(client, { worldId: world.id, type: 'armies' });
  return battle;
}

export const hordeHandlers: HandlerRegistry = {
  async wave_raze({ client, data, world }, event) {
    const payload = razePayload.parse(event.payload);
    const wave = await loadWave(client, payload.waveId);
    if (wave.status !== 'razing') return;
    const village = await loadVillage(client, payload.villageId);
    await ruinVillage(client, data, world, village, event.dueAt);
    await moveOn(client, data, world, wave.id, hex(village.q, village.r), event.dueAt);
  },

  async village_rebuilt({ client, data, world }, event) {
    const village = await loadVillage(client, rebuildPayload.parse(event.payload).villageId);
    const ruin = village.ruin;
    if (!ruin?.rebuildingUntil || new Date(ruin.rebuildingUntil) > event.dueAt) return;
    if (researchPerHour(data, ruin.plots, world.speed) > 0 && village.ownerAccountId !== null) {
      await settleResearchPoints(client, data, world, village.ownerAccountId, event.dueAt);
    }
    const plots = { ...village.state.plots, ...ruin.plots };
    const levels = levelsOf(plots);
    const next = { ...village.state, plots, levels };
    const state: VillageState = {
      ...next,
      ledger: withRates(village.state.ledger, event.dueAt, villageRates(data, next, world.speed), capacity(data, plots, next.bonuses)),
    };
    await saveVillageState(client, village.id, state);
    await saveRuin(client, village.id, null);
    await tell(client, world, village.ownerAccountId, {
      kind: 'build_done',
      tier: 'push',
      title: '{village} stands again',
      body: 'Its fields and buildings are rebuilt as they were.',
      vars: { village: village.name },
    }, event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },
};
