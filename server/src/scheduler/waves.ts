// Wave lifecycle on the scheduler: scheduled → (wave_spawn) marching →
// (wave_arrive) battling at a village or the Holy City → defeated, or on
// winning a raid or a raze (horde.ts) and onward until its rampage clock
// runs out and it settles into a camp. A spawn also plans the next wave, so `waves.upcoming` waves are
// always announced ahead.
import { ruinCut, seatQuietUntil } from './frontMaps.js';
import { shareOf } from '../sim/enemyForces.js';
import type { WallRing } from './edgeWalls.js';
import { hordeLureFor } from './pvp.js';
import { assignLeader } from './leaders.js';
import { loadLand } from '../db/rivers.js';
import { landAt, planWaveIce } from './ice.js';
import { iceUntil } from '../sim/ice.js';
import { frozenLand } from '../sim/land.js';
import { z } from 'zod';
import type { GameData, TerrainId } from '../data/index.js';
import type { Front } from '../sim/mapgen.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { listVillages, loadVillage } from '../db/villages.js';
import { endWave, insertWave, isWrath, lastWave, loadWave, markDispersed, markMarching, markStruck, setWaveHatred, setWaveStrength, type Wave } from '../db/waves.js';
import { addAggro, addFrontHatred, drainFrontHatred, scaleAggro, getWorld, hordeFloor, listMembers, loadHexes, quietWindow, raiseHordeFloor, type World } from '../db/worlds.js';
import { hatredCrossings, planMarch, planWave, routeFrom, rngFor, spawnTime, splitBand, threatOf, waveHexAt, waveLevel, type March, type PathStep, type PlannedWave, type Target, type WaveContext } from '../sim/waves.js';
import { decayFear, loadFear } from '../db/fear.js';
import { findBridge } from '../db/bridges.js';
import { stagesStanding } from '../sim/bridge.js';
import { fighters } from '../sim/armies.js';
import { afterQuiet, capHorde, drawBlessings, hordeFloorPower, hordePower, liftHorde, presetOf, unitPower, waveFactor, type GroupPower } from '../sim/difficulty.js';
import { slotCap } from '../sim/slots.js';
import { unitsFed } from '../sim/village.js';
import { fieldArmies } from '../db/armies.js';
import { hex } from '../sim/hex.js';
import { startBattle } from './battles.js';
import { beginRampage, joinHordeBattle, moveOn, startHolyCityBattle } from './horde.js';
import { campsJoin } from './camps.js';
import { planWaveWarning } from './notices.js';
import { outpostSites, planRaids } from './outposts.js';
import { planIntercepts } from './field.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { afterErrand } from './bridgeQuests.js';
import { avatarTargets } from './horde.js';
import { lastingHatred } from './blessings.js';
import { callGarrisonHome } from './armies.js';
import { readyRetaliation, sendRetaliationsWith } from './retaliation.js';

const MS_PER_HOUR = 3_600_000;

export const wavePayload = z.object({ waveId: z.number().int() });
export type WavePayload = z.infer<typeof wavePayload>;

export async function waveContext(client: DbClient, world: World): Promise<WaveContext> {
  if (!world.startedAt) throw new Error(`World ${world.id} has not started`);
  return {
    seed: world.seed,
    activeFronts: world.activeFronts,
    playerCount: (await listMembers(client, world.id)).length,
    startedAt: world.startedAt,
    worldSpeed: world.speed,
    clockUtcOffset: world.clockUtcOffset,
  };
}

// What the group has built up, for wave sizes (difficulty.ts), against
// what it should have by a horde of `waveIndex` (its level, waveLevel).
export async function groupPower(client: DbClient, data: GameData, world: World, waveIndex: number): Promise<GroupPower> {
  const villages = (await listVillages(client, world.id)).filter((v) => !v.ruin);
  let armyPower = 0;
  for (const village of villages) {
    for (const [unit, n] of Object.entries(fighters(data, unitsFed(village.state)))) armyPower += n * unitPower(data, unit);
  }
  // Armies out on the map count too.
  for (const army of await fieldArmies(client, world.id)) {
    for (const [unit, n] of Object.entries(fighters(data, army.units))) armyPower += n * unitPower(data, unit);
  }
  const bridgeStages = stagesStanding(await findBridge(client, world.id));
  return { players: (await listMembers(client, world.id)).length, villages: villages.length, armyPower, waveIndex, bridgeStages };
}

// The most troops a horde sets out with (horde.json unitCap): that many
// times the army slots all the players' standing villages give.
export async function hordeUnitCap(client: DbClient, data: GameData, worldId: number): Promise<number> {
  const villages = (await listVillages(client, worldId)).filter((v) => v.ownerAccountId !== null && !v.ruin);
  return Math.round(data.horde.unitCap.perArmySlot * slotCap(data, villages));
}

async function announceWave(
  client: DbClient,
  data: GameData,
  world: World,
  ctx: WaveContext,
  index: number,
  previousSpawnAt: Date | null,
): Promise<Wave> {
  const bridgeStages = stagesStanding(await findBridge(client, world.id));
  const alongside = previousSpawnAt ? await wavesSettingOut(client, world.id, previousSpawnAt) : [];
  // Higher titles' hordes come sooner (difficulty.json spawnGap).
  const timed: WaveContext = { ...ctx, bridgeStages, alongside, spawnGap: presetOf(data, world.difficulty).spawnGap };
  const level = waveLevel(data, ctx, spawnTime(data, timed, index, previousSpawnAt));
  const power = await groupPower(client, data, world, level);
  const sizeFactor = waveFactor(data, world.difficulty, power);
  const planned = planWave(data, { ...timed, sizeFactor }, index, previousSpawnAt);
  // Never weaker than the floor (difficulty.json hordeFloor): its share of
  // the group's military power, or the strongest horde lifted to it so far.
  const needed = Math.max(hordeFloorPower(data, power), await hordeFloor(client, world.id));
  const raised = liftHorde(data, planned.front, planned.composition, needed);
  // No more troops than the players' army slots allow (horde.json unitCap):
  // its power beyond that comes in better troops.
  const composition = capHorde(data, planned.front, raised, await hordeUnitCap(client, data, world.id));
  const lifted = hordePower(data, planned.front, raised) > hordePower(data, planned.front, planned.composition);
  if (lifted) await raiseHordeFloor(client, world.id, hordePower(data, planned.front, composition));
  // A higher title's dark blessings.
  const blessings = drawBlessings(data, world.difficulty, planned.front, rngFor(world.seed, index, 0xb1e5));
  const wave = await insertWave(client, world.id, { ...planned, composition, threat: threatOf(data, composition), blessings });
  const payload: WavePayload = { waveId: wave.id };
  await scheduleEvent(client, world.id, wave.spawnAt, 'wave_spawn', payload);
  return wave;
}

// The fronts of the hordes (not bands, not Ritual Night's) setting out at `at`.
async function wavesSettingOut(client: DbClient, worldId: number, at: Date): Promise<Front[]> {
  const { rows } = await client.query<{ front: Front }>(
    'SELECT front FROM waves WHERE world_id = $1 AND band_of IS NULL AND NOT ritual AND spawn_at = $2 ORDER BY index',
    [worldId, at],
  );
  return rows.map((r) => r.front);
}

// A horde wiped out before it set out (a strike on its encampment): the
// next one is announced in its place, so as many stay announced ahead.
export async function announceNext(client: DbClient, data: GameData, world: World): Promise<void> {
  if ((await getWorld(client, world.id)).ritualAt) return;
  const last = await lastWave(client, world.id);
  if (!last || last.ritual) return;
  await announceWave(client, data, world, await waveContext(client, world), last.index + 1, last.spawnAt);
}

// Called when a world starts.
export async function announceFirstWaves(client: DbClient, data: GameData, world: World): Promise<void> {
  const ctx = await waveContext(client, world);
  let previous: Date | null = null;
  for (let index = 0; index < data.waves.upcoming; index++) {
    previous = (await announceWave(client, data, world, ctx, index, previous)).spawnAt;
  }
}

function asPlanned(wave: Wave): PlannedWave {
  return {
    index: wave.index,
    front: wave.front,
    spawnAt: wave.spawnAt,
    composition: wave.composition,
    threat: wave.threat,
    stance: wave.stance,
  };
}

// Fear as this world's hordes heed it (Story hordes don't learn).
export async function fearOf(client: DbClient, data: GameData, world: World): Promise<Map<string, number>> {
  const weight = presetOf(data, world.difficulty).fearWeight;
  return new Map([...(await loadFear(client, world.id)).entries()].map(([key, value]) => [key, value * weight]));
}

// A march arriving in the group's quiet hours waits outside until they end.
export function holdForQuiet<M extends { path: readonly PathStep[]; arrivesAt: Date }>(world: World, spawnAt: Date, march: M): M {
  const at = afterQuiet(quietWindow(world), march.arrivesAt);
  const delay = at.getTime() - march.arrivesAt.getTime();
  if (delay <= 0) return march;
  const path = march.path.map((s, i) => (i === march.path.length - 1 ? { ...s, atMs: at.getTime() - spawnAt.getTime() } : s));
  return { ...march, path, arrivesAt: at };
}

// Where each scheduled wave is expected to go: its march planned as at
// spawn, from today's villages and fear (it is planned again, for real, when
// it sets out, so the forecast can still change). By wave id.
export async function forecastMarches(client: DbClient, data: GameData, world: World, waves: readonly Wave[]): Promise<Map<number, March>> {
  const forecasts = new Map<number, March>();
  const scheduled = waves.filter((w) => w.status === 'scheduled');
  if (scheduled.length === 0) return forecasts;
  const terrain = await loadLand(client, world.id);
  const all = await listVillages(client, world.id);
  const villages = all.filter((v) => !v.ruin).map((v) => ({ id: v.id, q: v.q, r: v.r }));
  const outposts = outpostSites(all);
  const fear = await fearOf(client, data, world);
  for (const wave of scheduled) {
    const lure = await hordeLureFor(client, data, world, wave.front);
    try {
      const march = planMarch(data, {
        terrain: frozenLand(terrain, iceUntil(data, world, wave.spawnAt)),
        radius: world.radius ?? 0,
        wave: asPlanned(wave),
        villages,
        seed: world.seed,
        departAt: wave.spawnAt,
        worldSpeed: world.speed,
        fear,
        outposts,
        lure,
      });
      forecasts.set(wave.id, holdForQuiet(world, wave.spawnAt, march));
    } catch {
      // No way through from its front today: nothing to forecast.
    }
  }
  return forecasts;
}

// A front grows to hate (horde.json hatred): its next horde to set out takes
// all of it. Each time the front's hatred passes another whole 100%, its next
// horde yet to set out sends out a band of its troops.
export async function angerFront(client: DbClient, data: GameData, world: World, front: Front, amount: number, at: Date, who: number | null = null): Promise<void> {
  if (amount <= 0) return;
  // The player whose deed it was: the front's hordes go for them first.
  if (who !== null) await addAggro(client, world.id, who, front, amount);
  const before = await addFrontHatred(client, world.id, front, amount);
  const { rows } = await client.query<{ id: number }>(
    `SELECT id FROM waves WHERE world_id = $1 AND front = $2 AND status = 'scheduled' AND band_of IS NULL ORDER BY spawn_at, id LIMIT 1`,
    [world.id, front],
  );
  const waveId = rows[0]?.id;
  for (let i = waveId === undefined ? 0 : hatredCrossings(before, before + amount); i > 0; i--) {
    const wave = await loadWave(client, waveId!);
    const split = splitBand(wave.composition, data.horde.hatred.bandShare);
    if (Object.keys(split.band).length === 0) break;
    await setWaveStrength(client, wave.id, split.rest);
    // A band comes at least as strong as one player's average (difficulty.json hordeFloor band).
    const band = liftHorde(data, wave.front, split.band, hordeFloorPower(data, await groupPower(client, data, world, wave.index), true));
    const planned: PlannedWave = { index: wave.index, front: wave.front, spawnAt: at, composition: band, threat: threatOf(data, band), stance: wave.stance, blessings: wave.blessings };
    const created = await insertWave(client, world.id, planned, false, wave.id);
    const payload: WavePayload = { waveId: created.id };
    await scheduleEvent(client, world.id, at, 'wave_spawn', payload);
  }
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
}

// A band sets out: from where its horde is (or the horde's wilds, if it
// hasn't set out) to the nearest player village, not the one the horde is
// after. With none to go to, it scatters.
async function sendBand(client: DbClient, data: GameData, world: World, band: Wave, at: Date): Promise<void> {
  const horde = await loadWave(client, band.bandOf!);
  const terrain = await landAt(client, data, world, at);
  const targets: Target[] = (await listVillages(client, world.id))
    .filter((v) => !v.ruin && v.ownerAccountId !== null && v.id !== horde.targetVillageId)
    .map((v) => ({ id: v.id, cell: hex(v.q, v.r) }));
  const from = horde.status === 'scheduled' ? null : waveHexAt(horde, at);
  let march: March | null = null;
  if (targets.length > 0 && from) {
    const route = routeFrom(data, {
      terrain,
      from,
      targets,
      front: band.front,
      composition: band.composition,
      rng: rngFor(world.seed, band.index, 0x7b),
      startMs: 0,
      baseAt: band.spawnAt.getTime(),
      worldSpeed: world.speed,
    });
    if (route) march = { spawn: from, targetVillageId: route.targetVillageId, path: route.path, arrivesAt: new Date(at.getTime() + route.arrivesMs) };
  } else if (targets.length > 0) {
    try {
      march = planMarch(data, { terrain, radius: world.radius ?? 0, wave: asPlanned(band), villages: [], seed: world.seed, departAt: at, worldSpeed: world.speed, targets });
    } catch {
      march = null;
    }
  }
  if (!march) {
    await endWave(client, band.id, 'dispersed', at);
    await notifyWorld(client, { worldId: world.id, type: 'waves' });
    return;
  }
  await markMarching(client, band.id, holdForQuiet(world, band.spawnAt, march));
  const payload: WavePayload = { waveId: band.id };
  await scheduleEvent(client, world.id, (await loadWave(client, band.id)).arrivesAt!, 'wave_arrive', payload);
  await planRaids(client, data, world, band.id);
  await planIntercepts(client, world, band.id);
  await planWaveIce(client, data, world, band.id, at);
  await planWaveWarning(client, data, world, band.id, at);
  await callGarrisonHome(client, data, world, (await loadWave(client, band.id)).targetVillageId, at);
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
}

// A horde on an errand (bridge.json) sets out from its front's wilds for
// its own target: a village, or the Holy City (a village gone, the Holy
// City). With no way there, it scatters.
async function sendErrand(client: DbClient, data: GameData, world: World, wave: Wave, at: Date): Promise<void> {
  const errand = wave.errand!;
  if (errand.kind === 'avatar' || errand.kind === 'leshen' || errand.kind === 'fled') return sendFromHex(client, data, world, wave, at);
  const village = errand.target === null ? null : await loadVillage(client, errand.target).catch(() => null);
  const target: Target = village && !village.ruin ? { id: village.id, cell: hex(village.q, village.r) } : { id: null, cell: hex(0, 0) };
  let march: March | null = null;
  try {
    march = planMarch(data, { terrain: await landAt(client, data, world, at), radius: world.radius ?? 0, wave: asPlanned(wave), villages: [], seed: world.seed, departAt: at, worldSpeed: world.speed, targets: [target] });
  } catch {
    march = null;
  }
  if (!march) {
    await endWave(client, wave.id, 'dispersed', at);
    await afterErrand(client, data, world, wave, 'dispersed', at);
    await notifyWorld(client, { worldId: world.id, type: 'waves' });
    return;
  }
  await markMarching(client, wave.id, holdForQuiet(world, wave.spawnAt, march));
  await scheduleEvent(client, world.id, (await loadWave(client, wave.id)).arrivesAt!, 'wave_arrive', { waveId: wave.id } satisfies WavePayload);
  await planRaids(client, data, world, wave.id);
  await planIntercepts(client, world, wave.id);
  await planWaveIce(client, data, world, wave.id, at);
  await planWaveWarning(client, data, world, wave.id, at);
  await callGarrisonHome(client, data, world, (await loadWave(client, wave.id)).targetVillageId, at);
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
}

// A horde on an errand sets out at once (those who fled a burnt camp).
export async function setOutNow(client: DbClient, data: GameData, world: World, waveId: number, at: Date): Promise<void> {
  const wave = await loadWave(client, waveId);
  if (wave.status === 'scheduled' && wave.errand !== null) await sendErrand(client, data, world, wave, at);
}

// The Avatar of Černobog rises where its cultists stood (and those who fled
// a burnt camp set out from where it stood) and marches on the villages,
// choosing as a horde does; with none to reach, it sinks away.
async function sendFromHex(client: DbClient, data: GameData, world: World, wave: Wave, at: Date): Promise<void> {
  const from = hex(wave.errand!.from!.q, wave.errand!.from!.r);
  // The Avatar goes for every village before the Holy City; those who fled a
  // burnt camp for the villages alone.
  const villages = await listVillages(client, world.id);
  const targets: Target[] =
    isWrath(wave)
      ? avatarTargets(villages)
      : villages.filter((v) => !v.ruin && v.ownerAccountId !== null).map((v) => ({ id: v.id, cell: hex(v.q, v.r) }));
  const route = targets.length
    ? routeFrom(data, {
        terrain: await landAt(client, data, world, at),
        from,
        targets,
        front: wave.front,
        composition: wave.composition,
        rng: rngFor(world.seed, wave.index, wave.errand!.kind === 'fled' ? 0xf7 : 0xa7),
        startMs: 0,
        baseAt: at.getTime(),
        worldSpeed: world.speed,
      })
    : null;
  if (!route) {
    await endWave(client, wave.id, 'dispersed', at);
    await notifyWorld(client, { worldId: world.id, type: 'waves' });
    return;
  }
  const march: March = { spawn: from, targetVillageId: route.targetVillageId, path: route.path, arrivesAt: new Date(at.getTime() + route.arrivesMs) };
  // Those who fled a fire wait out the group's quiet hours like any horde.
  await markMarching(client, wave.id, wave.errand!.kind === 'fled' ? holdForQuiet(world, wave.spawnAt, march) : march);
  await scheduleEvent(client, world.id, (await loadWave(client, wave.id)).arrivesAt!, 'wave_arrive', { waveId: wave.id } satisfies WavePayload);
  await planRaids(client, data, world, wave.id);
  await planIntercepts(client, world, wave.id);
  await planWaveIce(client, data, world, wave.id, at);
  await planWaveWarning(client, data, world, wave.id, at);
  await callGarrisonHome(client, data, world, (await loadWave(client, wave.id)).targetVillageId, at);
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
}

// A horde reaches its target (or, besieging it, the walls on its edge:
// `outer`, the battle's outer wall line): it joins a battle another horde
// already fights there, or fights its own.
export async function arrive(client: DbClient, data: GameData, world: World, wave: Wave, at: Date, outer: readonly WallRing[] = []): Promise<void> {
  const target = wave.targetVillageId !== null ? await loadVillage(client, wave.targetVillageId) : null;
  if (await joinHordeBattle(client, data, world, wave, target ? hex(target.q, target.r) : hex(0, 0), at)) return;
  await beginRampage(client, data, world, wave, at);
  if (target) {
    if (target.ruin) {
      // Another horde got here first: nothing left to fight for.
      await markStruck(client, wave.id, target.id);
      await moveOn(client, data, world, wave.id, hex(target.q, target.r), at);
    } else {
      await startBattle(client, data, world, wave, target.id, at, outer);
    }
  } else {
    await startHolyCityBattle(client, data, world, wave, at, outer);
  }
  await notifyWorld(client, { worldId: world.id, type: 'waves' });
}

export const waveHandlers: HandlerRegistry = {
  async wave_spawn({ client, data, world }, event) {
    let wave = await loadWave(client, wavePayload.parse(event.payload).waveId);
    if (wave.status !== 'scheduled') return;
    if (wave.errand?.kind === 'retaliation') {
      const ready = await readyRetaliation(client, data, world, wave, event.dueAt);
      return ready ? sendErrand(client, data, world, ready, event.dueAt) : undefined;
    }
    if (wave.errand !== null) return sendErrand(client, data, world, wave, event.dueAt);
    if (wave.bandOf !== null) return sendBand(client, data, world, wave, event.dueAt);
    // Front maps: its seat sacked, the front sends no horde for a while;
    // its towns in ruins, it comes the smaller.
    const quiet = wave.ritual ? null : seatQuietUntil(data, world, wave.front);
    if (quiet && quiet.getTime() > event.dueAt.getTime()) {
      await client.query('UPDATE waves SET spawn_at = $2 WHERE id = $1', [wave.id, quiet]);
      await scheduleEvent(client, world.id, quiet, 'wave_spawn', { waveId: wave.id } satisfies WavePayload);
      await notifyWorld(client, { worldId: world.id, type: 'waves' });
      return;
    }
    const cut = ruinCut(data, world, wave.front, event.dueAt);
    if (cut > 0) await setWaveStrength(client, wave.id, shareOf(wave.composition, 1 - cut));
    // It takes all of its front's hatred, and what the blessings set for good.
    await setWaveHatred(client, wave.id, (await drainFrontHatred(client, world.id, wave.front)) + lastingHatred(data, world, wave.front));
    // The front's leader takes its head, if free to.
    await assignLeader(client, data, world, wave, event.dueAt);
    // Camps of its front send part of themselves along.
    await campsJoin(client, data, world, wave);
    wave = await loadWave(client, wave.id);

    // Old memories fade as a new horde sets out, and its front's grudges.
    await decayFear(client, world.id, data.horde.fear.decayPerWave, data.horde.fear.minimum);
    await scaleAggro(client, world.id, null, wave.front, data.horde.aggro.decayPerWave);
    const terrain = await landAt(client, data, world, event.dueAt);
    const all = await listVillages(client, world.id);
    const villages = all.filter((v) => !v.ruin).map((v) => ({ id: v.id, q: v.q, r: v.r }));
    const march = planMarch(data, {
      terrain,
      radius: world.radius ?? 0,
      wave: asPlanned(wave),
      villages,
      seed: world.seed,
      departAt: event.dueAt,
      worldSpeed: world.speed,
      fear: await fearOf(client, data, world),
      outposts: outpostSites(all),
      lure: await hordeLureFor(client, data, world, wave.front),
    });
    await markMarching(client, wave.id, holdForQuiet(world, wave.spawnAt, march));
    const payload: WavePayload = { waveId: wave.id };
    await scheduleEvent(client, world.id, (await loadWave(client, wave.id)).arrivesAt!, 'wave_arrive', payload);
    await planRaids(client, data, world, wave.id);
    await planIntercepts(client, world, wave.id);
    await planWaveIce(client, data, world, wave.id, event.dueAt);
    await planWaveWarning(client, data, world, wave.id, event.dueAt);
    await callGarrisonHome(client, data, world, (await loadWave(client, wave.id)).targetVillageId, event.dueAt);
    // Retaliation hordes going with it set out now too (raids.json retaliation).
    await sendRetaliationsWith(client, world, wave.id, event.dueAt);

    // After Ritual Night is called, no more waves are announced.
    if (!wave.ritual && !(await getWorld(client, world.id)).ritualAt) {
      const last = (await lastWave(client, world.id))!;
      await announceWave(client, data, world, await waveContext(client, world), last.index + 1, last.spawnAt);
    }
    await notifyWorld(client, { worldId: world.id, type: 'waves' });
  },

  // At a village the horde fights its garrison; at the Holy City, its guard.
  // The rampage clock starts at the first target.
  async wave_arrive({ client, data, world }, event) {
    const wave = await loadWave(client, wavePayload.parse(event.payload).waveId);
    // A horde held up in a field battle arrives later than first planned.
    if (wave.status !== 'marching' || (wave.arrivesAt && event.dueAt < wave.arrivesAt)) return;
    await arrive(client, data, world, wave, event.dueAt);
  },

  // Hordes that camped at the Holy City before it had a guard.
  async wave_disperse({ client, world }, event) {
    const wave = await loadWave(client, wavePayload.parse(event.payload).waveId);
    if (wave.status !== 'arrived') return;
    await markDispersed(client, wave.id);
    await notifyWorld(client, { worldId: world.id, type: 'waves' });
  },
};
