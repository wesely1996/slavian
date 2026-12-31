// Camps and lairs on the scheduler (PLAN.md §7.5): they appear when a wave
// ends (and from horde survivors and abandoned forts), grow (camp_grow),
// send part of themselves with the next wave of their front, ambush
// caravans passing close (caravan_ambush), and fall to armies sent to clear
// them, which carry their loot home.
import { seasonAt, seasonDefense } from '../sim/seasons.js';
import { achieve } from './achievements.js';
import { parseArmyQuestMark, privateOwner, starterMark } from '../sim/quests.js';
import { armyQuestDone } from './quests.js';
import { villageBonuses } from '../sim/clans.js';
import { onboardingStep } from './onboarding.js';
import { rewardEvent } from './eventOutcomes.js';
import { z } from 'zod';
import { combatants, withIntel } from '../sim/scouting.js';
import type { GameData } from '../data/index.js';
import { armiesHolding, saveArmy, type Army } from '../db/armies.js';
import { insertBattle, recordRound, type RoundLog } from '../db/battles.js';
import { campAt, insertCamp, isEventCamp, listCamps, loadCamp, markCleared, saveCampUnits, type Camp } from '../db/camps.js';
import { avatarEnds, quickenRitual } from './cultists.js';
import { leshenEnds } from './leshen.js';
import { loadCaravan, recordAmbush, type Caravan } from '../db/caravans.js';
import { deleteFort, listForts, loadFort, manned, markFortManned, setFortDefenders, setFortGrain } from '../db/forts.js';
import { interceptAt } from './field.js';
import { fortUpkeep, musterDefenders, musterSize } from '../sim/forts.js';
import { heroWithArmy } from '../db/heroes.js';
import { generalWithArmy } from '../db/generals.js';
import { generalBonuses } from '../sim/generals.js';
import { generalAfterBattle } from './generals.js';
import { listSites } from '../db/sites.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { listVillages, loadVillage, saveVillageState } from '../db/villages.js';
import { endWave, isWrath, loadWave, reinforceWave, type Wave } from '../db/waves.js';
import { addEmbers, getWorld, listMembers, type World } from '../db/worlds.js';
import { playerStats, total } from '../sim/battle.js';
import { ambush, assault, campLoot, campSize, feed, grow, passesCamp, spawnSites, starterSite, addUnits } from '../sim/camps.js';
import { campFactor, campsPerWave, type GroupPower } from '../sim/difficulty.js';
import { groupPower } from './waves.js';
import { combine, heroBonuses } from '../sim/heroes.js';
import { hex, hexKey, type Hex } from '../sim/hex.js';
import { frontOf, type Front } from '../sim/mapgen.js';
import { emptyResources, mapResources, type Resources } from '../sim/resources.js';
import { receive } from '../sim/logistics.js';
import { loseAway } from '../sim/village.js';
import { composeWave, rngFor, waveLevel } from '../sim/waves.js';
import { armyLosses, armyWeakness, holdHex, sendHome, terrainOf } from './armies.js';
import { weakened } from '../sim/crossing.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { heroAfterBattle } from './heroes.js';
import { championsFall, championsOf, commandBonuses } from './champions.js';
import { tell } from './notices.js';
import { bridgeQuest } from './bridge.js';
import { afterErrand } from './bridgeQuests.js';
import type { BridgeQuest } from '../data/index.js';
import { findBridge } from '../db/bridges.js';
import { embersWanted } from '../sim/bridge.js';
import { groundOf, roadAt } from './ground.js';
import { commandOf } from '../sim/lines.js';

// Whether the group has fewer Embers than the open bridge stage wants.
async function embersShort(client: DbClient, data: GameData, worldId: number): Promise<boolean> {
  const bridge = await findBridge(client, worldId);
  return bridge !== null && bridge.status === 'open' && (await getWorld(client, worldId)).embers < embersWanted(data, bridge);
}

const MS_PER_HOUR = 3_600_000;

export const campPayload = z.object({ campId: z.number().int() });
export const ambushPayload = z.object({ caravanId: z.number().int(), campId: z.number().int(), leg: z.enum(['out', 'back']) });
export type AmbushPayload = z.infer<typeof ambushPayload>;
// `since`: the last check (its upkeep is counted from there).
export const fortCheckPayload = z.object({ fortId: z.number().int(), since: z.string().optional() });

export function hoursMs(hours: number, worldSpeed: number): number {
  return (hours * MS_PER_HOUR) / worldSpeed;
}

// Every occupied hex: villages, outposts, forts and camps.
export async function occupiedHexes(client: DbClient, worldId: number): Promise<Set<string>> {
  const taken = new Set<string>();
  for (const v of await listVillages(client, worldId)) {
    taken.add(hexKey(hex(v.q, v.r)));
    for (const plot of Object.keys(v.state.plots)) if (plot.startsWith('o')) taken.add(plot.slice(1));
  }
  for (const f of await listForts(client, worldId)) taken.add(hexKey(hex(f.q, f.r)));
  for (const c of await listCamps(client, worldId)) taken.add(hexKey(hex(c.q, c.r)));
  for (const s of await listSites(client, worldId)) taken.add(hexKey(hex(s.q, s.r)));
  return taken;
}

export async function createCamp(
  client: DbClient,
  data: GameData,
  world: World,
  camp: Pick<Camp, 'kind' | 'front' | 'q' | 'r' | 'units' | 'waveId'> & Partial<Pick<Camp, 'reward' | 'endsAt' | 'quest'>>,
  at: Date,
): Promise<Camp> {
  const created = await insertCamp(client, { reward: null, endsAt: null, ...camp, worldId: world.id, createdAt: at });
  // Captives' guards only hold them, as a private camp (a hero's quest, a
  // starter camp) waits for its player: they don't grow or waylay caravans.
  if (!isEventCamp(created.kind) && privateOwner(created.quest) === null) {
    await scheduleEvent(client, world.id, new Date(at.getTime() + hoursMs(data.camps.growth.everyHours, world.speed)), 'camp_grow', {
      campId: created.id,
    });
    await planAmbushesFor(client, data, world, created, at);
  }
  await notifyWorld(client, { worldId: world.id, type: 'world' });
  return created;
}

// A wave is over: new camps of its front rise near its road.
async function spawnAfterWave(client: DbClient, data: GameData, world: World, wave: Wave, at: Date): Promise<void> {
  // A band leaves no camps behind, nor does the Avatar, the Leshen or a burnt camp's survivors.
  if (wave.bandOf !== null || isWrath(wave) || wave.errand?.kind === 'fled') return;
  const rules = data.camps.spawn;
  // The limit is per front, so one front's bandits never crowd out another's lairs.
  const active = (await listCamps(client, world.id)).filter((c) => c.front === wave.front && !isEventCamp(c.kind) && privateOwner(c.quest) === null).length;
  // A horde that came to hate leaves more camps behind, beyond the limit:
  // the whole part of hatred x campChance surely, the rest by chance.
  const hate = wave.hatred * data.horde.hatred.campChance;
  const hated = Math.floor(hate) + (rngFor(world.seed, wave.index, 0xcc)() < hate - Math.floor(hate) ? 1 : 0);
  const count = Math.max(0, Math.min(campsPerWave(data, world.difficulty, rngFor(world.seed, wave.index, 0xcb)()), rules.max - active)) + hated;
  if (count <= 0 || !wave.path) return;
  const villages = (await listVillages(client, world.id)).map((v) => hex(v.q, v.r));
  const sites = spawnSites(data, {
    terrain: await terrainOf(client, world.id),
    path: wave.path,
    villages,
    taken: await occupiedHexes(client, world.id),
    rng: rngFor(world.seed, wave.index, 0xca),
    count,
  });
  const players = (await listMembers(client, world.id)).length;
  // As strong as the group has grown (difficulty.json power).
  const level = hordeLevel(data, world, wave);
  const size = grownCampSize(data, world.difficulty, await groupPower(client, data, world, level), level);
  for (const [i, cell] of sites.entries()) {
    const units = composeWave(data, wave.front, wave.index, size, world.seed ^ (0xc0 + i), players, level);
    await createCamp(client, data, world, { kind: wave.front === 'north' ? 'lair' : 'bandit', front: wave.front, q: cell.q, r: cell.r, units, waveId: wave.id }, at);
  }
}

// A camp rising after a horde of `level` (waveLevel): its base size, grown
// with the group's power (the starter camps keep theirs).
function grownCampSize(data: GameData, difficulty: World['difficulty'], power: GroupPower, level: number): number {
  return Math.max(1, Math.round(campSize(data, level) * campFactor(data, difficulty, power)));
}

// How far on a horde is (sim/waves.ts waveLevel), by when it set out.
function hordeLevel(data: GameData, world: World, wave: Wave): number {
  return waveLevel(data, { startedAt: world.startedAt ?? wave.spawnAt, worldSpeed: world.speed }, wave.spawnAt);
}

// When a run starts: a small bandit camp near every village, the first one
// the getting-started quest sends an army to clear.
export async function placeStarterCamps(client: DbClient, data: GameData, world: World, at: Date): Promise<void> {
  const terrain = await terrainOf(client, world.id);
  const villages = await listVillages(client, world.id);
  const cells = villages.map((v) => hex(v.q, v.r));
  const players = (await listMembers(client, world.id)).length;
  for (const [i, village] of villages.entries()) {
    const cell = starterSite(data, {
      terrain,
      village: hex(village.q, village.r),
      villages: cells,
      taken: await occupiedHexes(client, world.id),
      rng: rngFor(world.seed, i, 0x57),
    });
    if (!cell) continue;
    const front = banditFront(world, cell);
    const units = composeWave(data, front, 0, data.camps.starter.units, world.seed ^ (0x5700 + i), players);
    // The village's player's alone (sim/quests.ts privateOwner).
    await createCamp(client, data, world, { kind: 'bandit', front, q: cell.q, r: cell.r, units, waveId: null, quest: village.ownerAccountId === null ? null : starterMark(village.ownerAccountId) }, at);
  }
}

// When the bridge wants a lair cleared and none stands, the North sends
// one: a lair rises by the road of its latest horde (camp limits aside).
// Returns whether one rose.
export async function revealLair(client: DbClient, data: GameData, world: World, at: Date): Promise<boolean> {
  if ((await listCamps(client, world.id)).some((c) => c.kind === 'lair' && privateOwner(c.quest) === null)) return false;
  const { rows } = await client.query<{ id: number }>(
    "SELECT id FROM waves WHERE world_id = $1 AND front = 'north' AND path IS NOT NULL AND band_of IS NULL ORDER BY index DESC LIMIT 1",
    [world.id],
  );
  if (!rows[0]) return false;
  const wave = await loadWave(client, rows[0].id);
  const [cell] = spawnSites(data, {
    terrain: await terrainOf(client, world.id),
    path: wave.path!,
    villages: (await listVillages(client, world.id)).map((v) => hex(v.q, v.r)),
    taken: await occupiedHexes(client, world.id),
    rng: rngFor(world.seed, wave.index, 0x1a),
    count: 1,
  });
  if (!cell) return false;
  const players = (await listMembers(client, world.id)).length;
  const level = hordeLevel(data, world, wave);
  const size = grownCampSize(data, world.difficulty, await groupPower(client, data, world, level), level);
  const units = composeWave(data, 'north', wave.index, size, world.seed ^ 0x1a1, players, level);
  await createCamp(client, data, world, { kind: 'lair', front: 'north', q: cell.q, r: cell.r, units, waveId: wave.id }, at);
  return true;
}

// Ends a wave and lets its camps rise.
export async function finishWave(
  client: DbClient,
  data: GameData,
  world: World,
  waveId: number,
  status: 'defeated' | 'dispersed',
  at: Date,
  // Whose village or army beat it (the Leshen drops an Ember for them).
  victor: number | null = null,
): Promise<void> {
  await endWave(client, waveId, status, at);
  const wave = await loadWave(client, waveId);
  await spawnAfterWave(client, data, world, wave, at);
  await avatarEnds(client, data, world, wave, status, at);
  await leshenEnds(client, data, world, wave, status, at, victor);
  await bridgeQuest(client, data, world, 'unscathed', at);
  // A bridge quest's host beaten: the quest is done (not beaten: another comes).
  if (await afterErrand(client, data, world, wave, status, at)) await bridgeQuest(client, data, world, 'defense', at);
}

export async function afterSettling(client: DbClient, data: GameData, world: World, waveId: number, at: Date): Promise<void> {
  const wave = await loadWave(client, waveId);
  await spawnAfterWave(client, data, world, wave, at);
  await bridgeQuest(client, data, world, 'unscathed', at);
  await afterErrand(client, data, world, wave, 'settled', at);
}

// A wave sets out: camps of its front send part of themselves along.
export async function campsJoin(client: DbClient, data: GameData, world: World, wave: Wave): Promise<void> {
  let composition = wave.composition;
  for (const camp of await listCamps(client, world.id)) {
    if (camp.front !== wave.front || isEventCamp(camp.kind) || privateOwner(camp.quest) !== null) continue;
    const { sent, kept } = feed(data, camp.units);
    if (total(sent) === 0) continue;
    composition = addUnits(composition, sent);
    await saveCampUnits(client, camp.id, kept);
  }
  if (composition !== wave.composition) await reinforceWave(client, wave.id, composition);
}

// --- Clearing ---------------------------------------------------------------

// An army sent to clear a camp has arrived: storm it.
// An army as it storms a camp: its fighters, their stats with its hero
// (and without, once the hero falls), its champions, stance and resolve.
export async function stormForces(client: DbClient, data: GameData, world: World, army: Army, at: Date) {
  const home = await loadVillage(client, army.homeVillageId);
  const hero = await heroWithArmy(client, army.id);
  const general = await generalWithArmy(client, army.id);
  // The home village's buildings count (a Ranch's riders).
  const owned = villageBonuses(data, home.state);
  // The hero commands, else the general, who takes over if the hero falls.
  const bonuses = commandBonuses(data, owned, hero, general);
  const succession = commandBonuses(data, owned, null, general);
  // Fresh off a temporary bridge or out of a lake (sim/crossing.ts).
  const weak = await armyWeakness(client, data, world, army, at);
  return {
    hero,
    general,
    forces: {
      army: combatants(data, army.units),
      armyStats: weakened(withIntel(data, army.units, playerStats(data, bonuses, false)), weak),
      statsWithoutHero: weakened(withIntel(data, army.units, playerStats(data, succession, false)), weak),
      champions: championsOf(data, hero, general, owned),
      armyStance: army.stance,
      armyLastStand: army.lastStand,
    },
  };
}

export async function stormCamp(client: DbClient, data: GameData, world: World, army: Army, at: Date): Promise<void> {
  const camp = await campAt(client, world.id, army.targetQ, army.targetR, army.ownerAccountId);
  if (!camp) {
    await sendHome(client, world, army, at, data);
    return;
  }
  const { hero, general, forces } = await stormForces(client, data, world, army, at);
  const result = assault(data, {
    ...forces,
    camp: camp.units,
    front: camp.front as Front,
    seed: world.seed,
    season: seasonDefense(data, seasonAt(data, world, at).season),
    id: camp.id,
    ground: await groundOf(client, data, world.id, { q: camp.q, r: camp.r }),
    lines: {
      attacker: commandOf(data, [{ hero, general }], await roadAt(client, world.id, { q: camp.q, r: camp.r })),
      defender: commandOf(data, []),
    },
  });
  // Reports keep the enemy as the attacker, like every other battle.
  const battle = await insertBattle(client, {
    worldId: world.id,
    waveId: null,
    campId: camp.id,
    villageId: null,
    q: camp.q,
    r: camp.r,
    attackerStance: data.camps.assault.stance,
    attackerInitial: camp.units,
    defenderInitial: army.units,
    startedAt: at,
  });
  for (const [i, round] of result.rounds.entries()) {
    const log: RoundLog = {
      round: round.round,
      at: at.toISOString(),
      attackerLosses: round.defenderLosses,
      defenderLosses: round.attackerLosses,
      attackerLeft: round.defenderLeft,
      defenderLeft: round.attackerLeft,
    };
    const last = i === result.rounds.length - 1;
    const loot = result.cleared ? campLoot(data, camp.units) : null;
    await recordRound(client, battle.id, log, last ? { status: result.cleared ? 'cleared' : 'repelled', at, loot } : null);
  }
  const lost: Record<string, number> = {};
  for (const [unit, n] of Object.entries(combatants(data, army.units))) if (n - (result.armyNow[unit] ?? 0) > 0) lost[unit] = n - (result.armyNow[unit] ?? 0);
  let after = await armyLosses(client, data, world, army, lost, at);
  const kills = total(camp.units) - total(result.campNow);
  const where = `${camp.kind === 'lair' ? 'lair' : camp.kind === 'captives' ? "captives' camp" : camp.kind === 'cultists' ? "cultists' circle" : 'bandit camp'} at (${camp.q}, ${camp.r})`;
  let ember = false;
  if (result.cleared) {
    await markCleared(client, camp.id);
    after = { ...after, loot: campLoot(data, camp.units) };
    // Captives freed (or a hero's quest camp cleared): troops join the army,
    // goods ride home with it.
    if (camp.reward) {
      if ('units' in camp.reward) after = { ...after, units: addUnits(after.units, camp.reward.units) };
      else after = { ...after, loot: mapResources((kind) => (after.loot?.[kind] ?? 0) + (camp.reward as { resources: Resources }).resources[kind]) };
    }
    // A lair holds an Ember by chance, and always while the bridge lacks one.
    const lucky = rngFor(world.seed, camp.id, 0xe3)() < data.camps.loot.emberChance;
    ember = camp.kind === 'lair' && (lucky || (await embersShort(client, data, world.id)));
    if (ember) await addEmbers(client, world.id, army.ownerAccountId, 1);
    if (camp.kind === 'lair') await bridgeQuest(client, data, world, 'lair', at);
    // A bridge quest's lair.
    if (camp.quest && privateOwner(camp.quest) === null) await bridgeQuest(client, data, world, camp.quest as BridgeQuest, at);
    await onboardingStep(client, data, world, army.ownerAccountId, 'camp', at);
  } else {
    await saveCampUnits(client, camp.id, result.campNow);
  }
  // Champions struck down fell; the others share the outcome.
  await championsFall(client, data, world, result.fallen, { hero, general, homeVillageId: army.homeVillageId }, { kills, battleId: battle.id, at });
  if (hero && !result.fallen.includes('hero')) {
    await heroAfterBattle(
      client,
      data,
      world,
      result.cleared ? hero : { ...hero, villageId: army.homeVillageId, armyId: null },
      { kills, won: result.cleared, battleId: battle.id, at },
    );
  }
  if (general && !result.fallen.includes('general')) await generalAfterBattle(client, data, world, general, { kills, won: result.cleared, at });
  // Its spoils go to its home settlement at once; cleared, the army stands
  // on the camp's hex until it is moved or called home.
  const spoils = after.loot;
  if (result.cleared && spoils) after = await sendLootHome(client, world, after, at);
  if (result.cleared && total(after.units) > 0) await holdHex(client, data, world, after, at);
  else await sendHome(client, world, after, at, data);
  await tell(client, world, army.ownerAccountId, {
    kind: 'battle_result',
    tier: 'digest',
    title: result.cleared ? 'Your army cleared the {where}' : 'Your army was driven off from the {where}',
    body: result.cleared
      ? ember
        ? "It sends home {loot} resources, and a Svarog's Ember for the group."
        : 'It sends home {loot} resources.'
      : '{kills} of them fell; {defenders} still hold it.',
    vars: { where, loot: total(result.cleared && spoils ? spoils : campLoot(data, camp.units)), kills, defenders: total(result.campNow) },
  }, at);
  if (result.cleared && camp.kind !== 'cultists') await achieve(client, data, world, army.ownerAccountId, camp.kind === 'lair' ? 'lair_cleared' : camp.kind === 'captives' ? 'captives_freed' : 'camp_cleared', at);
  // A hero's army quest done.
  if (result.cleared) await armyQuestDone(client, data, world, camp.quest, at);
  // Captives freed: the event's bounty.
  if (result.cleared && camp.kind === 'captives') await rewardEvent(client, data, world, army.ownerAccountId, { title: 'You freed the captives at ({q}, {r})', vars: { q: camp.q, r: camp.r } }, at);
  // Cultists scattered: the ritual is broken, for the event's bounty.
  if (result.cleared && camp.kind === 'cultists') {
    await rewardEvent(client, data, world, army.ownerAccountId, { title: 'You broke the ritual at ({q}, {r})', vars: { q: camp.q, r: camp.r } }, at);
    await achieve(client, data, world, army.ownerAccountId, 'ritual_broken', at);
  }
  // Every soldier who fell feeds the ritual: it ends the sooner.
  if (!result.cleared && camp.kind === 'cultists' && camp.endsAt) await quickenRitual(client, data, world, camp.id, camp.endsAt, total(lost), at);
  await notifyWorld(client, { worldId: world.id, type: 'battles' });
  await notifyWorld(client, { worldId: world.id, type: 'world' });
}

// --- Caravan ambushes -------------------------------------------------------

async function scheduleAmbush(client: DbClient, world: World, payload: AmbushPayload, at: Date): Promise<void> {
  const { rows } = await client.query(
    `SELECT 1 FROM scheduled_events WHERE world_id = $1 AND type = 'caravan_ambush' AND status = 'pending' AND payload @> $2::jsonb`,
    [world.id, JSON.stringify({ caravanId: payload.caravanId, leg: payload.leg })],
  );
  if (rows.length) return;
  await scheduleEvent(client, world.id, at, 'caravan_ambush', payload);
}

function hasGoods(r: Resources | null): boolean {
  return !!r && Object.values(r).some((n) => n > 0);
}

// A caravan sets out (leg 'out') or turns for home ('back'): the first camp
// it passes close to ambushes it.
export async function planAmbushes(client: DbClient, data: GameData, world: World, caravan: Caravan, leg: 'out' | 'back', from: Date): Promise<void> {
  const goods = leg === 'out' ? caravan.cargo : caravan.carriedBack;
  if (!hasGoods(goods)) return;
  const travelMs = caravan.path.at(-1)!.atMs;
  let best: { campId: number; at: Date } | null = null;
  for (const camp of await listCamps(client, world.id)) {
    if (isEventCamp(camp.kind) || privateOwner(camp.quest) !== null) continue;
    const cell = hex(camp.q, camp.r);
    const path = leg === 'out' ? caravan.path : [...caravan.path].reverse().map((s) => ({ ...s, atMs: travelMs - s.atMs }));
    const step = passesCamp(data, path, cell);
    if (!step) continue;
    const at = new Date((leg === 'out' ? caravan.departsAt : caravan.arrivesAt).getTime() + step.atMs);
    if (at < from) continue;
    if (!best || at < best.at) best = { campId: camp.id, at };
  }
  if (best) await scheduleAmbush(client, world, { caravanId: caravan.id, campId: best.campId, leg }, best.at);
}

// A new camp: caravans already on the road near it may be ambushed.
async function planAmbushesFor(client: DbClient, data: GameData, world: World, _camp: Camp, at: Date): Promise<void> {
  const { rows } = await client.query<{ id: number }>(`SELECT id FROM caravans WHERE world_id = $1 AND status <> 'done'`, [world.id]);
  for (const { id } of rows) {
    const caravan = await loadCaravan(client, id);
    if (caravan.ambush) continue;
    await planAmbushes(client, data, world, caravan, caravan.status === 'outbound' ? 'out' : 'back', at);
  }
}

// --- Abandoned forts --------------------------------------------------------

export async function planFortCheck(client: DbClient, data: GameData, world: World, fortId: number, from: Date): Promise<void> {
  await scheduleEvent(client, world.id, new Date(from.getTime() + hoursMs(data.forts.upkeep.everyHours, world.speed)), 'fort_check', { fortId, since: from.toISOString() });
}

// The front whose bandits would take over a fort here.
export function banditFront(world: World, cell: Hex): Front {
  const here = frontOf(cell);
  if (here !== 'north' && world.activeFronts.includes(here)) return here;
  return world.activeFronts.find((f) => f !== 'north') ?? world.activeFronts[0] ?? 'south';
}

export const campHandlers: HandlerRegistry = {
  async camp_grow({ client, data, world }, event) {
    const camp = await loadCamp(client, campPayload.parse(event.payload).campId);
    if (!camp || camp.status !== 'active') return;
    await saveCampUnits(client, camp.id, grow(data, camp.units));
    await scheduleEvent(client, world.id, new Date(event.dueAt.getTime() + hoursMs(data.camps.growth.everyHours, world.speed)), 'camp_grow', {
      campId: camp.id,
    });
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },

  async caravan_ambush({ client, data, world }, event) {
    const payload = ambushPayload.parse(event.payload);
    const caravan = await loadCaravan(client, payload.caravanId);
    const camp = await loadCamp(client, payload.campId);
    const expected = payload.leg === 'out' ? 'outbound' : 'returning';
    if (caravan.status !== expected || caravan.ambush || !camp || camp.status !== 'active') return;
    const goods = payload.leg === 'out' ? caravan.cargo : (caravan.carriedBack ?? emptyResources());
    const village = await loadVillage(client, caravan.villageId);
    const result = ambush(data, {
      escort: caravan.escort,
      escortStats: playerStats(data, village.state.bonuses, false),
      camp: camp.units,
      front: camp.front as Front,
      cargo: goods,
    });
    const left = mapResources((kind) => goods[kind] - result.lost[kind]);
    const escort: Record<string, number> = {};
    for (const [unit, n] of Object.entries(caravan.escort)) if (n - (result.escortLosses[unit] ?? 0) > 0) escort[unit] = n - (result.escortLosses[unit] ?? 0);
    if (Object.keys(result.escortLosses).length) {
      let state = village.state;
      for (const [unit, n] of Object.entries(result.escortLosses)) state = loseAway(data, state, unit, n, event.dueAt, world.speed);
      await saveVillageState(client, village.id, state);
      await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
    }
    await recordAmbush(
      client,
      caravan.id,
      { campId: camp.id, q: camp.q, r: camp.r, at: event.dueAt.toISOString(), beatenOff: result.beatenOff, lost: result.lost, escortLosses: result.escortLosses },
      payload.leg === 'out' ? left : caravan.cargo,
      payload.leg === 'back' ? left : caravan.carriedBack,
      escort,
    );
    await tell(client, world, village.ownerAccountId, {
      kind: 'ambush',
      tier: result.beatenOff ? 'digest' : 'push',
      title: result.beatenOff ? 'A caravan from {village} beat off an ambush' : 'A caravan from {village} was ambushed',
      body: result.beatenOff
        ? 'Its escort drove off the {enemy} at ({q}, {r}).'
        : 'It lost {lost} of its load near ({q}, {r}).',
      vars: {
        village: village.name,
        enemy: camp.kind === 'lair' ? 'beasts' : 'bandits',
        q: camp.q,
        r: camp.r,
        lost: total(result.lost),
      },
    }, event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'caravans' });
  },

  // A standing fort eats its upkeep (forts.json upkeep) since the last
  // check; with no grain and no army holding it for takeoverHours, bandits
  // take it.
  async fort_check({ client, data, world }, event) {
    const payload = fortCheckPayload.parse(event.payload);
    const fort = await loadFort(client, payload.fortId);
    if (!fort || fort.kind !== 'fort' || fort.status !== 'standing') return;
    const at = event.dueAt;
    const every = hoursMs(data.forts.upkeep.everyHours, world.speed);
    const since = payload.since ? new Date(payload.since) : new Date(at.getTime() - every);
    const rate = fortUpkeep(data, fort.plots, fort.defenders);
    const hours = ((at.getTime() - since.getTime()) * world.speed) / MS_PER_HOUR;
    const eaten = rate * hours;
    const grain = Math.max(0, fort.grain - eaten);
    if (grain !== fort.grain) await setFortGrain(client, fort.id, grain);
    // Fed, the Garrison musters its fallen (musterShare of it every
    // musterHours); unfed, its defenders desert.
    const defenders = grain > 0 ? musterDefenders(data, fort.plots, fort.defenders, Math.floor(hours / data.forts.garrison.musterHours) * musterSize(data, fort.plots)) : {};
    if (JSON.stringify(defenders) !== JSON.stringify(fort.defenders)) {
      await setFortDefenders(client, fort.id, defenders);
      // Newly manned, the fort stands in the way of hordes on the march.
      if (!manned(fort) && manned({ defenders })) await interceptAt(client, data, world, hex(fort.q, fort.r), at);
      await notifyWorld(client, { worldId: world.id, type: 'armies' });
    }
    const holders = await armiesHolding(client, world.id, fort.q, fort.r, ['stationed', 'engaged']);
    if (grain > 0 || holders.length) {
      await markFortManned(client, fort.id, at);
      await planFortCheck(client, data, world, fort.id, at);
      if (grain !== fort.grain) await notifyWorld(client, { worldId: world.id, type: 'armies' });
      return;
    }
    // Unfed and empty since its grain ran out (or since it was last held).
    let empty = fort.mannedAt ?? fort.completesAt;
    if (fort.grain > 0) {
      empty = new Date(since.getTime() + Math.round(hoursMs(fort.grain / rate, world.speed)));
      await markFortManned(client, fort.id, empty);
      await notifyWorld(client, { worldId: world.id, type: 'armies' });
    }
    const takeover = hoursMs(data.forts.takeoverHours, world.speed);
    if (at.getTime() - empty.getTime() < takeover) {
      const next = new Date(Math.min(at.getTime() + every, empty.getTime() + Math.round(takeover)));
      await scheduleEvent(client, world.id, next, 'fort_check', { fortId: fort.id, since: at.toISOString() });
      return;
    }
    // Left empty too long: bandits move in.
    await deleteFort(client, fort.id);
    const front = banditFront(world, hex(fort.q, fort.r));
    const players = (await listMembers(client, world.id)).length;
    const units = composeWave(data, front, 0, data.forts.banditUnits, world.seed ^ fort.id, players);
    await createCamp(client, data, world, { kind: 'bandit', front, q: fort.q, r: fort.r, units, waveId: null }, event.dueAt);
    await tell(client, world, fort.ownerAccountId, {
      kind: 'camp',
      tier: 'push',
      title: 'Bandits took the fort at ({q}, {r})',
      body: 'Its grain ran out and no army held it; now it is their camp. Send an army to clear it.',
      vars: { q: fort.q, r: fort.r },
    }, event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'armies' });
  },
};

// An army's loot goes to its home settlement at once (it stays out): the
// army, loot gone, for the caller to save.
export async function sendLootHome(client: DbClient, world: World, army: Army, at: Date): Promise<Army> {
  if (!army.loot) return army;
  const home = await loadVillage(client, army.homeVillageId);
  const received = receive(home.state.ledger, at, army.loot);
  await saveVillageState(client, home.id, { ...home.state, ledger: received.ledger });
  await notifyWorld(client, { worldId: world.id, type: 'village', villageId: home.id });
  return { ...army, loot: null };
}

export async function deliverLoot(client: DbClient, world: World, army: Army, at: Date): Promise<void> {
  if (!army.loot) return;
  const home = await loadVillage(client, army.homeVillageId);
  const received = receive(home.state.ledger, at, army.loot);
  await saveVillageState(client, home.id, { ...home.state, ledger: received.ledger });
  await saveArmy(client, { ...army, loot: null });
  await notifyWorld(client, { worldId: world.id, type: 'village', villageId: home.id });
}
