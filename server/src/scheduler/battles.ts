// Battles on the scheduler: a horde reaching a village starts a battle; each
// battle_round event fights one round, applies losses to the horde and the
// garrison, and either schedules the next round or settles the outcome.
import { hordeCrossing } from './ice.js';
import { spellAt } from '../sim/crossing.js';
import { breachWallRings } from './field.js';
import type { WallRing } from './edgeWalls.js';
import { GATE_RING, gateRingPlots } from '../sim/edgeWalls.js';
import { seasonAt, seasonDefense } from '../sim/seasons.js';
import { SETTLER } from '../sim/expansion.js';
import { addBought } from '../db/worlds.js';
import { achieve } from './achievements.js';
import { createRng } from '../sim/rng.js';
import { againstFront, villageBonuses } from '../sim/clans.js';
import { z } from 'zod';
import type { GameData } from '../data/index.js';
import { insertBattle, loadBattle, recordRound, saveSetup, setDecision, type BattleSetup, type RoundLog } from '../db/battles.js';
import { notifyWorld } from '../db/notify.js';
import { riverKeys } from '../db/rivers.js';
import { cameOverRiver } from '../sim/field.js';
import type { DbClient } from '../db/pool.js';
import { loadVillage, saveVillageState } from '../db/villages.js';
import { loadWave, markBattling, setWaveStrength, type Wave } from '../db/waves.js';
import { angerFront } from './waves.js';
import { finishWave } from './camps.js';
import type { World } from '../db/worlds.js';
import {
  battleOutcome,
  battleRng,
  broken,
  enemyLastStand,
  enemyStats,
  forcePower,
  playerStats,
  raidLoot,
  resolveRound,
  roundMs,
  routLosses,
  subtractUnits,
  total,
  withAfflictions,
} from '../sim/battle.js';
import { amountsAt } from '../sim/resources.js';
import { bonus } from '../sim/research.js';
import type { Stance } from '../data/index.js';
import { breachWalls, completeTraining, joinGarrison, healerChance, hospitalHealed, loseGarrison, plunder, setBesieged } from '../sim/village.js';
import { heroAt, heroWithArmy } from '../db/heroes.js';
import { generalAt, generalWithArmy } from '../db/generals.js';
import { championsFall, championsOf, commandBonuses } from './champions.js';
import { generalBonuses } from '../sim/generals.js';
import { generalAfterBattle } from './generals.js';
import { combine, heroBonuses } from '../sim/heroes.js';
import { tell } from './notices.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { heroAfterBattle } from './heroes.js';
import { hordeStats, leaderAfter } from './leaders.js';
import { afterBattle, armyLosses, planHunger, rallyToBattle, sendHome } from './armies.js';
import { armiesInBattle, saveArmy, type Army } from '../db/armies.js';
import { addUnits } from '../sim/armies.js';
import { fallBack, fieldRound } from './field.js';
import { combatants, withIntel } from '../sim/scouting.js';
import { hordeBeaten, hordeWins, moveOn } from './horde.js';
import { hex } from '../sim/hex.js';
import { ballistaKills, heldBack, hordeFieldEngines, isEngine, overTheWalls, setAside, siegeCut, siegeDamage, siegeWorks, towerLevel, wallFactors, wallIntegrity, wallLevel } from '../sim/walls.js';
import { record } from '../db/telemetry.js';
import { groundOf, roadAt } from './ground.js';
import { commandOf, linesFor, linesLog, withLines } from '../sim/lines.js';

export function personality(data: GameData, wave: Wave) {
  return data.enemies.fronts[wave.front]!.personality;
}

export const battlePayload = z.object({ battleId: z.number().int() });
export type BattlePayload = z.infer<typeof battlePayload>;

export async function startBattle(
  client: DbClient,
  data: GameData,
  world: World,
  wave: Wave,
  villageId: number,
  at: Date,
  // The walls on its edge the horde came up against: a wall line outside
  // the village's own, battered first (scheduler/edgeWalls.ts wallRingsInto).
  outer: readonly WallRing[] = [],
): Promise<void> {
  const village = await loadVillage(client, villageId);
  // Units that finished training by now stand with the garrison; the
  // village's outposts stop producing while the battle lasts.
  const state = setBesieged(data, completeTraining(village.state, at), true, at, world.speed);
  await saveVillageState(client, village.id, state);
  await markBattling(client, wave.id);
  // Walls must be battered down; a horde without the siege to do it in time
  // builds engines first, and the assault waits for them. Meanwhile the
  // archers of both sides shoot (volley rounds).
  const setup: BattleSetup = { home: { initial: addUnits(combatants(data, state.garrison), state.defenders ?? {}) } };
  if (cameOverRiver(wave.path ?? [], { q: village.q, r: village.r }, await riverKeys(client, world.id))) setup.river = true;
  const crossing = await hordeCrossing(client, data, world, wave, at);
  if (crossing) setup.crossing = crossing;
  let composition = wave.composition;
  const firstRound = at.getTime() + roundMs(data);
  const integrity = wallIntegrity(data, state.plots);
  if (outer.length) setup.rings = [...outer];
  const outerIntegrity = outer.reduce((n, r) => n + r.integrity, 0);
  if (integrity > 0 || outerIntegrity > 0) {
    const moat = towerLevel(state.plots, 'ditch');
    if (integrity > 0) setup.wall = { level: wallLevel(state.plots), integrity, max: integrity, ...(moat > 0 ? { moat } : {}) };
    // Engines enough for both wall lines.
    const works = siegeWorks(data, wave.front, composition, integrity + outerIntegrity, integrity > 0 ? state.plots : gateRingPlots(data, outer[0]!.tier ?? 1), world.speed);
    if (works) {
      composition = addUnits(composition, { [works.engine]: works.count });
      setup.siege = { engine: works.engine, count: works.count, readyAt: new Date(at.getTime() + works.setupMs).toISOString() };
      await setWaveStrength(client, wave.id, composition);
    }
  }
  const battle = await insertBattle(client, {
    worldId: world.id,
    waveId: wave.id,
    villageId,
    q: village.q,
    r: village.r,
    setup,
    attackerStance: wave.stance,
    attackerInitial: composition,
    // The garrison and the Garrison's defenders.
    defenderInitial: addUnits(combatants(data, state.garrison), state.defenders ?? {}),
    startedAt: at,
  });
  const payload: BattlePayload = { battleId: battle.id };
  await scheduleEvent(client, world.id, new Date(firstRound), 'battle_round', payload);
  await rallyToBattle(client, data, world, battle, { ...village, state }, at);
  await notifyWorld(client, { worldId: world.id, type: 'village', villageId });
  await notifyWorld(client, { worldId: world.id, type: 'battles' });
  await tell(client, world, village.ownerAccountId, {
    kind: 'under_attack',
    tier: 'push',
    title: '{village} is under attack',
    body: 'A horde of {enemy} is fighting your garrison of {defenders}.',
    vars: { village: village.name, enemy: total(wave.composition), defenders: total(state.garrison) + total(state.defenders ?? {}) },
  }, at);
}

export const battleHandlers: HandlerRegistry = {
  async battle_round({ client, data, world }, event) {
    const battle = await loadBattle(client, battlePayload.parse(event.payload).battleId);
    if (battle.status !== 'ongoing') return;
    if (battle.waveId === null) return;
    if (battle.villageId === null) {
      await fieldRound(client, data, world, battle, event.dueAt);
      return;
    }
    const wave = await loadWave(client, battle.waveId);
    const village = await loadVillage(client, battle.villageId);
    const at = event.dueAt;
    const state = completeTraining(village.state, at);

    const round = battle.round + 1;
    // The hero standing in the village leads its garrison, with the general
    // commanding it.
    const hero = await heroAt(client, village.id);
    const general = await generalAt(client, village.id);
    // The horde's leader drives it on, hardest against a village they hate.
    const led = await hordeStats(client, data, wave, enemyStats(data, wave.front), village.id, world.difficulty);
    const own = againstFront(villageBonuses(data, state), wave.front);
    // The hero commands, else the general (who takes over when the hero falls).
    const bonuses = commandBonuses(data, own, hero, general);
    // The garrison fights alongside armies sent to help; armies joining this
    // round bring their pincer or harassment bonus.
    // Each fights in its own stance; a garrison that broke fights no more.
    const engaged = await armiesInBattle(client, battle.id);
    // Heroes and generals fight in the ranks: the village's with its
    // garrison, each army's with it.
    const armyLeaders = await Promise.all(engaged.map(async (a) => ({
      hero: await heroWithArmy(client, a.id),
      general: await generalWithArmy(client, a.id),
      // Its owner's bonuses, for its champions' strength.
      owned: villageBonuses(data, (await loadVillage(client, a.homeVillageId)).state),
    })));
    const homeBroken = battle.setup.home?.broken === true;
    // Scouts never fight; an army's tell it what it faces (intel).
    const garrison = homeBroken ? {} : combatants(data, state.garrison);
    // The Garrison's defenders fight beside it, in their own stance, and
    // break with it (buildings.json garrison).
    const guard = homeBroken ? {} : { ...(state.defenders ?? {}) };
    const forces = [garrison, guard, ...engaged.map((a) => combatants(data, a.units))];
    const joining = engaged.filter((a) => a.joinsRound === round);
    const surge = 1 + joining.reduce((sum, a) => sum + a.joinBonus, 0);
    const baseStats = playerStats(data, bonuses, true);
    // While the walls stand they toughen the garrison, its archers shoot
    // from them and its towers with them; ballistae smash engines before
    // the horde closes, and its fighters can't come to grips but where
    // climbers carry them over.
    const rng = battleRng(world.seed, battle.id, round);
    const wall = battle.setup.wall;
    // Two wall lines: the walls on the edge the horde came over first, then
    // the village's own. Once the defenders have charged out, neither plays
    // a part.
    const rings = battle.setup.rings ?? [];
    const outerIndex = battle.setup.sally ? -1 : rings.findIndex((r) => r.integrity > 0);
    const outerRing = outerIndex >= 0 ? rings[outerIndex] : undefined;
    const standing = !battle.setup.sally && (!!outerRing || (!!wall && wall.integrity > 0));
    // The line the horde is at: an edge wall has no towers.
    const linePlots = outerRing ? gateRingPlots(data, outerRing.tier ?? 1) : state.plots;
    // While the horde still builds its engines before standing walls, only
    // the archers of both sides shoot: a volley round. An army reaching the
    // village then falls on the horde's back with all it has.
    const volley = standing && !!battle.setup.siege && at.getTime() < Date.parse(battle.setup.siege.readyAt);
    const smashed = standing && !volley ? ballistaKills(data, wave.front, wave.composition, linePlots, rng) : {};
    const assault = subtractUnits(wave.composition, smashed);
    // Short of battering, a horde whose front builds engines builds rough
    // ones in its first round at the walls; their crews stand aside after
    // (walls.json fieldEngines).
    const engined = standing && !volley ? battle.setup.fieldEngines ?? hordeFieldEngines(data, wave.front, assault, (outerRing ?? wall)!.integrity, linePlots, round) : undefined;
    const building = !!engined && engined.round === round && engined.count > 0;
    const aside = engined && engined.count > 0 ? engined.count * (building ? data.walls.fieldEngines.builders : data.walls.fieldEngines.crew) : 0;
    const fighting = setAside(assault, aside, (unit) => isEngine(data, wave.front, unit)).fighting;
    const defenders = forces.reduce<Record<string, number>>((sum, f) => addUnits(sum, f), {});
    const archers = Object.entries(defenders).reduce((sum, [unit, n]) => sum + (data.units.units[unit]?.family === 'archers' ? n : 0), 0);
    const over = standing && !volley ? overTheWalls(data, wave.front, assault, linePlots) : 0;
    const walls = standing ? wallFactors(data, linePlots, archers, over) : { defense: 1, attack: 1, archers: 1 };
    const held = volley ? 0 : standing ? heldBack(data, over) : 1;
    // A horde that came over a river into the fight strikes weaker.
    const river = battle.setup.river ? data.field.river.attackerFactor : 1;
    // Fresh off a temporary bridge or out of a lake (sim/crossing.ts).
    const weak = 1 - spellAt(battle.setup.crossing, event.dueAt);
    const defenderStats = (unit: string) => {
      const base = baseStats(unit);
      const shooting = base.family === 'archers' ? walls.archers : 1;
      return { ...base, attack: base.attack * surge * walls.attack * shooting, defense: base.defense * walls.defense };
    };
    // In a volley round those behind the walls only shoot.
    const shotStats = (unit: string) => {
      const stats = defenderStats(unit);
      return stats.family === 'archers' ? stats : { ...stats, attack: 0 };
    };
    const homeStats = volley ? shotStats : defenderStats;
    // The Drill Yard: those defending their own village strike harder; the
    // Armory: the Garrison's defenders turn more aside.
    const drill = 1 + bonus(own, 'garrison.attack');
    const armor = 1 + bonus(own, 'garrison.defense');
    const drilled = (unit: string) => {
      const stats = homeStats(unit);
      return { ...stats, attack: stats.attack * drill };
    };
    const guardStats = (unit: string) => {
      const stats = drilled(unit);
      return { ...stats, defense: stats.defense * armor };
    };
    const hordeFighting = (unit: string) => {
      const base = led.stats(unit);
      return { ...base, attack: base.attack * river * weak * (base.family === 'archers' ? 1 : held), defense: base.defense * weak };
    };
    const result = resolveRound(
      data,
      {
        units: fighting,
        stance: battle.attackerStance,
        stats: hordeFighting,
        home: false,
      },
      {
        units: defenders,
        stance: state.stance,
        stats: homeStats,
        home: true,
        groups: [
          { units: garrison, stance: state.stance, stats: drilled, champions: homeBroken || volley ? [] : championsOf(data, hero, general, own) },
          { units: guard, stance: data.buildings.garrison.stance as Stance, stats: guardStats, champions: [] },
          ...engaged.map((a, i) => ({
            units: combatants(data, a.units),
            stance: a.stance,
            stats: withIntel(data, a.units, volley && a.joinsRound !== round ? shotStats : defenderStats),
            champions: volley && a.joinsRound !== round ? [] : championsOf(data, armyLeaders[i]!.hero, armyLeaders[i]!.general, armyLeaders[i]!.owned),
          })),
        ],
      },
      rng,
      battle.setup.afflictions,
      await groundOf(client, data, world.id, { q: village.q, r: village.r }),
      // In lines; nobody maneuvers while the walls stand.
      linesFor(
        {
          attacker: commandOf(data, [], false, led.level),
          defender: commandOf(data, [{ hero, general }, ...armyLeaders], await roadAt(client, world.id, { q: village.q, r: village.r })),
          still: standing,
        },
        round,
        battle.setup.lines,
      ),
      seasonDefense(data, seasonAt(data, world, at).season),
    );
    let attackerLosses = addUnits(result.attackerLosses, smashed);
    let attackerNow = subtractUnits(wave.composition, attackerLosses);
    // The horde batters the walls with what came at them this round.
    let wallLeft: number | undefined;
    // Burning and poison carry into the next round, and so do the lines.
    let setup: BattleSetup = withLines(withAfflictions(battle.setup, result.afflictions), result.lines);
    if (engined && !battle.setup.fieldEngines) setup = { ...setup, fieldEngines: engined };
    if (standing && !volley) {
      // The outer wall first, then the village's own.
      const line = outerRing ?? wall;
      if (line) {
        const rough = engined && !building ? engined.count * data.walls.fieldEngines.siege * (1 - siegeCut(data, linePlots)) : 0;
        const left = Math.max(0, Math.round(line.integrity - siegeDamage(data, wave.front, assault, linePlots) - rough));
        wallLeft = left;
        setup = outerRing ? { ...setup, rings: rings.map((r, i) => (i === outerIndex ? { ...r, integrity: left } : r)) } : { ...setup, wall: { ...wall!, integrity: left } };
      }
    }
    // Volleys don't count against the battle's length.
    const volleys = (battle.setup.volleys ?? 0) + (volley ? 1 : 0);
    if (volley) setup = { ...setup, volleys };
    const shares = result.defenderGroupLosses!;
    // Champions struck down fall: a hero wounded (an army's carried home),
    // a general dead; the general takes command from a fallen hero.
    const fell = { kills: 0, battleId: battle.id, at };
    await championsFall(client, data, world, result.defenderFallen[0] ?? [], { hero, general, homeVillageId: null }, fell);
    for (const [i, army] of engaged.entries()) {
      await championsFall(client, data, world, result.defenderFallen[i + 2] ?? [], { ...armyLeaders[i]!, homeVillageId: army.homeVillageId }, fell);
    }
    // The Garrison's defenders who fell muster back in time.
    const guardNow = subtractUnits(guard, shares[1]!);
    let villageState = loseGarrison(data, homeBroken ? state : { ...state, defenders: guardNow }, shares[0]!, at, world.speed);
    // Settlers who fall make the next ones cheaper again (units.json costStep).
    if ((shares[0]![SETTLER] ?? 0) > 0 && village.ownerAccountId !== null) await addBought(client, world.id, village.ownerAccountId, SETTLER, -shares[0]![SETTLER]!);
    let defenderLosses: Record<string, number> = addUnits(shares[0]!, shares[1]!);
    let armies: Army[] = [];
    for (const [i, army] of engaged.entries()) {
      let losses = shares[i + 2]!;
      // Harassers strike and ride off before the horde can close.
      if (army.orders === 'harass' && army.joinsRound === round) {
        losses = Object.fromEntries(Object.entries(losses).map(([u, n]) => [u, Math.floor(n * data.armies.harass.lossFactor)]));
      }
      defenderLosses = addUnits(defenderLosses, losses);
      armies.push(await armyLosses(client, data, world, army, losses, at));
    }
    const leaving = (a: Army) => a.orders === 'harass' && a.joinsRound === round;
    // The village's own: its garrison and the Garrison's defenders.
    const garrisonNow = homeBroken ? {} : addUnits(combatants(data, villageState.garrison), guardNow);
    const defendersNow = armies
      .filter((a) => !leaving(a))
      .reduce<Record<string, number>>((sum, a) => addUnits(sum, combatants(data, a.units)), { ...garrisonNow });
    await setWaveStrength(client, wave.id, attackerNow);
    // Every harassing strike makes the horde's front hate the more.
    // (Each striker's own aggro grows by its strike.)
    for (const striker of joining.filter((a) => a.orders === 'harass')) await angerFront(client, data, world, wave.front, data.horde.hatred.perHarass, at, striker.ownerAccountId);

    const judged = battleOutcome(data, {
      round: round - volleys,
      attackerStance: battle.attackerStance,
      attackerInitial: battle.attackerInitial,
      attackerNow,
      defenderStance: state.stance,
      defenderInitial: battle.defenderInitial,
      defenderNow: defendersNow,
      attackerNerve: personality(data, wave).nerve * (1 + led.nerve),
      attackerLastStand: enemyLastStand(data, wave.front, wave.hatred),
      defenderGroups: [
        { stance: state.stance, lastStand: state.lastStand ?? false, initial: battle.setup.home?.initial ?? battle.defenderInitial, now: garrisonNow },
        ...armies.filter((a) => !leaving(a)).map((a) => ({ stance: a.stance, lastStand: a.lastStand, initial: combatants(data, a.engagedUnits ?? a.units), now: combatants(data, a.units) })),
      ],
    });
    // Arrows alone don't take walls: while the horde still builds its
    // engines it can be beaten, but the village doesn't fall.
    const outcome = volley && judged === 'raided' ? 'ongoing' : judged;
    // While the fight goes on, an army that broke falls back home beaten,
    // and a garrison that broke fights no more.
    const breaks = (a: Army) =>
      outcome === 'ongoing' && !leaving(a) && total(combatants(data, a.units)) > 0 && broken(data, a.stance, combatants(data, a.engagedUnits ?? a.units), combatants(data, a.units), 1, a.lastStand);
    // Scouts left without fighters ride home.
    const spent = (a: Army) => total(a.units) > 0 && total(combatants(data, a.units)) === 0;
    // Once the walls have fallen (battered down, not spared by a sally), a
    // side that breaks is run down as it flees (battle.json rout): an army
    // as it breaks (or still standing when the village fell), the horde
    // when it does. The garrison is at home: it stays.
    const wallsDown = !standing && !battle.setup.sally && (!!wall || (battle.setup.rings?.length ?? 0) > 0);
    const fleeing = new Set(armies.filter((a) => wallsDown && !leaving(a) && total(combatants(data, a.units)) > 0 && (breaks(a) || outcome === 'raided')).map((a) => a.id));
    let rout: RoundLog['rout'];
    if (fleeing.size) {
      const pursuer = forcePower(attackerNow, hordeFighting);
      let lostAll: Record<string, number> = {};
      const routed: Army[] = [];
      for (const a of armies) {
        const fighting = combatants(data, a.units);
        const lost = fleeing.has(a.id) ? routLosses(data, fighting, forcePower(fighting, defenderStats), pursuer) : {};
        lostAll = addUnits(lostAll, lost);
        routed.push(total(lost) ? await armyLosses(client, data, world, a, lost, at) : a);
      }
      armies = routed;
      rout = { side: 'defender', lost: lostAll };
    }
    if (
      wallsDown && outcome === 'defended' && total(attackerNow) > 0 &&
      broken(data, battle.attackerStance, battle.attackerInitial, attackerNow, personality(data, wave).nerve * (1 + led.nerve), enemyLastStand(data, wave.front, wave.hatred))
    ) {
      const lost = routLosses(data, attackerNow, forcePower(attackerNow, hordeFighting), forcePower(defendersNow, defenderStats));
      attackerLosses = addUnits(attackerLosses, lost);
      attackerNow = subtractUnits(attackerNow, lost);
      await setWaveStrength(client, wave.id, attackerNow);
      rout = { side: 'attacker', lost };
    }
    const homeBroke = outcome === 'ongoing' && !homeBroken && total(garrisonNow) > 0 && broken(data, state.stance, battle.setup.home?.initial ?? battle.defenderInitial, garrisonNow, 1, state.lastStand ?? false);
    if (homeBroke) setup = { ...setup, home: { initial: battle.setup.home?.initial ?? battle.defenderInitial, broken: true } };
    if (setup !== battle.setup) await saveSetup(client, battle.id, setup);
    const log: RoundLog = {
      round,
      at: at.toISOString(),
      attackerLosses,
      defenderLosses,
      attackerLeft: total(attackerNow),
      defenderLeft: total(defendersNow),
      ...(joining.length
        ? {
            joined: joining.map((a) => ({ armyId: a.id, villageId: a.homeVillageId, orders: a.orders, units: combatants(data, a.units), bonus: a.joinBonus, stance: a.stance, ...(standing && a.orders !== 'harass' && a.joinBonus > 0 ? { hammer: true } : {}) })),
          }
        : {}),
      ...(armies.some(breaks) ? { broke: armies.filter(breaks).map((a) => ({ armyId: a.id, villageId: a.homeVillageId, stance: a.stance, units: combatants(data, a.units) })) } : {}),
      ...(homeBroke ? { homeBroke: true } : {}),
      ...(wallLeft !== undefined ? { wallLeft, breach: wallLeft === 0, ...(outerRing ? { ring: GATE_RING } : {}) } : {}),
      ...(aside > 0 ? { engines: { built: building ? engined!.count : 0, aside } } : {}),
      ...(volley ? { volley: true } : {}),
      ...(battle.setup.sally && !battle.rounds.some((r) => r.sally) ? { sally: true } : {}),
      ...(total(smashed) ? { smashed } : {}),
      ...(over > 0 ? { over: Math.round(over * 100) / 100 } : {}),
      ...(rout ? { rout } : {}),
      ...(engaged.length ? { garrisonLosses: shares[0]! } : {}),
      ...linesLog(result.lines),
    };
    // Armies after the round: harassers ride home; when the battle is over,
    // support stays on guard (unless told to come home once done),
    // armies that answered it go back where they stood, and other
    // reinforcements go home.
    const kills = total(battle.attackerInitial) - total(attackerNow);
    for (const army of armies) {
      if (breaks(army) || fleeing.has(army.id)) await fallBack(client, data, world, army, { kills, battleId: battle.id, at, rout: fleeing.has(army.id) });
      else if (leaving(army) || spent(army) || (outcome !== 'ongoing' && (army.orders !== 'support' || army.returnHome))) await afterBattle(client, data, world, army, at);
      else if (outcome !== 'ongoing') {
        if (total(army.units)) await planHunger(client, data, world, { ...army, status: 'stationed', battleId: null, joinsRound: null, joinBonus: 0 }, at);
        else await saveArmy(client, { ...army, status: 'done' });
      } else await saveArmy(client, total(army.units) ? army : { ...army, status: 'done' });
    }
    if (engaged.length) await notifyWorld(client, { worldId: world.id, type: 'armies' });

    let razed = false;
    if (outcome === 'ongoing') {
      await recordRound(client, battle.id, log, null);
      const payload: BattlePayload = { battleId: battle.id };
      await scheduleEvent(client, world.id, new Date(at.getTime() + roundMs(data)), 'battle_round', payload);
    } else if (outcome === 'raided') {
      // The horde decides: carry off what it can and move on, or stay and
      // burn the village to the ground (horde.ts).
      const decision = await hordeWins(client, data, world, wave, village, attackerNow, at);
      razed = decision.choice === 'raze';
      await setDecision(client, battle.id, decision);
      if (decision.choice === 'raid') {
        const loot = raidLoot(data, amountsAt(villageState.ledger, at), battle.attackerInitial, attackerNow, bonuses, personality(data, wave).lootFactor * (1 + led.loot));
        // A raid, like a raze, burns whatever was being built.
        const lostBuilds = villageState.queue.length;
        villageState = { ...plunder(villageState, loot, at), queue: [] };
        villageState = setBesieged(data, villageState, false, at, world.speed);
        await recordRound(client, battle.id, log, { status: 'raided', at, loot });
        await tell(client, world, village.ownerAccountId, {
          kind: 'battle_result',
          tier: 'digest',
          title: '{village} was raided',
          body: lostBuilds
            ? `The horde carried off {loot} resources after {rounds} rounds. The work on {buildings} building${lostBuilds === 1 ? '' : 's'} was lost.`
            : 'The horde carried off {loot} resources after {rounds} rounds.',
          vars: { village: village.name, loot: total(loot), rounds: round, buildings: lostBuilds },
        }, at);
      } else {
        await recordRound(client, battle.id, log, { status: 'raided', at, loot: null });
        await tell(client, world, village.ownerAccountId, {
          kind: 'razing',
          tier: 'push',
          title: '{village} is being razed',
          body: 'The horde broke the defenders after {rounds} rounds and is burning the village.',
          vars: { village: village.name, rounds: round },
        }, at);
      }
    } else {
      villageState = setBesieged(data, villageState, false, at, world.speed);
      // The hospital puts some of the garrison's fallen back on their feet.
      const fallen = [...battle.rounds, log].reduce<Record<string, number>>((sum, r) => addUnits(sum, r.garrisonLosses ?? r.defenderLosses), {});
      // Shamans in the garrison tend them too.
      const shamans = healerChance(data, villageState.garrison);
      const healed = hospitalHealed(villageBonuses(data, villageState), fallen, createRng((world.seed ^ Math.imul(battle.id + 1, 0x2545f491) ^ 0x4b) >>> 0), shamans);
      if (total(healed) > 0) {
        log.healed = healed;
        villageState = joinGarrison(data, villageState, healed, at, world.speed);
        // Settlers back on their feet count again.
        if ((healed[SETTLER] ?? 0) > 0 && village.ownerAccountId !== null) await addBought(client, world.id, village.ownerAccountId, SETTLER, healed[SETTLER]!);
      }
      await recordRound(client, battle.id, log, { status: 'defended', at, loot: null });
      await achieve(client, data, world, village.ownerAccountId, 'first_defense', at);
      await hordeBeaten(client, data, world, hex(village.q, village.r), total(battle.attackerInitial) - total(attackerNow));
      await tell(client, world, village.ownerAccountId, {
        kind: 'battle_result',
        tier: 'digest',
        title: '{village} held',
        body: total(healed) > 0 ? 'The horde was beaten after {rounds} rounds; the hospital and shamans saved {healed} of the fallen.' : 'The horde was beaten after {rounds} rounds.',
        vars: { village: village.name, rounds: round, healed: total(healed) },
      }, at);
      await finishWave(client, data, world, wave.id, 'defeated', at, village.ownerAccountId);
    }

    // A breach knocks the village's walls down a level, an edge wall a tier.
    if (outcome !== 'ongoing' && wall && (setup.wall?.integrity ?? wall.integrity) === 0) villageState = breachWalls(data, villageState);
    if (outcome !== 'ongoing') await breachWallRings(client, world.id, setup.rings ?? []);
    await saveVillageState(client, village.id, villageState);
    if (outcome !== 'ongoing') {
      await record(client, world.id, 'wave_result', {
        wave: wave.index,
        front: wave.front,
        threat: wave.threat,
        where: 'village',
        outcome: outcome === 'defended' ? 'held' : razed ? 'razed' : 'raided',
        rounds: round,
        horde: total(battle.attackerInitial),
        defenders: total(battle.defenderInitial),
        walls: battle.setup.wall?.level ?? 0,
      }, at);
      const kills = total(defenderLosses) + battle.rounds.reduce((n, r) => n + total(r.defenderLosses), 0);
      await leaderAfter(client, data, world, wave, { hordeWon: outcome === 'raided', razed, kills, wiped: total(attackerNow) === 0, villageId: village.id }, at);
    }
    // A raiding horde moves on once the village is saved.
    if (outcome === 'raided' && (await loadWave(client, wave.id)).status === 'battling') {
      await moveOn(client, data, world, wave.id, hex(village.q, village.r), at);
    }
    const homeFallen = result.defenderFallen[0] ?? [];
    if (hero && outcome !== 'ongoing' && !homeFallen.includes('hero')) {
      const kills = total(battle.attackerInitial) - total(attackerNow);
      await heroAfterBattle(client, data, world, hero, { kills, won: outcome !== 'raided', battleId: battle.id, at });
    }
    if (general && outcome !== 'ongoing' && !homeFallen.includes('general')) {
      const kills = total(battle.attackerInitial) - total(attackerNow);
      await generalAfterBattle(client, data, world, general, { kills, won: outcome !== 'raided', at });
    }
    await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
    await notifyWorld(client, { worldId: world.id, type: 'battles' });
    if (outcome !== 'ongoing') await notifyWorld(client, { worldId: world.id, type: 'waves' });
  },
};
