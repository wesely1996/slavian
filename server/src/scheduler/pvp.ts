import { armyEnginesNeeded, fieldEngineCount } from '../sim/walls.js';
import type { Stance } from '../data/index.js';
// Player against player (armies.json pvp, sim/pvp.ts): an army sent to
// attack another player's village arrives and fights at once. Won, it
// plunders the stores or razes the village; then it comes home.
import { bonus } from '../sim/research.js';
import type { Front } from '../sim/mapgen.js';
import { seasonAt, seasonDefense } from '../sim/seasons.js';
import type { GameData } from '../data/index.js';
import { armiesAt, type Army } from '../db/armies.js';
import { insertBattle, recordRound, type RoundLog } from '../db/battles.js';
import { generalAt, generalWithArmy } from '../db/generals.js';
import { heroAt, heroWithArmy } from '../db/heroes.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { listVillages, loadVillage, saveVillageState } from '../db/villages.js';
import { listMembers, setNotoriety, type World } from '../db/worlds.js';
import { z } from 'zod';
import { hordeLure } from '../sim/notoriety.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { refreshBonuses } from './research.js';
import { addUnits } from '../sim/armies.js';
import { playerStats, total, type UnitStats } from '../sim/battle.js';
import { villageBonuses } from '../sim/clans.js';
import { protectedUntil, pvpAssault, pvpLoot, type PvpForce } from '../sim/pvp.js';
import { amountsAt, mapResources } from '../sim/resources.js';
import { combatants, withIntel } from '../sim/scouting.js';
import { completeTraining, loseGarrison, plunder } from '../sim/village.js';
import { wallFactors, wallIntegrity } from '../sim/walls.js';
import { armyLosses, sendHome } from './armies.js';
import { championsFall, championsOf, commandBonuses } from './champions.js';
import { ruinVillage } from './horde.js';
import { groundOf, roadAt } from './ground.js';
import { tell } from './notices.js';
import { commandOf } from '../sim/lines.js';

export async function attackVillage(client: DbClient, data: GameData, world: World, army: Army, at: Date): Promise<void> {
  const target = army.targetVillageId !== null ? await loadVillage(client, army.targetVillageId).catch(() => null) : null;
  const attacker = (await listMembers(client, world.id)).find((m) => m.accountId === army.ownerAccountId)?.displayName ?? '?';
  // Nothing to attack any more (or not now): it comes home.
  const until = target ? protectedUntil(data, world, target.foundedAt) : null;
  if (!world.pvp || !target || target.ruin || target.ownerAccountId === null || target.ownerAccountId === army.ownerAccountId || (until && at < until)) {
    await sendHome(client, world, army, at, data);
    return;
  }
  const state = completeTraining(target.state, at);
  // The attackers: the army, led by its hero (else its general).
  const home = await loadVillage(client, army.homeVillageId);
  const hero = await heroWithArmy(client, army.id);
  const general = await generalWithArmy(client, army.id);
  const owned = villageBonuses(data, home.state);
  const attackers = combatants(data, army.units);
  const attackerForce: PvpForce = {
    units: attackers,
    stance: army.stance,
    lastStand: army.lastStand,
    stats: withIntel(data, army.units, playerStats(data, commandBonuses(data, owned, hero, general), false)),
    champions: championsOf(data, hero, general, owned),
  };
  // The defenders, behind the walls while they stand; each battering ram
  // takes its share of them off.
  const breach = Object.entries(attackers).reduce((n, [unit, count]) => n + (data.units.units[unit]?.breach ?? 0) * count, 0);
  const walled = wallIntegrity(data, state.plots) > 0;
  const standing = walled ? Math.max(0, 1 - breach) : 0;
  // Short of rams, the attackers build rough engines at the walls
  // (walls.json fieldEngines); recruited engines need no crew.
  const fighters = Object.entries(attackers).reduce((n, [unit, count]) => n + ((data.units.units[unit]?.attack ?? 0) > 0 && !data.units.units[unit]?.engine ? count : 0), 0);
  const engines = walled ? fieldEngineCount(data, fighters, armyEnginesNeeded(data, breach)) : 0;
  const standingAfter = walled ? Math.max(0, 1 - breach - engines * data.walls.fieldEngines.breach) : 0;
  const stationed = await armiesAt(client, target.id, ['stationed']);
  const guard = { ...(state.defenders ?? {}) };
  const defenders = stationed.reduce((sum, a) => addUnits(sum, combatants(data, a.units)), addUnits(combatants(data, state.garrison), guard));
  const archers = Object.entries(defenders).reduce((n, [unit, count]) => n + (data.units.units[unit]?.family === 'archers' ? count : 0), 0);
  const full = wallFactors(data, state.plots, archers, 0);
  const wallsAt = (share: number) => ({ defense: 1 + (full.defense - 1) * share, attack: 1 + (full.attack - 1) * share, archers: 1 + (full.archers - 1) * share });
  const walls = wallsAt(standing);
  const behindWalls = (stats: (unit: string) => UnitStats, w = walls) => (unit: string): UnitStats => {
    const base = stats(unit);
    return { ...base, attack: base.attack * w.attack * (base.family === 'archers' ? w.archers : 1), defense: base.defense * w.defense };
  };
  // The same defenders once the engines work, force by force.
  const unwalled: ((unit: string) => UnitStats)[] = [];
  const sheltered = (stats: (unit: string) => UnitStats): ((unit: string) => UnitStats) => {
    unwalled.push(behindWalls(stats, wallsAt(standingAfter)));
    return behindWalls(stats);
  };
  const villageHero = await heroAt(client, target.id);
  const villageGeneral = await generalAt(client, target.id);
  const own = villageBonuses(data, state);
  const forces: PvpForce[] = [
    {
      units: combatants(data, state.garrison),
      stance: state.stance,
      lastStand: state.lastStand ?? false,
      stats: sheltered(playerStats(data, commandBonuses(data, own, villageHero, villageGeneral), true)),
      champions: championsOf(data, villageHero, villageGeneral, own),
    },
    // The Garrison's defenders, in their own stance, with the Drill Yard and
    // the Armory (buildings.json garrison).
    {
      units: guard,
      stance: data.buildings.garrison.stance as Stance,
      lastStand: state.lastStand ?? false,
      stats: sheltered((unit) => {
        const base = playerStats(data, own, true)(unit);
        return { ...base, attack: base.attack * (1 + bonus(own, 'garrison.attack')), defense: base.defense * (1 + bonus(own, 'garrison.defense')) };
      }),
      champions: [],
    },
  ];
  const leaders = [];
  for (const a of stationed) {
    const theirs = villageBonuses(data, (await loadVillage(client, a.homeVillageId)).state);
    const aHero = await heroWithArmy(client, a.id);
    const aGeneral = await generalWithArmy(client, a.id);
    leaders.push({ hero: aHero, general: aGeneral });
    forces.push({
      units: combatants(data, a.units),
      stance: a.stance,
      lastStand: a.lastStand,
      stats: sheltered(withIntel(data, a.units, playerStats(data, commandBonuses(data, theirs, aHero, aGeneral), true))),
      champions: championsOf(data, aHero, aGeneral, theirs),
    });
  }
  const result = pvpAssault(data, {
    attacker: attackerForce,
    statsWithoutHero: withIntel(data, army.units, playerStats(data, commandBonuses(data, owned, null, general), false)),
    defenders: forces,
    seed: world.seed,
    season: seasonDefense(data, seasonAt(data, world, at).season),
    id: army.id,
    ...(engines > 0 ? { siege: { engines, builders: engines * data.walls.fieldEngines.builders, crew: engines * data.walls.fieldEngines.crew, after: unwalled } } : {}),
    ground: await groundOf(client, data, world.id, { q: target.q, r: target.r }),
    // In lines; nobody maneuvers at standing walls.
    lines: {
      attacker: commandOf(data, [{ hero, general }]),
      defender: commandOf(data, [{ hero: villageHero, general: villageGeneral }, ...leaders],
        await roadAt(client, world.id, { q: target.q, r: target.r }),
      ),
      still: standing > 0,
    },
  });
  const battle = await insertBattle(client, {
    worldId: world.id,
    waveId: null,
    villageId: target.id,
    q: target.q,
    r: target.r,
    setup: { pvp: { attackerAccountId: army.ownerAccountId, armyId: army.id, raze: army.orders === 'raze' } },
    attackerStance: army.stance,
    attackerInitial: attackers,
    defenderInitial: defenders,
    startedAt: at,
  });
  // Losses: the attackers, the garrison, each army standing there.
  const lost = (before: Record<string, number>, after: Record<string, number>) =>
    Object.fromEntries(Object.entries(before).filter(([unit, n]) => n - (after[unit] ?? 0) > 0).map(([unit, n]) => [unit, n - (after[unit] ?? 0)]));
  const kills = total(defenders) - result.defendersNow.reduce((n, d) => n + total(d), 0);
  const fell = { kills, battleId: battle.id, at };
  await championsFall(client, data, world, result.attackerFallen, { hero, general, homeVillageId: army.homeVillageId }, fell);
  await championsFall(client, data, world, result.defenderFallen[0] ?? [], { hero: villageHero, general: villageGeneral, homeVillageId: null }, fell);
  let after = await armyLosses(client, data, world, army, lost(attackers, result.attackerNow), at);
  let villageState = loseGarrison(data, { ...state, defenders: result.defendersNow[1]! }, lost(forces[0]!.units, result.defendersNow[0]!), at, world.speed);
  for (const [i, a] of stationed.entries()) {
    await championsFall(client, data, world, result.defenderFallen[i + 2] ?? [], { ...leaders[i]!, homeVillageId: a.homeVillageId }, fell);
    const beaten = await armyLosses(client, data, world, a, lost(forces[i + 2]!.units, result.defendersNow[i + 2]!), at);
    // Beaten, the armies standing there fall back home.
    if (result.won) await sendHome(client, world, beaten, at, data);
  }
  const raze = result.won && army.orders === 'raze' && !target.refuge;
  let loot: Record<string, number> | null = null;
  if (result.won && !raze) {
    const carry = Object.entries(after.units).reduce((n, [unit, count]) => n + (data.units.units[unit]?.carry ?? 0) * count, 0);
    const stores = amountsAt(villageState.ledger, at);
    loot = pvpLoot(data, stores, carry);
    villageState = plunder(villageState, mapResources((kind) => loot![kind] ?? 0), at);
    after = { ...after, loot: mapResources((kind) => (after.loot?.[kind] ?? 0) + (loot![kind] ?? 0)) };
  }
  await saveVillageState(client, target.id, villageState);
  for (const [i, round] of result.rounds.entries()) {
    const log: RoundLog = { ...round, at: at.toISOString() };
    const last = i === result.rounds.length - 1;
    await recordRound(client, battle.id, log, last ? { status: result.won ? 'raided' : 'defended', at, loot: loot ? mapResources((kind) => loot![kind] ?? 0) : null } : null);
  }
  if (raze) await ruinVillage(client, data, world, { ...target, state: villageState }, at);
  await sendHome(client, world, after, at, data);
  const taken = loot ? Object.values(loot).reduce((n, v) => n + v, 0) : 0;
  await tell(client, world, target.ownerAccountId, {
    kind: result.won ? 'razed' : 'battle_result',
    tier: 'push',
    title: !result.won ? '{village} held against {player}' : raze ? '{village} was razed by {player}' : '{village} was plundered by {player}',
    body: !result.won
      ? "{player}'s army of {attackers} was beaten off; {kills} of them fell."
      : raze
        ? "{player}'s army broke the defenders and burned the village."
        : "{player}'s army broke the defenders and carried off {loot} resources.",
    vars: { village: target.name, player: attacker, attackers: total(attackers), kills: total(attackers) - total(result.attackerNow), loot: taken },
  }, at);
  await tell(client, world, army.ownerAccountId, {
    kind: 'battle_result',
    tier: 'push',
    title: !result.won ? 'Your army was beaten at {village}' : raze ? 'Your army razed {village}' : 'Your army plundered {village}',
    body: !result.won ? '{kills} of the defenders fell; the rest held.' : raze ? 'The village lies in ruins.' : 'It carries home {loot} resources.',
    vars: { village: target.name, kills, loot: taken },
  }, at);
  await notifyWorld(client, { worldId: world.id, type: 'village', villageId: target.id });
  await notifyWorld(client, { worldId: world.id, type: 'battles' });
  // Attacking another player makes the attacker notorious, won or lost.
  if (army.ownerAccountId !== null) {
    const n = data.armies.pvp.notoriety;
    await raiseNotoriety(client, data, world, army.ownerAccountId, army.orders === 'raze' ? n.perRaze : n.perAttack, at);
  }
}

const notorietyPayload = z.object({ accountId: z.number().int() });

function decayMs(data: GameData, world: World): number {
  return Math.round((data.armies.pvp.notoriety.decayHours * 3_600_000) / world.speed);
}

// A player's notoriety grows by `by` (armies.json pvp.notoriety): their
// Markets give less, merchants are refused, hordes seek out their villages.
// Everyone hears of it; it fades by 1 every decayHours.
export async function raiseNotoriety(client: DbClient, data: GameData, world: World, accountId: number, by: number, at: Date): Promise<void> {
  if (by <= 0) return;
  const members = await listMembers(client, world.id);
  const member = members.find((m) => m.accountId === accountId);
  if (!member) return;
  const notoriety = member.notoriety + by;
  await setNotoriety(client, world.id, accountId, notoriety);
  if (member.notoriety <= 0) await scheduleEvent(client, world.id, new Date(at.getTime() + decayMs(data, world)), 'notoriety_decay', { accountId });
  await refreshBonuses(client, data, world, [accountId], at);
  const n = data.armies.pvp.notoriety;
  await tell(client, world, accountId, {
    kind: 'notoriety',
    tier: 'digest',
    title: 'Your notoriety grows to {notoriety}',
    body: 'Attacking other players makes you notorious. Your Markets give {market}% less; from {refused}, other players won\'t trade with your merchants; hordes seek out your villages the more. It fades by 1 every {hours} game hours.',
    vars: { notoriety, market: Math.round(Math.min(n.marketMax, n.marketPerPoint * notoriety) * 100), refused: n.merchantsRefusedAt, hours: n.decayHours },
  }, at);
  for (const other of members) {
    if (other.accountId === accountId) continue;
    await tell(client, world, other.accountId, {
      kind: 'notoriety',
      tier: 'digest',
      title: "{player}'s notoriety grows to {notoriety}",
      body: 'Hordes seek out their villages the more, and the Markets deal with them less kindly.',
      vars: { player: member.displayName, notoriety },
    }, at);
  }
  await notifyWorld(client, { worldId: world.id, type: 'world' });
}

// What a horde choosing a target makes of each village (road cost off): the
// notoriety of its owner (PvP worlds).
export async function notorietyLure(client: DbClient, data: GameData, world: World): Promise<Map<number, number>> {
  const lure = new Map<number, number>();
  if (!world.pvp) return lure;
  const notorious = new Map((await listMembers(client, world.id)).filter((m) => m.notoriety > 0).map((m) => [m.accountId, m.notoriety]));
  if (notorious.size === 0) return lure;
  for (const v of await listVillages(client, world.id)) {
    const n = v.ownerAccountId !== null ? notorious.get(v.ownerAccountId) : undefined;
    if (n) lure.set(v.id, hordeLure(data, n));
  }
  return lure;
}

// The villages a horde of `front` counts nearer: a notorious player's
// (PvP), and those of the players who angered the front most (horde.json
// aggro), by road cost.
export async function hordeLureFor(client: DbClient, data: GameData, world: World, front: Front): Promise<Map<number, number>> {
  const lure = await notorietyLure(client, data, world);
  const rules = data.horde.aggro;
  const pull = new Map((await listMembers(client, world.id)).map((m) => [m.accountId, Math.min(rules.maxLure, Math.max(0, m.aggro?.[front] ?? 0) * rules.lurePerHatred)]));
  if (![...pull.values()].some((n) => n > 0)) return lure;
  for (const v of await listVillages(client, world.id)) {
    const n = v.ownerAccountId !== null ? (pull.get(v.ownerAccountId) ?? 0) : 0;
    if (n > 0) lure.set(v.id, (lure.get(v.id) ?? 0) + n);
  }
  return lure;
}

export const pvpHandlers: HandlerRegistry = {
  // Notoriety fades by 1, and again later while any is left.
  async notoriety_decay({ client, data, world }, event) {
    const { accountId } = notorietyPayload.parse(event.payload);
    const member = (await listMembers(client, world.id)).find((m) => m.accountId === accountId);
    if (!member || member.notoriety <= 0) return;
    await setNotoriety(client, world.id, accountId, member.notoriety - 1);
    if (member.notoriety - 1 > 0) await scheduleEvent(client, world.id, new Date(event.dueAt.getTime() + decayMs(data, world)), 'notoriety_decay', { accountId });
    await refreshBonuses(client, data, world, [accountId], event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },
};
