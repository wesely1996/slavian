// Field battles (PLAN.md §6.3) on the scheduler. An army holding a hex
// meets every horde whose road runs through it: field_intercept starts a
// battle there, with whatever the ground gives the holders (ambush, choke
// point, fort). Win, and the horde is beaten in the open; lose, and the
// holders fall back while the horde marches on, late. Forts are built
// from a village (fort_complete).
import { hordeCrossing, landAt, planWaveIce } from './ice.js';
import { spellAt } from '../sim/crossing.js';
import { seasonAt, seasonDefense } from '../sim/seasons.js';
import { achieve } from './achievements.js';
import { WATER } from '../sim/mapgen.js';
import { insertRoad, markRoadRepairing, markRoadStanding, markRoadUpgrading, roadEdge, type RoadEdge } from '../db/roads.js';
import { edgeKey, roadLevelCost, roadRepairCost } from '../sim/land.js';
import { riverEdge, riverKeys, setCrossing, type StoredRiverEdge } from '../db/rivers.js';
import { againstFront, villageBonuses } from '../sim/clans.js';
import { bonus } from '../sim/research.js';
import { z } from 'zod';
import type { GameData, Stance } from '../data/index.js';
import { armiesAt, armiesHolding, armiesInBattle, saveArmy, type Army } from '../db/armies.js';
import type { EdgeWall } from '../db/edgeWalls.js';
import { insertBattle, recordRound, saveSetup, type Battle, type BattleSetup, type RoundLog } from '../db/battles.js';
import { ballistaKills, heldBack, hordeFieldEngines, isEngine, overTheWalls, setAside, siegeCut, siegeDamage, wallFactors, wallIntegrity } from '../sim/walls.js';
import { GATE_RING, gateRingPlots } from '../sim/edgeWalls.js';
import { createRng } from '../sim/rng.js';
import { forceSeed, hordeScouts, scoutsIn, spotChance } from '../sim/enemyForces.js';
import { breachEdgeWall, fortGatehouse, gateRing, wallRingsInto, type WallRing } from './edgeWalls.js';
import { fortBonuses, inFortZone, levelOf, ringIntegrity, ringPlots, standingRings, startingPlots, type FortPlots } from '../sim/forts.js';
import { fortAt, insertFort, listForts, loadFort, manned, setFortDefenders, saveFortBuildings, markFortStanding, type Fort, type FortKind } from '../db/forts.js';
import { campAt } from '../db/camps.js';
import { siteAt } from '../db/sites.js';
import { heroWithArmy, type Hero } from '../db/heroes.js';
import { generalWithArmy, type General } from '../db/generals.js';
import { generalBonuses } from '../sim/generals.js';
import { generalAfterBattle } from './generals.js';
import { notifyWorld } from '../db/notify.js';
import { terraformAt } from '../db/terraforms.js';
import { becomes, roadsCross } from './terraform.js';
import type { DbClient } from '../db/pool.js';
import { listVillages, loadVillage, saveVillageState } from '../db/villages.js';
import { listActiveWaves, loadWave, markBattling, resumeMarch, setWaveStrength, type Wave } from '../db/waves.js';
import { runLost } from './ritual.js';
import { damageSanctity, getWorld, listMembers, type World } from '../db/worlds.js';
import { RuleError } from '../errors.js';
import { addUnits } from '../sim/armies.js';
import { battleOutcome, battleRng, broken, enemyLastStand, enemyStats, forcePower, playerStats, resolveRound, roundMs, routLosses, subtractUnits, total, withAfflictions, type UnitStats } from '../sim/battle.js';
import { cameOverRiver, setupAt, setupFactors, stepInto, wagonFortBonus, type Setup } from '../sim/field.js';
import { sanctityDamage } from '../sim/horde.js';
import { combine, heroBonuses } from '../sim/heroes.js';
import { championsFall, championsOf, commandBonuses } from './champions.js';
import { hex, hexDistance, hexEquals, hexKey, type Hex } from '../sim/hex.js';
import { mapResources, spend, type Resources } from '../sim/resources.js';
import { groundOf, roadAt } from './ground.js';
import { commandOf, linesFor, linesLog, withLines } from '../sim/lines.js';
import { afterBattle, answerBattle, armyLosses, pickShelter, sendHome, staysOut, terrainOf } from './armies.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { heroAfterBattle } from './heroes.js';
import { combatants, withIntel } from '../sim/scouting.js';
import { relinkOutposts } from './outposts.js';
import { personality } from './battles.js';
import { hordeBeaten, joinHordeBattle } from './horde.js';
import { hordeStats, leaderAfter } from './leaders.js';
import { finishWave, planFortCheck } from './camps.js';
import { arrive, holdForQuiet } from './waves.js';
import { bridgeQuest } from './bridge.js';
import { tell, tellOwner } from './notices.js';
import { planRaids } from './outposts.js';
import { record } from '../db/telemetry.js';

export const interceptPayload = z.object({ waveId: z.number().int(), q: z.number().int(), r: z.number().int(), atMs: z.number() });
export type InterceptPayload = z.infer<typeof interceptPayload>;
export const fortPayload = z.object({ fortId: z.number().int() });
export const wallSiegePayload = z.object({ waveId: z.number().int(), q: z.number().int(), r: z.number().int() });

// Whether a village has anyone to man its walls: troops at home, or
// armies standing there to defend it.
async function defended(client: DbClient, data: GameData, villageId: number): Promise<boolean> {
  const village = await loadVillage(client, villageId);
  if (village.ruin) return false;
  return total(combatants(data, village.state.garrison)) + total(village.state.defenders ?? {}) > 0 || (await armiesAt(client, villageId, ['stationed'])).length > 0;
}

export type FortPayload = z.infer<typeof fortPayload>;

// The ring a horde batters now, outer first: the first still standing; its
// wall and towers alone shelter the defenders (a fallen ring's towers no
// longer count). -1 and null when none stands.
export function ringUnderSiege(data: GameData, rings: readonly WallRing[], fort: { plots: FortPlots } | null): { index: number; plots: Record<string, { building: string; level: number }> | null } {
  const index = rings.findIndex((r) => r.integrity > 0 && (r.ring === GATE_RING || fort !== null));
  const at = index >= 0 ? rings[index]! : undefined;
  const plots = at ? (at.ring === GATE_RING ? gateRingPlots(data, at.tier ?? 1) : ringPlots(fort!.plots, at.ring)) : null;
  return { index, plots };
}

// Walls battered down in a siege lose a tier (the last: gone).
export async function breachWallRings(client: DbClient, worldId: number, rings: readonly WallRing[]): Promise<void> {
  for (const r of rings) {
    if (r.ring === GATE_RING && r.edge && r.integrity <= 0) await breachEdgeWall(client, worldId, hex(r.edge.aq, r.edge.ar), hex(r.edge.bq, r.edge.br), r.edge.side ?? 0);
  }
}

// Schedules a field_intercept for when `wave` enters each held hex at or
// after `fromMs` into its march. The end of its road (a village or the
// Holy City) is left to the battle there.
async function scheduleIntercepts(client: DbClient, world: World, wave: Wave, cells: readonly Hex[], fromMs: number): Promise<void> {
  if (!wave.path) return;
  const end = wave.path.at(-1);
  for (const cell of cells) {
    if (end && end.q === cell.q && end.r === cell.r) continue;
    const step = stepInto(wave.path, cell, fromMs);
    if (!step) continue;
    const payload: InterceptPayload = { waveId: wave.id, q: cell.q, r: cell.r, atMs: step.atMs };
    const { rows } = await client.query(
      `SELECT 1 FROM scheduled_events WHERE world_id = $1 AND type = 'field_intercept' AND status = 'pending' AND payload @> $2::jsonb`,
      [world.id, JSON.stringify(payload)],
    );
    if (rows.length) continue;
    await scheduleEvent(client, world.id, new Date(wave.spawnAt.getTime() + step.atMs), 'field_intercept', payload);
  }
}

async function heldHexes(client: DbClient, worldId: number): Promise<Hex[]> {
  const { rows } = await client.query<{ q: number; r: number }>(
    `SELECT DISTINCT target_q AS q, target_r AS r FROM armies
     WHERE world_id = $1 AND orders = 'hold' AND target_village_id IS NULL AND status = 'stationed'`,
    [worldId],
  );
  const held = rows.map((row) => hex(row.q, row.r));
  // And forts their own defenders hold.
  const seen = new Set(held.map(hexKey));
  for (const f of await listForts(client, worldId)) {
    if (f.kind === 'fort' && f.status === 'standing' && manned(f) && !seen.has(hexKey(hex(f.q, f.r)))) {
      seen.add(hexKey(hex(f.q, f.r)));
      held.push(hex(f.q, f.r));
    }
  }
  return held;
}

// A horde has (re)started its march: plan its run-ins with held hexes.
export async function planIntercepts(client: DbClient, world: World, waveId: number, fromMs = 0): Promise<void> {
  await scheduleIntercepts(client, world, await loadWave(client, waveId), await heldHexes(client, world.id), fromMs);
}

// An army has just taken up a hex: hordes still to pass it will meet it.
export async function interceptAt(client: DbClient, _data: GameData, world: World, cell: Hex, at: Date): Promise<void> {
  for (const wave of await listActiveWaves(client, world.id)) {
    if (wave.status !== 'marching') continue;
    await scheduleIntercepts(client, world, wave, [cell], at.getTime() - wave.spawnAt.getTime());
  }
}

// Drops a wave's pending raids and intercepts: its timetable has changed.
export async function cancelPlans(client: DbClient, worldId: number, waveId: number): Promise<void> {
  await client.query(
    `UPDATE scheduled_events SET status = 'done', processed_at = now(), error = 'superseded'
     WHERE world_id = $1 AND status = 'pending' AND type IN ('outpost_raid', 'field_intercept', 'wall_breach', 'wall_siege') AND payload @> $2::jsonb`,
    [worldId, JSON.stringify({ waveId })],
  );
}

// A standing fort on the hex.
async function standingFort(client: DbClient, worldId: number, cell: Hex): Promise<Fort | null> {
  const fort = await fortAt(client, worldId, cell.q, cell.r);
  return fort?.status === 'standing' ? fort : null;
}

async function owners(armies: readonly Army[]): Promise<number[]> {
  return [...new Set(armies.map((a) => a.ownerAccountId).filter((id): id is number => id !== null))];
}

// An army whose wagons stand in a ring by `at` (field.json wagonFort): its
// wagons fight, as a wall before its archers.
const ringedAt = (at: Date) => (a: Army) => !!a.wagonFortAt && a.wagonFortAt.getTime() <= at.getTime();

// A horde runs into the armies holding `cell` (or the fort's defenders
// there): a battle in the field, or a siege of the fort's wall rings, with
// `outer` (the walls it came up against, wallRingsInto) outermost.
async function startFieldBattle(client: DbClient, data: GameData, world: World, wave: Wave, cell: Hex, at: Date, outer: readonly WallRing[] = []): Promise<Battle | null> {
  const ringed = ringedAt(at);
  const holders = await armiesHolding(client, world.id, cell.q, cell.r, ['stationed']);
  // A fort's own defenders hold it with or without an army (forts.json garrison).
  const fort = await standingFort(client, world.id, cell);
  const guard = fort && manned(fort) ? fort.defenders : null;
  if (holders.length === 0 && !guard) return null;
  const readySince = holders.length ? new Date(Math.min(...holders.map((a) => a.arrivesAt.getTime()))) : (fort!.mannedAt ?? fort!.completesAt);
  let setup: BattleSetup = setupAt(data, {
    terrain: await terrainOf(client, world.id),
    cell,
    readySince,
    hordeArrives: at,
    worldSpeed: world.speed,
    fort: fort !== null,
    river: cameOverRiver(wave.path ?? [], cell, await riverKeys(client, world.id)),
  });
  const crossing = await hordeCrossing(client, data, world, wave, at);
  if (crossing) setup = { ...setup, crossing };
  // The horde's scouts may find the ambush (enemy-lands.json forces): each
  // the holders' scouts don't cancel, one for one, has scoutChance.
  if (setup.ambush) {
    const guards = holders.reduce((n, a) => n + scoutsIn(data, a.units), 0);
    const chance = spotChance(data, hordeScouts(data, wave.composition), guards);
    if (chance > 0 && createRng(forceSeed(world.seed, wave.id, 0xa3b))() < chance) setup = { ...setup, ambush: false, ambushFound: true };
  }
  const ring = wagonFortBonus(data, holders, at);
  if (ring > 0) setup = { ...setup, wagonFort: ring };
  // Its wall rings, outer to inner, each to be battered down in turn: the
  // walls the horde came up against, a gatehouse merged with the fort, the
  // fort's own.
  const rings: WallRing[] = [...outer];
  if (fort) {
    // Unless the horde already came up against it.
    const gate = await fortGatehouse(client, world.id, cell, fort.ownerAccountId);
    const met = (g: EdgeWall) => rings.some((r) => r.edge && edgeKey(hex(r.edge.aq, r.edge.ar), hex(r.edge.bq, r.edge.br)) === edgeKey(g.a, g.b) && (r.edge.side ?? 0) === g.side);
    if (gate && !met(gate)) rings.push(gateRing(data, gate));
    for (const r of standingRings(fort.plots)) {
      const integrity = ringIntegrity(data, fort.plots, r);
      rings.push({ ring: r, integrity, max: integrity });
    }
    setup = { ...setup, fortId: fort.id, ...(guard ? { guard } : {}) };
  }
  if (rings.length) setup = { ...setup, rings };
  await markBattling(client, wave.id);
  const battle = await insertBattle(client, {
    worldId: world.id,
    waveId: wave.id,
    villageId: null,
    q: cell.q,
    r: cell.r,
    setup,
    attackerStance: wave.stance,
    attackerInitial: wave.composition,
    defenderInitial: holders.reduce<Record<string, number>>((sum, a) => addUnits(sum, combatants(data, a.units, ringed(a))), { ...(guard ?? {}) }),
    startedAt: at,
  });
  for (const army of holders) await saveArmy(client, { ...army, status: 'engaged', battleId: battle.id, joinsRound: 1, joinBonus: 0, engagedUnits: army.units });
  // Armies standing nearby answer it.
  await answerBattle(client, data, world, cell, null, at);
  await scheduleEvent(client, world.id, new Date(at.getTime() + roundMs(data)), 'battle_round', { battleId: battle.id });
  const ground = [setup.ambush && 'an ambush', setup.choke && 'a choke point', setup.fort && 'a fort', setup.wagonFort && 'a wagon fort', setup.river && 'a river crossing']
    .filter(Boolean)
    .join(', ');
  // A fort held by its defenders alone: its owner hears of it.
  if (holders.length === 0 && fort) {
    await tell(client, world, fort.ownerAccountId, {
      kind: 'under_attack',
      tier: 'push',
      title: 'A horde attacks your fort at ({q}, {r})',
      body: '{enemy} against its {defenders} defenders.',
      vars: { q: cell.q, r: cell.r, enemy: total(wave.composition), defenders: total(battle.defenderInitial) },
    }, at);
  }
  for (const owner of await owners(holders)) {
    await tell(client, world, owner, {
      kind: 'under_attack',
      tier: 'push',
      title: 'A horde ran into your army at ({q}, {r})',
      body: ground ? '{enemy} against {defenders}, with {ground}.' : '{enemy} against {defenders}.',
      vars: {
        q: cell.q,
        r: cell.r,
        enemy: total(wave.composition),
        defenders: total(battle.defenderInitial),
        ground,
      },
    }, at);
  }
  await notifyWorld(client, { worldId: world.id, type: 'armies' });
  await notifyWorld(client, { worldId: world.id, type: 'battles' });
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
  return battle;
}

// An army that broke falls back home beaten: its hero carried home
// wounded, its general killed (data/battle.json). Routed (`rout`, it broke
// in a field battle), it flees to its owner's nearest village instead, else
// an ally's, and its hero is carried there.
export async function fallBack(client: DbClient, data: GameData, world: World, army: Army, input: { kills: number; battleId: number; at: Date; rout?: boolean }): Promise<void> {
  let fleeing = army;
  if (input.rout) {
    const shelter = pickShelter(await listVillages(client, world.id), army.ownerAccountId, hex(army.targetQ, army.targetR));
    if (shelter?.own) fleeing = { ...army, homeVillageId: shelter.village.id };
  }
  const led = await heroWithArmy(client, army.id);
  if (led) await heroAfterBattle(client, data, world, { ...led, villageId: fleeing.homeVillageId, armyId: null }, { kills: input.kills, won: false, battleId: input.battleId, at: input.at });
  const commander = await generalWithArmy(client, army.id);
  if (commander) await generalAfterBattle(client, data, world, commander, { kills: input.kills, won: false, at: input.at });
  await sendHome(client, world, fleeing, input.at, data, { rout: !!input.rout });
}

// One round of a field battle (battle_round for a battle with no village):
// on open ground, or at the Holy City, whose guard fights beside any armies
// holding it, behind its walls.
export async function fieldRound(client: DbClient, data: GameData, world: World, battle: Battle, at: Date): Promise<void> {
  const ringed = ringedAt(at);
  const wave = await loadWave(client, battle.waveId!);
  const round = battle.round + 1;
  const engaged = await armiesInBattle(client, battle.id);
  const holy = battle.setup.holyCity === true;
  // A fort's battle: the fort (gone if it burned), its defenders fighting
  // as its guard, and the ring of its walls the horde now batters.
  const fort = battle.setup.fortId !== undefined ? await loadFort(client, battle.setup.fortId) : null;
  const guard = holy || battle.setup.guard ? (battle.setup.guard ?? {}) : null;
  const fortVillage = fort?.villageId != null ? await loadVillage(client, fort.villageId).catch(() => null) : null;
  const leader = engaged[0] ? await loadVillage(client, engaged[0].homeVillageId) : fortVillage;
  // Each army fights in its own stance, the Holy City's guard (or the
  // fort's defenders) in its own; a guard that broke fights no more.
  const guardStance = holy ? data.horde.holyCity.stance : data.forts.garrison.stance;
  const guardBroken = battle.setup.home?.broken === true;
  const guardForce = guard && !guardBroken ? guard : {};
  // The holders fight with their owner's research and the hero leading them.
  let hero: Hero | null = null;
  for (const army of engaged) hero ??= await heroWithArmy(client, army.id);
  // And the best general among them.
  let general: General | null = null;
  for (const army of engaged) {
    const g = await generalWithArmy(client, army.id);
    if (g && (!general || g.level > general.level)) general = g;
  }
  // The fort's Shooting Range and Blacksmith count for whoever fights there.
  const research = againstFront(combine(leader ? villageBonuses(data, leader.state) : {}, fort ? fortBonuses(data, fort.plots) : {}), wave.front);
  // The hero commands, else the best general (who takes over when the hero falls).
  const bonuses = commandBonuses(data, research, hero, general);
  // Each army's hero and general fight in its ranks.
  const armyLeaders = await Promise.all(engaged.map(async (a) => ({
      hero: await heroWithArmy(client, a.id),
      general: await generalWithArmy(client, a.id),
      // Its owner's bonuses, for its champions' strength.
      owned: villageBonuses(data, (await loadVillage(client, a.homeVillageId)).state),
    })));
  const ground: Setup = {
    ambush: !!battle.setup.ambush,
    choke: !!battle.setup.choke,
    fort: !!battle.setup.fort,
    river: !!battle.setup.river,
    // (The Holy City's walls shelter its defenders as a wagon fort would.)
    wagonFort: (battle.setup.wagonFort ?? 0) + (battle.setup.cityWalls ?? 0),
  };
  const factorsFor = (stance: Stance) => setupFactors(data, ground, { round, holdersStance: stance, ambushBonus: bonus(bonuses, 'ambush') });
  const factors = factorsFor('balanced');
  const holderBase = playerStats(data, bonuses, false);
  const rng = battleRng(world.seed, battle.id, round);
  // The ring standing: while it does it shelters the defenders like a
  // village's walls (sim/walls.ts), its ballistae smash engines and the
  // horde's fighters come to grips only where climbers carry them over.
  // (A siege at a wall needs no fort: its rings are the walls themselves.)
  const rings = battle.setup.rings ?? [];
  const { index: ringIndex, plots: wallPlots } = ringUnderSiege(data, rings, fort);
  const ringAt = ringIndex >= 0 ? rings[ringIndex] : undefined;
  const smashed = wallPlots ? ballistaKills(data, wave.front, wave.composition, wallPlots, rng) : {};
  const assault = subtractUnits(wave.composition, smashed);
  // Short of battering, a horde whose front builds engines builds rough
  // ones in its first round at the rings; their crews stand aside after
  // (walls.json fieldEngines).
  const engined = ringAt && wallPlots ? battle.setup.fieldEngines ?? hordeFieldEngines(data, wave.front, assault, ringAt.integrity, wallPlots, round) : undefined;
  const building = !!engined && engined.round === round && engined.count > 0;
  const aside = engined && engined.count > 0 ? engined.count * (building ? data.walls.fieldEngines.builders : data.walls.fieldEngines.crew) : 0;
  const fighting = setAside(assault, aside, (unit) => isEngine(data, wave.front, unit)).fighting;
  const shooters = [...(guard ? [guard] : []), ...engaged.map((a) => a.units)].reduce(
    (n, units) => n + Object.entries(units).reduce((m, [unit, k]) => m + (data.units.units[unit]?.family === 'archers' ? k : 0), 0),
    0,
  );
  const over = wallPlots ? overTheWalls(data, wave.front, assault, wallPlots) : 0;
  const walls = wallPlots ? wallFactors(data, wallPlots, shooters, over) : { defense: 1, attack: 1, archers: 1 };
  const held = wallPlots ? heldBack(data, over) : 1;
  const statsFor = (stance: Stance) => {
    const f = factorsFor(stance);
    return (unit: string) => {
      const base = holderBase(unit);
      const shooting = base.family === 'archers' ? walls.archers : 1;
      return { ...base, attack: base.attack * f.holderAttack * walls.attack * shooting, defense: base.defense * f.holderDefense * walls.defense };
    };
  };
  // Scouts never fight; an army's tell it what it faces (intel).
  const groups = [
    ...(guard ? [{ units: guardForce, stance: guardStance, stats: statsFor(guardStance) }] : []),
    ...engaged.map((a, i) => ({
      units: combatants(data, a.units, ringed(a)),
      stance: a.stance,
      stats: withIntel(data, a.units, statsFor(a.stance)),
      champions: championsOf(data, armyLeaders[i]!.hero, armyLeaders[i]!.general, armyLeaders[i]!.owned),
    })),
  ];
  const chief = await hordeStats(client, data, wave, enemyStats(data, wave.front), null, world.difficulty);
  // Fresh off a temporary bridge or out of a lake (sim/crossing.ts).
  const weak = 1 - spellAt(battle.setup.crossing, at);
  const hordeBase = chief.stats;
  const hordeFighting = (unit: string): UnitStats => ({
    ...hordeBase(unit),
    attack: hordeBase(unit).attack * factors.hordeAttack * weak * (hordeBase(unit).family === 'archers' ? 1 : held),
    defense: hordeBase(unit).defense * weak,
  });
  const result = resolveRound(
    data,
    {
      units: fighting,
      // Caught by surprise, the horde can't keep its formation.
      stance: factors.hordeStanceless ? 'balanced' : battle.attackerStance,
      stats: hordeFighting,
      home: false,
    },
    {
      units: groups.reduce<Record<string, number>>((sum, g) => addUnits(sum, g.units), {}),
      stance: groups[0]?.stance ?? 'balanced',
      stats: statsFor('balanced'),
      home: holy,
      groups,
    },
    rng,
    battle.setup.afflictions,
    await groundOf(client, data, world.id, { q: battle.q, r: battle.r }),
    // In lines: a fort's holders maneuver more easily, an ambush needs no
    // opening volley, and a river crossing is fought on the bridge.
    linesFor(
      {
        attacker: commandOf(data, [], false, chief.level),
        defender: commandOf(data, [{ hero, general }, ...armyLeaders], await roadAt(client, world.id, { q: battle.q, r: battle.r })),
        fort: battle.setup.fort ? 'defender' : null,
        bridge: !!battle.setup.river,
        noOpening: !!battle.setup.ambush,
        // Nobody maneuvers while a ring stands.
        still: !!wallPlots,
      },
      round,
      battle.setup.lines,
    ),
    seasonDefense(data, seasonAt(data, world, at).season),
  );
  let attackerLosses = addUnits(result.attackerLosses, smashed);
  let attackerNow = subtractUnits(wave.composition, attackerLosses);
  // The horde batters the ring with what came at it this round; once it is
  // down the next one takes its place.
  let ringsNow = rings;
  let ringLeft: number | undefined;
  if (ringAt && wallPlots) {
    const rough = engined && !building ? engined.count * data.walls.fieldEngines.siege * (1 - siegeCut(data, wallPlots)) : 0;
    ringLeft = Math.max(0, Math.round(ringAt.integrity - siegeDamage(data, wave.front, assault, wallPlots) - rough));
    ringsNow = rings.map((r, i) => (i === ringIndex ? { ...r, integrity: ringLeft! } : r));
  }
  await setWaveStrength(client, wave.id, attackerNow);
  const shares = result.defenderGroupLosses!;
  const guardNow = guard ? subtractUnits(guard, shares[0]!) : null;
  const offset = guard ? 1 : 0;
  // Champions struck down fall: a hero carried home wounded, a general dead.
  for (const [i, army] of engaged.entries()) {
    await championsFall(client, data, world, result.defenderFallen[i + offset] ?? [], { ...armyLeaders[i]!, homeVillageId: army.homeVillageId }, { kills: 0, battleId: battle.id, at });
  }
  let armies: Army[] = [];
  for (const [i, army] of engaged.entries()) armies.push(await armyLosses(client, data, world, army, shares[i + offset]!, at));
  const guardFighting = guardNow && !guardBroken ? guardNow : {};
  const defendersNow = armies.reduce<Record<string, number>>((sum, a) => addUnits(sum, combatants(data, a.units, ringed(a))), { ...guardFighting });

  const outcome = battleOutcome(data, {
    round,
    attackerStance: battle.attackerStance,
    attackerInitial: battle.attackerInitial,
    attackerNow,
    defenderStance: groups[0]?.stance ?? 'balanced',
    defenderInitial: battle.defenderInitial,
    defenderNow: defendersNow,
    attackerNerve: personality(data, wave).nerve * (1 + chief.nerve),
    attackerLastStand: enemyLastStand(data, wave.front, wave.hatred),
    defenderGroups: [
      ...(guard ? [{ stance: guardStance, initial: battle.setup.home?.initial ?? battle.defenderInitial, now: guardFighting }] : []),
      ...armies.map((a) => ({ stance: a.stance, lastStand: a.lastStand, initial: combatants(data, a.engagedUnits ?? a.units, ringed(a)), now: combatants(data, a.units, ringed(a)) })),
    ],
  });
  // While the fight goes on, an army that broke falls back home beaten,
  // and a guard that broke fights no more.
  const breaks = (a: Army) =>
    outcome === 'ongoing' && total(combatants(data, a.units, ringed(a))) > 0 && broken(data, a.stance, combatants(data, a.engagedUnits ?? a.units, ringed(a)), combatants(data, a.units, ringed(a)), 1, a.lastStand);
  // Scouts left without fighters ride home.
  const spent = (a: Army) => total(a.units) > 0 && total(combatants(data, a.units, ringed(a))) === 0;
  // In the open (no wall standing, not the Holy City) a side that broke is
  // run down as it flees (battle.json rout): an army as it breaks, the
  // horde when it does; the armies still standing when the horde won broke
  // too.
  const open = !holy && !wallPlots;
  const fleeing = new Set(armies.filter((a) => open && total(combatants(data, a.units, ringed(a))) > 0 && (breaks(a) || outcome === 'raided')).map((a) => a.id));
  let rout: RoundLog['rout'];
  if (fleeing.size) {
    const pursuer = forcePower(attackerNow, hordeFighting);
    let lostAll: Record<string, number> = {};
    const routed: Army[] = [];
    for (const a of armies) {
      if (!fleeing.has(a.id)) {
        routed.push(a);
        continue;
      }
      const fighting = combatants(data, a.units, ringed(a));
      const lost = routLosses(data, fighting, forcePower(fighting, statsFor(a.stance)), pursuer);
      lostAll = addUnits(lostAll, lost);
      routed.push(total(lost) ? await armyLosses(client, data, world, a, lost, at) : a);
    }
    armies = routed;
    rout = { side: 'defender', lost: lostAll };
  }
  const hordeBroke =
    open && outcome === 'defended' && total(attackerNow) > 0 &&
    broken(data, battle.attackerStance, battle.attackerInitial, attackerNow, personality(data, wave).nerve * (1 + chief.nerve), enemyLastStand(data, wave.front, wave.hatred));
  if (hordeBroke) {
    const fightingNow = armies.reduce<Record<string, number>>((sum, a) => addUnits(sum, combatants(data, a.units, ringed(a))), { ...guardFighting });
    const lost = routLosses(data, attackerNow, forcePower(attackerNow, hordeFighting), forcePower(fightingNow, statsFor('balanced')));
    attackerLosses = addUnits(attackerLosses, lost);
    attackerNow = subtractUnits(attackerNow, lost);
    await setWaveStrength(client, wave.id, attackerNow);
    rout = { side: 'attacker', lost };
  }
  const homeInitial = battle.setup.home?.initial ?? battle.defenderInitial;
  const homeBroke = outcome === 'ongoing' && guard !== null && !guardBroken && total(guardFighting) > 0 && broken(data, guardStance, homeInitial, guardFighting);
  // Burning and poison carry into the next round, and so do the lines.
  let carried = withLines(withAfflictions(battle.setup, result.afflictions), result.lines);
  if (ringsNow !== rings) carried = { ...carried, rings: ringsNow };
  if (engined && !battle.setup.fieldEngines) carried = { ...carried, fieldEngines: engined };
  if (guardNow) await saveSetup(client, battle.id, { ...carried, guard: guardNow, ...(homeBroke ? { home: { initial: homeInitial, broken: true } } : {}) });
  else if (carried !== battle.setup) await saveSetup(client, battle.id, carried);
  const log: RoundLog = {
    round,
    at: at.toISOString(),
    attackerLosses,
    defenderLosses: result.defenderLosses,
    attackerLeft: total(attackerNow),
    defenderLeft: total(defendersNow),
    ...(ringAt ? { ring: ringAt.ring, wallLeft: ringLeft!, ...(ringLeft === 0 ? { breach: true } : {}), ...(over > 0 ? { over } : {}) } : {}),
    ...(Object.keys(smashed).length ? { smashed } : {}),
    ...(aside > 0 ? { engines: { built: building ? engined!.count : 0, aside } } : {}),
    ...(armies.some(breaks) ? { broke: armies.filter(breaks).map((a) => ({ armyId: a.id, villageId: a.homeVillageId, stance: a.stance, units: combatants(data, a.units, ringed(a)) })) } : {}),
    ...(homeBroke ? { homeBroke: true } : {}),
    ...(rout ? { rout } : {}),
    ...linesLog(result.lines),
  };

  if (outcome === 'ongoing') {
    const kills = total(battle.attackerInitial) - total(attackerNow);
    for (const army of armies) {
      if (breaks(army) || fleeing.has(army.id)) await fallBack(client, data, world, army, { kills, battleId: battle.id, at, rout: fleeing.has(army.id) });
      else if (spent(army)) await sendHome(client, world, army, at, data);
      else await saveArmy(client, total(army.units) ? army : { ...army, status: 'done' });
    }
    await recordRound(client, battle.id, log, null);
    await scheduleEvent(client, world.id, new Date(at.getTime() + roundMs(data)), 'battle_round', { battleId: battle.id });
  } else {
    const won = outcome === 'defended';
    const kills = total(battle.attackerInitial) - total(attackerNow);
    await record(client, world.id, 'wave_result', {
      wave: wave.index,
      front: wave.front,
      threat: wave.threat,
      where: holy ? 'holy_city' : 'field',
      outcome: won ? 'held' : 'broke',
      rounds: round,
      horde: total(battle.attackerInitial),
      defenders: total(battle.defenderInitial),
    }, at);
    // Beaten in the field, the horde's leader blames the army's village.
    const fallen = total(result.defenderLosses) + battle.rounds.reduce((n, r) => n + total(r.defenderLosses), 0);
    await leaderAfter(client, data, world, wave, { hordeWon: !won, kills: fallen, wiped: total(attackerNow) === 0, villageId: leader?.id ?? null }, at);
    // Heroes first: a beaten hero is carried home wounded.
    for (const army of armies) {
      const led = await heroWithArmy(client, army.id);
      if (!led) continue;
      await heroAfterBattle(client, data, world, won ? led : { ...led, villageId: army.homeVillageId, armyId: null }, { kills, won, battleId: battle.id, at });
    }
    for (const army of armies) {
      const commander = await generalWithArmy(client, army.id);
      if (commander) await generalAfterBattle(client, data, world, commander, { kills, won, at });
    }
    for (const army of armies) {
      // Won, it holds on (one told to come home once done, unless it guards a shipyard, turns back).
      if (won && army.post) await afterBattle(client, data, world, army, at);
      else if (won && total(army.units) && (await staysOut(client, world, army))) await saveArmy(client, { ...army, status: 'stationed', battleId: null, joinsRound: null, joinBonus: 0 });
      else await sendHome(client, world, army, at, data, { rout: fleeing.has(army.id) });
    }
    // A wall or gatehouse battered down loses a tier (the last: it is gone).
    await breachWallRings(client, world.id, ringsNow);
    if (fort) {
      // The defenders left go back to the fort; each ring battered down
      // loses walls.json breachLevelsLost levels.
      if (guard) await setFortDefenders(client, fort.id, Object.fromEntries(Object.entries(guardNow ?? {}).filter(([, n]) => n > 0)));
      const plots = { ...fort.plots };
      for (const r of ringsNow) {
        if (r.integrity > 0 || r.ring === GATE_RING) continue;
        const level = levelOf(plots, `w${r.ring}`) - data.walls.breachLevelsLost;
        if (level > 0) plots[`w${r.ring}`] = { kind: 'wall', level };
        else delete plots[`w${r.ring}`];
      }
      if (JSON.stringify(plots) !== JSON.stringify(fort.plots)) await saveFortBuildings(client, fort.id, plots, fort.queue);
      if (!engaged.some((a) => a.ownerAccountId === fort.ownerAccountId)) {
        await tell(client, world, fort.ownerAccountId, {
          kind: 'battle_result',
          tier: won ? 'digest' : 'push',
          title: won ? 'Your fort at ({q}, {r}) held' : 'A horde got past your fort at ({q}, {r})',
          body: won ? 'The horde was beaten after {rounds} rounds.' : 'The horde marches on, {rounds} rounds late.',
          vars: { q: battle.q, r: battle.r, rounds: round },
        }, at);
      }
    }
    await recordRound(client, battle.id, log, { status: won ? 'defended' : 'raided', at, loot: null });
    // Hordes that fought beside it on their own roads take their share.
    if (battle.setup.joined?.length) {
      attackerNow = await releaseJoined(client, data, world, battle.setup.joined, battle.attackerInitial, attackerNow, won, hex(battle.q, battle.r), at);
      await setWaveStrength(client, wave.id, attackerNow);
    }
    if (won) {
      await hordeBeaten(client, data, world, hex(battle.q, battle.r), kills);
      const victor = engaged.find((a) => a.ownerAccountId !== null)?.ownerAccountId ?? fort?.ownerAccountId ?? null;
      await finishWave(client, data, world, wave.id, 'defeated', at, victor);
      // A strong point held: a choke, or a fort built on the horde's road.
      if (battle.setup.choke || battle.setup.fort) await bridgeQuest(client, data, world, 'choke', at);
    } else if (holy) {
      await holyCityFalls(client, data, world, wave, attackerNow, at);
    } else {
      await marchOn(client, data, world, wave, hex(battle.q, battle.r), at);
    }
    if (holy) {
      for (const member of await listMembers(client, world.id)) {
        await tell(client, world, member.accountId, {
          kind: 'battle_result',
          tier: won ? 'digest' : 'push',
          title: won ? 'The Holy City held' : 'The Holy City was struck',
          body: won ? 'The horde was beaten at its walls after {rounds} rounds.' : 'Its Sanctity fell to {sanctity}.',
          vars: won ? { rounds: round } : { sanctity: (await getWorld(client, world.id)).sanctity },
        }, at);
      }
    }
    for (const owner of holy ? [] : await owners(engaged)) {
      await tell(client, world, owner, {
        kind: 'battle_result',
        tier: 'digest',
        title: won ? 'Your army held ({q}, {r})' : 'Your army fell back from ({q}, {r})',
        body: won ? 'The horde was beaten after {rounds} rounds.' : 'The horde marches on, {rounds} rounds late.',
        vars: { q: battle.q, r: battle.r, rounds: round },
      }, at);
      if (won) await achieve(client, data, world, owner, 'field_victory', at);
    }
    await notifyWorld(client, { worldId: world.id, type: 'waves' });
  }
  await notifyWorld(client, { worldId: world.id, type: 'armies' });
  await notifyWorld(client, { worldId: world.id, type: 'battles' });
}

// The hordes that fought beside a battle's own keeping to their own roads
// (retaliation hordes, BattleSetup.joined): each takes its share of the
// survivors, of each kind as it brought of it; beaten, it is beaten with
// the horde, else it marches on along its own road. What is left the
// battle's own horde keeps.
export async function releaseJoined(
  client: DbClient,
  data: GameData,
  world: World,
  joined: NonNullable<BattleSetup['joined']>,
  initial: Record<string, number>,
  survivors: Record<string, number>,
  won: boolean,
  cell: Hex,
  at: Date,
): Promise<Record<string, number>> {
  const rest: Record<string, number> = { ...survivors };
  for (const j of joined) {
    const share: Record<string, number> = {};
    for (const [unit, n] of Object.entries(j.units)) {
      const k = Math.min(rest[unit] ?? 0, Math.floor(((survivors[unit] ?? 0) * n) / Math.max(n, initial[unit] ?? 0)));
      if (k > 0) {
        share[unit] = k;
        rest[unit] = rest[unit]! - k;
      }
    }
    const beside = await loadWave(client, j.waveId).catch(() => null);
    if (!beside || beside.status !== 'battling') continue;
    await setWaveStrength(client, beside.id, share);
    if (won || total(share) === 0) await finishWave(client, data, world, beside.id, 'defeated', at);
    else await marchOn(client, data, world, beside, cell, at);
  }
  return Object.fromEntries(Object.entries(rest).filter(([, n]) => n > 0));
}

// A horde beat the Holy City's defenders: Sanctity falls by its survivors,
// and the horde, its rampage done, scatters.
async function holyCityFalls(client: DbClient, data: GameData, world: World, wave: Wave, survivors: Record<string, number>, at: Date): Promise<void> {
  const sanctity = await damageSanctity(client, world.id, sanctityDamage(data, wave.front, survivors), at);
  await finishWave(client, data, world, wave.id, 'dispersed', at);
  if (sanctity <= 0) await runLost(client, data, world, at, wave.front);
  await notifyWorld(client, { worldId: world.id, type: 'world' });
}

// The horde broke through: the rest of its road shifts by the time it spent
// fighting, and its raids and later intercepts are planned again.
async function marchOn(client: DbClient, data: GameData, world: World, wave: Wave, cell: Hex, at: Date): Promise<void> {
  const path = wave.path ?? [];
  const sinceSpawn = at.getTime() - wave.spawnAt.getTime();
  const step = [...path].reverse().find((s) => s.q === cell.q && s.r === cell.r && s.atMs <= sinceSpawn);
  const delay = step ? Math.max(0, sinceSpawn - step.atMs) : 0;
  const late = holdForQuiet(world, wave.spawnAt, {
    path: path.map((s) => (step && s.atMs > step.atMs ? { ...s, atMs: s.atMs + delay } : s)),
    arrivesAt: new Date((wave.arrivesAt ?? at).getTime() + delay),
  });
  const arrivesAt = late.arrivesAt;
  await resumeMarch(client, wave.id, [...late.path], arrivesAt);
  await cancelPlans(client, world.id, wave.id);
  await scheduleEvent(client, world.id, arrivesAt, 'wave_arrive', { waveId: wave.id });
  await planRaids(client, data, world, wave.id, sinceSpawn);
  await planIntercepts(client, world, wave.id, sinceSpawn + 1);
  await planWaveIce(client, data, world, wave.id, at);
}

// What a fort costs its builder (some clans pay more, some less).
export function fortCost(data: GameData, bonuses: Record<string, number>): Resources {
  const factor = Math.max(0.1, 1 + bonus(bonuses, 'fortCost'));
  return mapResources((kind) => Math.round(data.field.fort.cost[kind] * factor));
}

// Builds a fort (a Camp to begin with) on a hex near the village, paid from its stores.
export async function buildFort(client: DbClient, data: GameData, world: World, villageId: number, cell: Hex, at: Date): Promise<Fort> {
  const rules = data.field.fort;
  const village = await loadVillage(client, villageId);
  const distance = hexDistance(cell, hex(village.q, village.r));
  if (distance === 0 || distance > rules.range) throw new RuleError(`Forts go within ${rules.range} hexes of the village`);
  const terrain = (await terrainOf(client, world.id)).get(`${cell.q},${cell.r}`);
  if (!terrain || terrain === 'holy_city' || data.terrain.terrain[terrain].moveCost === null) throw new RuleError('No fort can stand there');
  const villages = await listVillages(client, world.id);
  if (villages.some((v) => v.q === cell.q && v.r === cell.r)) throw new RuleError('There is a village there');
  // A fort and an outpost may share a hex.
  if (await fortAt(client, world.id, cell.q, cell.r)) throw new RuleError('There is a fort there already');
  if (await campAt(client, world.id, cell.q, cell.r, village.ownerAccountId)) throw new RuleError('A camp stands there; clear it first');
  if ((await siteAt(client, world.id, cell.q, cell.r, village.ownerAccountId))?.status === 'unexplored') throw new RuleError('An ancient site lies there');
  const cost = fortCost(data, village.state.bonuses);
  await saveVillageState(client, village.id, { ...village.state, ledger: spend(village.state.ledger, at, cost) });
  const fort = await insertFort(client, {
    kind: 'fort',
    worldId: world.id,
    ownerAccountId: village.ownerAccountId,
    villageId: village.id,
    q: cell.q,
    r: cell.r,
    completesAt: new Date(at.getTime() + (rules.buildSeconds * 1000) / world.speed),
    plots: startingPlots(),
  });
  const payload: FortPayload = { fortId: fort.id };
  await scheduleEvent(client, world.id, fort.completesAt, 'fort_complete', payload);
  await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
  await notifyWorld(client, { worldId: world.id, type: 'armies' });
  return fort;
}

export const crossingPayload = z.object({ aq: z.number().int(), ar: z.number().int(), bq: z.number().int(), br: z.number().int() });

// Builds a bridge over a river edge near the village, paid from its stores.
export async function buildCrossing(client: DbClient, data: GameData, world: World, villageId: number, a: Hex, b: Hex, at: Date): Promise<StoredRiverEdge> {
  const rules = data.field.bridge;
  const village = await loadVillage(client, villageId);
  const home = hex(village.q, village.r);
  if (Math.min(hexDistance(a, home), hexDistance(b, home)) > rules.range) throw new RuleError(`Bridges go within ${rules.range} hexes of the village`);
  const edge = await riverEdge(client, world.id, a, b);
  if (!edge) throw new RuleError('No river runs there');
  // Old maps had rivers along lake shores; a bridge needs land on both banks.
  const land = await terrainOf(client, world.id);
  if ([a, b].some((end) => WATER.includes(land.get(`${end.q},${end.r}`) ?? ''))) throw new RuleError('A bridge needs land on both banks');
  if (edge.crossing !== 'none') throw new RuleError(edge.crossing === 'standing' ? 'A bridge already stands there' : 'A bridge is being built there');
  await saveVillageState(client, village.id, { ...village.state, ledger: spend(village.state.ledger, at, rules.cost) });
  const completesAt = new Date(at.getTime() + (rules.buildSeconds * 1000) / world.speed);
  await setCrossing(client, world.id, a, b, 'building', village.id, completesAt);
  await scheduleEvent(client, world.id, completesAt, 'crossing_built', { aq: a.q, ar: a.r, bq: b.q, br: b.r });
  await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
  await notifyWorld(client, { worldId: world.id, type: 'world' });
  return (await riverEdge(client, world.id, a, b))!;
}

// Builds a road between two neighbouring hexes near the village, or
// improves the standing road there to its next level.
export async function buildRoad(client: DbClient, data: GameData, world: World, villageId: number, a: Hex, b: Hex, at: Date): Promise<RoadEdge> {
  const rules = data.field.road;
  const village = await loadVillage(client, villageId);
  const home = hex(village.q, village.r);
  if (hexDistance(a, b) !== 1) throw new RuleError('A road joins two neighbouring hexes');
  if (Math.min(hexDistance(a, home), hexDistance(b, home)) > rules.range) {
    // In the zone of influence of a fort the village built, at any distance.
    const forts = await listForts(client, world.id);
    if (!inFortZone(data, forts, village.id, a) && !inFortZone(data, forts, village.id, b)) {
      throw new RuleError(`Roads go within ${rules.range} hexes of the village or in its forts' zones`);
    }
  }
  const land = await terrainOf(client, world.id);
  let pass = false;
  for (const end of [a, b]) {
    const type = land.get(`${end.q},${end.r}`);
    const def = type ? data.terrain.terrain[type] : undefined;
    if (!def || (def.moveCost === null && def.roadMoveCost === undefined)) throw new RuleError('No road can run there');
    if (def.moveCost === null) pass = true;
  }
  if (land.blocked?.has(edgeKey(a, b))) throw new RuleError('A river lies between; build a bridge first');
  const existing = await roadEdge(client, world.id, a, b);
  // Land being flooded (a lake made there) takes no road, nor an edge a
  // river is being dug along (with no bridge, as no road ran there).
  for (const end of [a, b]) {
    const work = await terraformAt(client, world.id, end);
    const into = work ? becomes(data, work.action, land.get(`${end.q},${end.r}`)) : null;
    if (into && !roadsCross(data, into)) throw new RuleError('That land is being flooded');
    if (!existing && work?.toward && !work.bridge && edgeKey(end, work.toward) === edgeKey(a, b)) throw new RuleError('A river is being dug there');
  }
  if (existing?.status === 'building') throw new RuleError('A road is being built there');
  if (existing?.status === 'upgrading') throw new RuleError('That road is being improved');
  if (existing?.status === 'repairing') throw new RuleError('That road is being repaired');
  // A damaged road is repaired (field.json road.damage) before anything else.
  const repair = !!existing?.damaged;
  if (existing && !repair && existing.level >= rules.levels.length) throw new RuleError('That road is as good as it gets');
  const level = repair ? roadRepairCost(data, existing!.level, pass) : roadLevelCost(data, existing ? existing.level + 1 : 1, pass);
  await saveVillageState(client, village.id, { ...village.state, ledger: spend(village.state.ledger, at, level.cost) });
  const completesAt = new Date(at.getTime() + (level.buildSeconds * 1000) / world.speed);
  if (repair) await markRoadRepairing(client, world.id, a, b, village.id, completesAt);
  else if (existing) await markRoadUpgrading(client, world.id, a, b, village.id, completesAt);
  else await insertRoad(client, world.id, a, b, village.id, completesAt);
  await scheduleEvent(client, world.id, completesAt, 'road_built', { aq: a.q, ar: a.r, bq: b.q, br: b.r });
  await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
  await notifyWorld(client, { worldId: world.id, type: 'world' });
  return (await roadEdge(client, world.id, a, b))!;
}

export const fieldHandlers: HandlerRegistry = {
  async road_built({ client, data, world }, event) {
    const { aq, ar, bq, br } = crossingPayload.parse(event.payload);
    const road = await roadEdge(client, world.id, hex(aq, ar), hex(bq, br));
    if (!road || road.status === 'standing' || road.completesAt?.getTime() !== event.dueAt.getTime()) return;
    // Built, improved (a damaged road stays damaged), or repaired.
    await markRoadStanding(client, world.id, road.a, road.b, road.status === 'upgrading' ? road.level + 1 : road.level, road.status === 'upgrading' && road.damaged);
    // Outposts joined to their village by it gather more.
    await relinkOutposts(client, data, world, event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },

  // A bridge stands: from now on, roads (and hordes) may cross there.
  async crossing_built({ client, world }, event) {
    const { aq, ar, bq, br } = crossingPayload.parse(event.payload);
    const edge = await riverEdge(client, world.id, hex(aq, ar), hex(bq, br));
    if (!edge || edge.crossing !== 'building') return;
    await setCrossing(client, world.id, edge.a, edge.b, 'standing', null, null);
    if (edge.builtBy !== null) {
      await tellOwner(client, world, edge.builtBy, (name) => ({
        kind: 'build_done',
        tier: 'digest',
        title: 'A bridge stands near {village}',
        body: 'Roads now cross the river between ({aq}, {ar}) and ({bq}, {br}), for friend and foe alike.',
        vars: { village: name, aq, ar, bq, br },
      }), event.dueAt);
    }
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },

  // A horde comes up to a wall on its road (planBreaches): with anyone
  // standing behind it, a siege there, the wall its outermost ring; with
  // nobody, it tears the wall down and marches on (wall_breach).
  async wall_siege({ client, data, world }, event) {
    const { waveId, q, r } = wallSiegePayload.parse(event.payload);
    const wave = await loadWave(client, waveId);
    if (wave.status !== 'marching' || !wave.path) return;
    const cell = hex(q, r);
    const outer = await wallRingsInto(client, data, world.id, wave.path, cell);
    if (!outer.length) return;
    const end = wave.path.at(-1)!;
    // Its target, a village with troops or the Holy City: the battle there
    // begins at its walls.
    if (hexEquals(end, cell)) {
      if (wave.targetVillageId === null || (await defended(client, data, wave.targetVillageId))) await arrive(client, data, world, wave, event.dueAt, outer);
      return;
    }
    if (await joinHordeBattle(client, data, world, wave, cell, event.dueAt, true)) return;
    await startFieldBattle(client, data, world, wave, cell, event.dueAt, outer);
  },

  async field_intercept({ client, data, world }, event) {
    const payload = interceptPayload.parse(event.payload);
    const wave = await loadWave(client, payload.waveId);
    if (wave.status !== 'marching' || !wave.path?.some((s) => s.q === payload.q && s.r === payload.r && s.atMs === payload.atMs)) return;
    // Another horde already fighting there: it joins that battle.
    if (await joinHordeBattle(client, data, world, wave, hex(payload.q, payload.r), event.dueAt, true)) return;
    await startFieldBattle(client, data, world, wave, hex(payload.q, payload.r), event.dueAt);
  },

  async fort_complete({ client, data, world }, event) {
    const fort = await loadFort(client, fortPayload.parse(event.payload).fortId);
    if (!fort || fort.status !== 'building') return;
    await markFortStanding(client, fort.id);
    await planFortCheck(client, data, world, fort.id, event.dueAt);
    await tell(client, world, fort.ownerAccountId, {
      kind: 'build_done',
      tier: 'digest',
      title: 'Camp at ({q}, {r}) finished',
      body: 'Armies holding it are quartered there; raise its Keep to a Fort for its first wall.',
      vars: { q: fort.q, r: fort.r },
    }, event.dueAt);
    await achieve(client, data, world, fort.ownerAccountId, 'fort_built', event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'armies' });
  },
};
