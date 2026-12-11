// Expeditions on front maps (worlds made with them; sim/frontMap.ts,
// docs/mechanics/19-front-maps.md). An army sent on one marches to the
// map's edge on the front's side, then along its route on the front's map,
// cell to cell (expedition_step): patrols on the paths, sallies when it is
// spotted, and every place on the route fought. After its target, or when
// beaten, it marches back out the way it came (expedition_home) and home.
// What it changed that outlasts the expedition goes into the front's state.
import { z } from 'zod';
import type { GameData } from '../data/index.js';
import { loadArmy, saveArmy, type Army, type ArmyExpedition, type ArmyRaid } from '../db/armies.js';
import { addMoment } from '../db/chronicle.js';
import { heroWithArmy } from '../db/heroes.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { loadVillage } from '../db/villages.js';
import { endWave, insertWave, loadWave, setWaveStrength, type Wave } from '../db/waves.js';
import { addEmbers, getWorld, listMembers, saveFrontState, takeExpeditionNumber, type World } from '../db/worlds.js';
import { RuleError } from '../errors.js';
import { total } from '../sim/battle.js';
import { villageBonuses } from '../sim/clans.js';
import { presetOf } from '../sim/difficulty.js';
import { championEmber, championFactors } from '../sim/enemyChampions.js';
import { scoutsIn, shareOf, spotChance } from '../sim/enemyForces.js';
import { aheadOf, frontMap, frontStateOf, hoursToMs, legHours, pathIndex, redactMap, routeHours, routeProblem, sallySource, seenRows, townsInRuins, watchersNear, type FrontCell, type FrontMap, type FrontMapInput } from '../sim/frontMap.js';
import { hex } from '../sim/hex.js';
import type { Front } from '../sim/mapgen.js';
import { siegeWallDefense, raidEdge, strikeShare, type RaidFind, type RaidStage } from '../sim/raids.js';
import { emptyResources, mapResources } from '../sim/resources.js';
import { createRng } from '../sim/rng.js';
import { combatants } from '../sim/scouting.js';
import { seasonAt } from '../sim/seasons.js';
import { armySpeed } from '../sim/armies.js';
import { splitBand, threatOf, type PlannedWave } from '../sim/waves.js';
import type { Units } from '../sim/training.js';
import { achieve } from './achievements.js';
import { dispatchArmy, moveArmy, planHunger, sendHome, terrainOf } from './armies.js';
import { lastingHatred } from './blessings.js';
import { bridgeQuest } from './bridge.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { tell } from './notices.js';
import { onboardingStep } from './onboarding.js';
import { fightRaid, takeBlessed, takeFinds } from './raids.js';
import { angerFront, announceNext } from './waves.js';
import type { Stance } from '../data/index.js';

const MS_PER_HOUR = 3_600_000;
export const expeditionStepPayload = z.object({ armyId: z.number().int(), step: z.number().int().nonnegative() });
const expeditionHomePayload = z.object({ armyId: z.number().int() });

// The front's next horde to set out (not a band, not on an errand).
async function nextHorde(client: DbClient, worldId: number, front: string): Promise<Wave | null> {
  const { rows } = await client.query<{ id: number }>(
    `SELECT id FROM waves WHERE world_id = $1 AND front = $2 AND status = 'scheduled' AND band_of IS NULL AND errand IS NULL AND NOT ritual ORDER BY spawn_at, id LIMIT 1`,
    [worldId, front],
  );
  return rows[0] ? loadWave(client, rows[0].id) : null;
}

// What the next expedition on a front would be made from, now.
export async function expeditionInput(client: DbClient, data: GameData, world: World, front: Front, at: Date): Promise<FrontMapInput> {
  const state = frontStateOf(world.frontStates, front);
  return {
    seed: world.seed,
    front,
    number: state.expeditions,
    day: seasonAt(data, world, at).day,
    landsScale: presetOf(data, world.difficulty).landsScale,
    hatred: Math.round(((world.hatred[front] ?? 0) + lastingHatred(data, world, front)) * 1000) / 1000,
    ruins: townsInRuins(state, at),
    players: (await listMembers(client, world.id)).length,
  };
}

function checkFront(world: World, front: Front): void {
  if (!world.frontMaps) throw new RuleError('This world has no front maps');
  if (!world.activeFronts.includes(front)) throw new RuleError('No enemy comes from that side in this world');
}

// The troops at a muster ground at `at`: what has gathered of the front's
// next horde (as a strike on its encampment), none with no horde coming.
async function musterTroops(client: DbClient, data: GameData, world: World, front: string, at: Date): Promise<{ wave: Wave; units: Units } | null> {
  const wave = await nextHorde(client, world.id, front);
  if (!wave) return null;
  const share = strikeShare(data, ((wave.spawnAt.getTime() - at.getTime()) / MS_PER_HOUR) * world.speed);
  return { wave, units: shareOf(wave.composition, share) };
}

// A front's map as the players may plan on it: the next expedition's, with
// what `scouts` scouts would see from the edge, and what gathers at its
// muster ground.
export async function frontPlan(client: DbClient, data: GameData, world: World, front: Front, scouts: number, at: Date) {
  checkFront(world, front);
  const input = await expeditionInput(client, data, world, front, at);
  const map = frontMap(data, input);
  const view = redactMap(map, seenRows(data, -1, scouts));
  const muster = await musterTroops(client, data, world, front, at);
  return { ...view, muster: muster ? { troops: total(muster.units), setsOutAt: muster.wave.spawnAt.toISOString() } : null };
}

// An expedition's map as its owner sees it now.
export function expeditionMap(data: GameData, expedition: ArmyExpedition) {
  const map = frontMap(data, expedition.input);
  const deepest = expedition.at < 0 ? -1 : Math.max(...expedition.route.slice(0, expedition.at + 1).map((c) => map.cells[c]!.row));
  return redactMap(map, seenRows(data, deepest, expedition.scouts, expedition.extraRows), expedition.route.slice(0, expedition.at + 1));
}

// How far an expedition got, without its map (that stays fogged).
export function expeditionProgress(e: ArmyExpedition) {
  return { front: e.input.front, number: e.input.number, route: e.route, at: e.at, sacked: e.sacked, reached: e.reached, edgeAt: e.edgeAt ?? null, outAt: e.outAt ?? null, pressOn: e.pressOn ?? false };
}

export interface ExpeditionOrder {
  front: Front;
  route: number[];
  // The map planned on (frontPlan): its number and day.
  number: number;
  day: number;
  // On past the route's end by itself (ArmyExpedition.pressOn).
  pressOn?: boolean | undefined;
}

// The expedition's own state, checked against the map planned on.
async function newExpedition(client: DbClient, data: GameData, world: World, order: ExpeditionOrder, units: Units, at: Date): Promise<{ raid: ArmyRaid; map: FrontMap }> {
  checkFront(world, order.front);
  if (total(combatants(data, units)) === 0) throw new RuleError("Scouts alone don't go on an expedition");
  const input = await expeditionInput(client, data, world, order.front, at);
  if (input.number !== order.number || input.day !== order.day) throw new RuleError("The enemy's lands have changed since you looked: look again");
  const map = frontMap(data, input);
  const problem = routeProblem(map, order.route);
  if (problem) throw new RuleError(problem);
  const number = await takeExpeditionNumber(client, world.id, order.front);
  const expedition: ArmyExpedition = {
    input: { ...input, number },
    route: [...order.route],
    at: -1,
    scouts: scoutsIn(data, units),
    sacked: [],
    sallied: [],
    patrols: [],
    left: {},
    extraRows: 0,
    openFrom: -1,
    reached: [],
    pressOn: order.pressOn ?? false,
  };
  return { raid: { front: order.front, depth: order.route.length, stage: 0, battles: [], finds: [], expedition }, map };
}

// Sends an army from a village on an expedition.
export async function startExpedition(
  client: DbClient,
  data: GameData,
  world: World,
  input: ExpeditionOrder & { homeVillageId: number; units: Record<string, number>; withHero?: boolean | undefined; generalId?: number | undefined; stance?: Stance | undefined; lastStand?: boolean | undefined; at: Date },
): Promise<Army> {
  if (world.radius === null) throw new RuleError('This world has no map yet');
  const home = await loadVillage(client, input.homeVillageId);
  const { raid } = await newExpedition(client, data, world, input, input.units, input.at);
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
  const out: Army = { ...army, raid, loot: emptyResources() };
  await saveArmy(client, out);
  return out;
}

// An army out in the field (or in a fort) sets out on an expedition from where it stands.
export async function armyExpedition(client: DbClient, data: GameData, world: World, army: Army, order: ExpeditionOrder, at: Date): Promise<Army> {
  if (army.status !== 'stationed' || army.targetVillageId !== null) throw new RuleError('Only an army standing out in the field or in a fort sets out from where it stands');
  if (army.raid) throw new RuleError('They are on a raid already');
  if (world.radius === null) throw new RuleError('This world has no map yet');
  const { raid } = await newExpedition(client, data, world, order, army.units, at);
  const edge = raidEdge(data, await terrainOf(client, world.id), world.radius, order.front, hex(army.targetQ, army.targetR));
  if (!edge) throw new RuleError('There is no way out to that side of the map');
  const marching = await moveArmy(client, data, world, army, { hex: edge, orders: 'raid' }, at);
  const out: Army = { ...marching, raid, loot: emptyResources() };
  await saveArmy(client, out);
  await notifyWorld(client, { worldId: world.id, type: 'armies' });
  return out;
}

// How fast the army marches (hexes an hour, as on the main map).
async function paceOf(client: DbClient, data: GameData, army: Army): Promise<number> {
  const home = await loadVillage(client, army.homeVillageId);
  return armySpeed(data, army.units, villageBonuses(data, home.state));
}

// Whether the paths beyond a sacked border fort are open to the step's cell.
function opened(map: FrontMap, expedition: ArmyExpedition, cell: number): boolean {
  return expedition.openFrom >= 0 && map.cells[cell]!.row > expedition.openFrom;
}

// At the map's edge: it goes in, the first leg into the first row.
export async function enterFrontMap(client: DbClient, data: GameData, world: World, army: Army, at: Date): Promise<void> {
  const expedition = army.raid!.expedition!;
  const map = frontMap(data, expedition.input);
  const first = expedition.route[0]!;
  const ms = hoursToMs(legHours(data, map, null, first, await paceOf(client, data, army), opened(map, expedition, first)), world.speed);
  await saveArmy(client, { ...army, status: 'stationed', raid: { ...army.raid!, expedition: { ...expedition, edgeAt: at.toISOString() } } });
  await scheduleEvent(client, world.id, new Date(at.getTime() + ms), 'expedition_step', { armyId: army.id, step: 0 });
}

// One battle of an expedition, entered in its report.
async function fight(
  client: DbClient,
  data: GameData,
  world: World,
  army: Army,
  stage: RaidStage,
  at: Date,
  opts: { id: number; wallDefense?: number; enemyFactors?: { attack: number; defense: number } },
) {
  const front = army.raid!.front;
  const { result, battle, kills, lost, carried, loot, fed, hero, fighters, after } = await fightRaid(client, data, world, army, stage, at, { ...opts, front });
  const entry = {
    stage: stage.stage,
    name: stage.name,
    stronghold: stage.stronghold,
    ...(stage.kind ? { kind: stage.kind } : {}),
    ...((opts.wallDefense ?? 0) > 0 ? { siege: true } : {}),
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
  const raid = after.raid ?? army.raid!;
  const next: Army = { ...after, raid: { ...raid, stage: raid.stage + 1, battles: [...raid.battles, entry] }, loot };
  if (result.won) await onboardingStep(client, data, world, army.ownerAccountId, 'raid', at);
  return { won: result.won, kills, lost, hero, enemyLeft: result.enemyNow, army: next, fed };
}

// What remains of a place's garrison (less what sallied and fell).
function garrisonNow(expedition: ArmyExpedition, cell: FrontCell): Units {
  return expedition.left[String(cell.id)] ?? cell.garrison;
}

// The village the army came from is struck back: a band of the front's
// next horde marches on it (enemy-lands.json frontMap.effects.retaliation).
async function retaliate(client: DbClient, data: GameData, world: World, front: Front, villageId: number, at: Date): Promise<void> {
  const rules = data.enemyLands.frontMap.effects.retaliation;
  if (!rules.on) return;
  const horde = await nextHorde(client, world.id, front);
  const home = await loadVillage(client, villageId).catch(() => null);
  if (!horde || !home || home.ruin) return;
  const split = splitBand(horde.composition, rules.share);
  if (!Object.keys(split.band).length || !Object.keys(split.rest).length) return;
  await setWaveStrength(client, horde.id, split.rest);
  const planned: PlannedWave = { index: horde.index, front, spawnAt: at, composition: split.band, threat: threatOf(data, split.band), stance: horde.stance, blessings: horde.blessings };
  const band = await insertWave(client, world.id, planned, false, horde.id, { kind: 'retaliation', target: villageId });
  await scheduleEvent(client, world.id, at, 'wave_spawn', { waveId: band.id });
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
}

// A place sacked: what it means beyond its loot (frontMap.effects).
async function sacked(client: DbClient, data: GameData, world: World, army: Army, map: FrontMap, cell: FrontCell, expedition: ArmyExpedition, at: Date): Promise<{ expedition: ArmyExpedition; finds: string[]; told: string }> {
  const effects = data.enemyLands.frontMap.effects;
  const front = map.front;
  let next: ArmyExpedition = { ...expedition, sacked: [...expedition.sacked, cell.id] };
  const finds: string[] = [];
  let told = '';
  const state = frontStateOf((await getWorld(client, world.id)).frontStates, front);
  if (cell.kind === 'camp' && effects.camp.on) {
    next = { ...next, extraRows: next.extraRows + effects.camp.reveal };
    told = ' Its maps show what lies further in.';
  } else if (cell.kind === 'watch' && effects.watch.on) {
    const horde = await nextHorde(client, world.id, front);
    if (horde) {
      const hours = Math.max(0, Math.round(((horde.spawnAt.getTime() - at.getTime()) / MS_PER_HOUR) * world.speed));
      for (const member of await listMembers(client, world.id)) {
        await tell(client, world, member.accountId, {
          kind: 'event',
          tier: 'push',
          title: 'Word from a watch post',
          body: "The watch post's ledgers tell of the next horde: {troops} strong, setting out in {hours} game hours.",
          vars: { troops: total(horde.composition), hours },
        }, at);
      }
      told = " Its ledgers tell of the next horde.";
    }
  } else if (cell.kind === 'fort' && effects.fort.on) {
    next = { ...next, openFrom: Math.max(next.openFrom, cell.row) };
    told = ' The paths beyond it lie open.';
  } else if (cell.kind === 'town' && effects.town.on) {
    const until = new Date(at.getTime() + (effects.town.ruinHours * MS_PER_HOUR) / world.speed);
    await saveFrontState(client, world.id, front, { ...state, ruinedTowns: [...state.ruinedTowns.filter((u) => new Date(u).getTime() > at.getTime()), until.toISOString()] });
    told = " It lies in ruins: the front's hordes come the smaller for it.";
  } else if (cell.kind === 'seat') {
    // The greatest prize: its shrine's or forge's treasures, the secrets
    // its army brings home (elites), and the front quiet for a day.
    const found: RaidFind[] = cell.feature === 'forge' ? [{ type: 'gear' }, { type: 'ember' }] : [{ type: 'ember' }, { type: 'scroll' }];
    finds.push(...(await takeFinds(client, data, world, army, await heroWithArmy(client, army.id), found, 0x5ea7, at)));
    if (effects.seat.on) {
      await saveFrontState(client, world.id, front, { ...state, seatSackedAt: at.toISOString(), lastingHatred: state.lastingHatred + effects.seat.lastingHatred });
      told = ' No horde of theirs sets out for a day.';
    }
    if (front === 'north') await bridgeQuest(client, data, world, 'artifact', at);
    await achieve(client, data, world, army.ownerAccountId, 'stronghold_sacked', at);
    await addMoment(client, world.id, { kind: 'stronghold', front, accountId: army.ownerAccountId }, at);
  }
  // A slain hero leaves its blessed item, and may leave an Ember.
  if (cell.champion?.blessed) {
    await takeBlessed(client, data, world, army, cell.champion.blessed, at);
    finds.push(data.heroes.items[cell.champion.blessed]?.name ?? cell.champion.blessed);
  }
  if (cell.champion?.kind === 'hero' && championEmber(data, world.seed, cell.id + map.number * 256, army.id)) {
    await addEmbers(client, world.id, army.ownerAccountId, 1);
    finds.push("a Svarog's Ember");
  }
  await retaliate(client, data, world, front, army.homeVillageId, at);
  return { expedition: next, finds, told };
}

// Where an expedition pressing on goes from `cell`: of the roads ahead, the
// place with the fewest defenders left (open land, ruins and places sacked
// none), the same lane on a tie, then the lowest id; null at the seat.
export function pressOnTo(map: FrontMap, expedition: ArmyExpedition, cell: number): number | null {
  const from = map.cells[cell]!;
  const weight = (c: FrontCell) => (!c.kind || c.ruin || expedition.sacked.includes(c.id) ? 0 : total(garrisonNow(expedition, c)));
  const ahead = aheadOf(map, cell)
    .filter((c) => !expedition.route.includes(c))
    .map((c) => map.cells[c]!)
    .sort((a, b) => weight(a) - weight(b) || Number(a.lane !== from.lane) - Number(b.lane !== from.lane) || a.id - b.id);
  return ahead[0]?.id ?? null;
}

// A new way on for an expedition under way (its owner online): the places
// it has been and the one it is on its way to stay; the rest is `route`'s.
// Before it reaches the edge the whole route may change.
export async function redirectExpedition(client: DbClient, data: GameData, army: Army, route: number[], pressOn: boolean | undefined): Promise<Army> {
  const expedition = army.raid?.expedition;
  if (!expedition) throw new RuleError('That army is on no expedition');
  if (expedition.outAt || army.status === 'returning' || army.status === 'done') throw new RuleError('They are on their way home already');
  const fixed = expedition.edgeAt ? expedition.route.slice(0, expedition.at + 2) : [];
  if (route.length < fixed.length || fixed.some((c, i) => route[i] !== c)) throw new RuleError('The places it has been, and the one it is on its way to, stay on its route');
  const map = frontMap(data, expedition.input);
  const problem = routeProblem(map, route);
  if (problem) throw new RuleError(problem);
  const next: Army = { ...army, raid: { ...army.raid!, depth: route.length, expedition: { ...expedition, route: [...route], pressOn: pressOn ?? expedition.pressOn ?? false } } };
  await saveArmy(client, next);
  return next;
}

// Turned back by its owner beyond the edge: out the way it came from the
// last place it reached, then home. (On its way to the edge it is called
// home as any army.)
export async function endExpedition(client: DbClient, data: GameData, world: World, army: Army, at: Date): Promise<Army> {
  const expedition = army.raid?.expedition;
  if (!expedition?.edgeAt || army.status !== 'stationed') throw new RuleError('That army is not beyond the edge');
  if (expedition.outAt) throw new RuleError('They are on their way home already');
  await turnBack(client, data, world, army, at);
  return loadArmy(client, army.id);
}

// The expedition turns back: out the way it came, then home.
export async function turnBack(client: DbClient, data: GameData, world: World, army: Army, at: Date): Promise<void> {
  const expedition = army.raid!.expedition!;
  const map = frontMap(data, expedition.input);
  const back = expedition.route.slice(0, Math.max(0, expedition.at) + 1);
  const hours = expedition.at < 0 ? 0 : routeHours(data, map, back, await paceOf(client, data, army)).out;
  const outAt = new Date(at.getTime() + hoursToMs(hours, world.speed));
  await saveArmy(client, { ...army, raid: { ...army.raid!, expedition: { ...expedition, outAt: outAt.toISOString() } } });
  await scheduleEvent(client, world.id, outAt, 'expedition_home', { armyId: army.id });
}

export const frontMapHandlers: HandlerRegistry = {
  // The army reaches the next cell of its route: a patrol on the path, a
  // sally if spotted on the way, then the place there.
  async expedition_step({ client, data, world }, event) {
    const { armyId, step } = expeditionStepPayload.parse(event.payload);
    const loaded = await loadArmy(client, armyId).catch(() => null);
    const expedition0 = loaded?.raid?.expedition;
    if (!loaded || !expedition0 || loaded.status !== 'stationed' || loaded.orders !== 'raid' || expedition0.at + 1 !== step || expedition0.outAt) return;
    const at = event.dueAt;
    let army: Army = loaded;
    let expedition: ArmyExpedition = expedition0;
    const map = frontMap(data, expedition.input);
    const cellId = expedition.route[step]!;
    const cell = map.cells[cellId]!;
    const from = step === 0 ? null : expedition.route[step - 1]!;
    const lines: string[] = [];
    let beaten = false;
    const seed = (world.seed ^ Math.imul(army.id + 1, 0x51ed27) ^ Math.imul(step + 1, 0x2f6b)) >>> 0;
    const save = (a: Army, e: ArmyExpedition): Army => ({ ...a, raid: { ...a.raid!, expedition: e } });

    // A patrol waiting on the path.
    if (from !== null) {
      const path = pathIndex(map, from, cellId);
      const patrol = map.patrols.find((p) => p.path === path && !expedition.patrols.includes(p.id));
      if (patrol && !opened(map, expedition, cellId)) {
        expedition = { ...expedition, patrols: [...expedition.patrols, patrol.id] };
        const stage: RaidStage = { stage: cell.band, name: 'Patrol', kind: 'patrol', stronghold: false, field: null, enemy: patrol.units };
        const fought = await fight(client, data, world, save(army, expedition), stage, at, { id: army.id * 8 + 3 + step * 128 });
        army = fought.army;
        lines.push(fought.won ? `It broke a patrol on the way (${fought.kills} fell).` : 'A patrol on the way beat it.');
        if (fought.won) await angerFront(client, data, world, map.front, data.raids.hatred.perBattle, at);
        beaten = !fought.won;
      }
    }

    // Spotted on the way by the places around: a sally from the nearest.
    if (!beaten) {
      const rules = data.enemyLands.frontMap.spotting;
      const gone = new Set([...expedition.sacked, cellId]);
      const watchers = watchersNear(map, cellId, rules.range, gone);
      const most = Math.max(0, ...watchers.map((w) => w.scouts));
      const chance = spotChance(data, most, scoutsIn(data, army.units));
      const hours = Math.ceil(legHours(data, map, from, cellId, data.enemyLands.frontMap.paths.pace, true));
      const rng = createRng(seed);
      let spotted = false;
      for (let h = 0; h < hours && !spotted; h++) spotted = rng() < chance;
      const source = spotted ? sallySource(map, cellId, rules.sallyRange, new Set([...expedition.sallied, ...gone])) : null;
      if (source) {
        const home = garrisonNow(expedition, source);
        const sally = shareOf(home, rules.sallyShare);
        const stage: RaidStage = { stage: source.band, name: source.name, kind: 'sally', stronghold: false, field: null, enemy: sally };
        const fought = await fight(client, data, world, save(army, expedition), stage, at, { id: army.id * 8 + 6 + step * 128 });
        army = fought.army;
        expedition = army.raid!.expedition!;
        // Who sallied and lived goes back; the place keeps the rest.
        const left: Record<string, number> = {};
        for (const [unit, n] of Object.entries(home)) {
          const now = n - (sally[unit] ?? 0) + (fought.enemyLeft[unit] ?? 0);
          if (now > 0) left[unit] = now;
        }
        expedition = { ...expedition, sallied: [...expedition.sallied, source.id], left: { ...expedition.left, [String(source.id)]: left } };
        lines.push(fought.won ? `Spotted on the way, it beat a sally from the ${source.name}.` : `Spotted on the way, a sally from the ${source.name} beat it.`);
        if (fought.won) await angerFront(client, data, world, map.front, data.raids.hatred.perBattle, at);
        beaten = !fought.won;
      }
    }

    expedition = { ...(army.raid!.expedition ?? expedition), ...expedition, at: step, reached: [...expedition.reached, at.toISOString()] };
    army = save(army, expedition);

    // The place there.
    let finds: string[] = [];
    if (!beaten && cell.kind && !cell.ruin && !expedition.sacked.includes(cellId)) {
      let enemy: Units = garrisonNow(expedition, cell);
      let muster: Awaited<ReturnType<typeof musterTroops>> = null;
      if (cell.kind === 'muster') {
        muster = await musterTroops(client, data, world, map.front, at);
        enemy = muster?.units ?? {};
      }
      if (total(enemy) === 0) {
        // Nobody there: it breaks in and takes what is left.
        const done = await sacked(client, data, world, army, map, cell, expedition, at);
        expedition = done.expedition;
        finds = done.finds;
        lines.push(`The ${cell.name} stood empty.${done.told}`);
      } else {
        const seat = cell.kind === 'seat';
        const stage: RaidStage = { stage: cell.band, name: cell.name, stronghold: seat, field: null, enemy };
        const fought = await fight(client, data, world, army, stage, at, {
          id: army.id * 8 + 1 + step * 128,
          ...(seat ? {} : { wallDefense: siegeWallDefense(data, cell.wallTier > 0 ? [{ tier: cell.wallTier }] : []) }),
          enemyFactors: championFactors(data, cell.champion),
        });
        army = fought.army;
        expedition = army.raid!.expedition!;
        if (muster) {
          // Its dead are gone from the horde for good.
          const killed = (unit: string) => Math.max(0, (enemy[unit] ?? 0) - (fought.enemyLeft[unit] ?? 0));
          const rest: Record<string, number> = {};
          for (const [unit, n] of Object.entries(muster.wave.composition)) if (n - killed(unit) > 0) rest[unit] = n - killed(unit);
          if (!Object.keys(rest).length) {
            await endWave(client, muster.wave.id, 'dispersed', at);
            await announceNext(client, data, world);
          } else {
            await setWaveStrength(client, muster.wave.id, rest);
          }
          await notifyWorld(client, { worldId: world.id, type: 'waves' });
        }
        if (fought.won) {
          await angerFront(client, data, world, map.front, data.raids.hatred.perBattle + (seat ? data.raids.hatred.stronghold : 0), at);
          const done = await sacked(client, data, world, army, map, cell, expedition, at);
          expedition = done.expedition;
          finds = done.finds;
          lines.push(`It ${seat ? 'sacked' : 'stormed'} the ${cell.name}${cell.champion ? `, and ${cell.champion.name} fell` : ''}.${done.told}`);
        } else {
          // What is left of the garrison holds.
          expedition = { ...expedition, left: { ...expedition.left, [String(cell.id)]: fought.enemyLeft } };
          lines.push(`It was beaten at the ${cell.name}.`);
          beaten = true;
        }
      }
      if (finds.length) army = { ...army, raid: { ...army.raid!, finds: [...army.raid!.finds, ...finds] } };
    }
    army = save(army, expedition);

    // At its route's end, pressing on: the weakest road ahead, toward the seat.
    if (!beaten && step === expedition.route.length - 1 && expedition.pressOn) {
      const next = pressOnTo(map, expedition, cellId);
      if (next !== null) {
        expedition = { ...expedition, route: [...expedition.route, next] };
        army = save(army, expedition);
      }
    }
    const last = step === expedition.route.length - 1;
    const over = beaten || last || total(combatants(data, army.units)) === 0;
    if (over) await turnBack(client, data, world, army, at);
    else {
      const fed = army.raid!.battles.length > (loaded.raid!.battles.length ?? 0);
      if (fed) army = await planHunger(client, data, world, army, at);
      else await saveArmy(client, army);
      const nextCell = expedition.route[step + 1]!;
      const ms = hoursToMs(legHours(data, map, cellId, nextCell, await paceOf(client, data, army), opened(map, expedition, nextCell)), world.speed);
      await scheduleEvent(client, world.id, new Date(at.getTime() + ms), 'expedition_step', { armyId: army.id, step: step + 1 });
    }
    if (lines.length || over) {
      const front = map.front;
      await tell(client, world, army.ownerAccountId, {
        kind: 'battle_result',
        tier: over ? 'push' : 'digest',
        title: beaten ? 'Your expedition was beaten in the enemy lands' : over ? 'Your expedition turns for home' : 'Your expedition marches on',
        body: '{lines}{found}',
        vars: { lines: lines.join(' '), found: finds.length ? ` It found ${finds.join(', ')}.` : '', front },
      }, at);
    }
    await notifyWorld(client, { worldId: world.id, type: 'armies' });
    await notifyWorld(client, { worldId: world.id, type: 'battles' });
  },

  // Out at the edge again: it marches home.
  async expedition_home({ client, data, world }, event) {
    const { armyId } = expeditionHomePayload.parse(event.payload);
    const army = await loadArmy(client, armyId).catch(() => null);
    const expedition = army?.raid?.expedition;
    if (!army || !expedition?.outAt || new Date(expedition.outAt).getTime() !== event.dueAt.getTime() || army.status !== 'stationed') return;
    await sendHome(client, world, army, event.dueAt, data);
    await notifyWorld(client, { worldId: world.id, type: 'armies' });
  },
};

// A front's hordes, smaller for its towns in ruins (frontMap.effects.town).
export function ruinCut(data: GameData, world: Pick<World, 'frontMaps' | 'frontStates'>, front: string, at: Date): number {
  const rules = data.enemyLands.frontMap.effects.town;
  if (!world.frontMaps || !rules.on) return 0;
  return Math.min(rules.maxCut, rules.waveCut * townsInRuins(frontStateOf(world.frontStates, front), at));
}

// Until when a front sends no horde, its seat sacked (null: it may).
export function seatQuietUntil(data: GameData, world: Pick<World, 'frontMaps' | 'frontStates' | 'speed'>, front: string): Date | null {
  const rules = data.enemyLands.frontMap.effects.seat;
  const sacked = frontStateOf(world.frontStates, front).seatSackedAt;
  if (!world.frontMaps || !rules.on || !sacked) return null;
  return new Date(new Date(sacked).getTime() + (rules.quietHours * MS_PER_HOUR) / world.speed);
}
