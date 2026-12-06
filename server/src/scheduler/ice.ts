// Frozen lakes on the scheduler (data/seasons.json ice, sim/ice.ts): an army
// or a horde whose road goes over the ice is looked at as it steps onto it
// (army_ice, wave_ice). An army crosses whole: it may fall through and
// drown, all of it. A horde crosses in parties: those that fall through
// are gone, and the rest go on.
import { crossingSpell } from '../sim/crossing.js';
import { z } from 'zod';
import type { GameData } from '../data/index.js';
import { loadArmy, type Army } from '../db/armies.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { loadLand } from '../db/rivers.js';
import { loadVillage } from '../db/villages.js';
import { endWave, loadWave, setWaveStrength, type Wave } from '../db/waves.js';
import { listMembers, type World } from '../db/worlds.js';
import { total } from '../sim/battle.js';
import { drowns, hordeParties, iceSeed, iceSteps, iceUntil, partiesLost } from '../sim/ice.js';
import { frozenLand, type Land } from '../sim/land.js';
import { reversedRoute } from '../sim/logistics.js';
import { endArmy } from './armies.js';
import { afterErrand } from './bridgeQuests.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { tell } from './notices.js';

const iceArmyPayload = z.object({ armyId: z.number().int(), arrive: z.number(), tiles: z.number().int() });
const iceWavePayload = z.object({ waveId: z.number().int(), arrive: z.number(), tiles: z.number().int() });

// The world's land with its lakes as they are at `at`.
export async function landAt(client: DbClient, data: GameData, world: World, at: Date): Promise<Land> {
  return frozenLand(await loadLand(client, world.id), iceUntil(data, world, at));
}

// A horde come off a temporary bridge or out of a lake it swam by `at`
// (sim/crossing.ts): how much weaker it fights its battle, and until when.
export async function hordeCrossing(client: DbClient, data: GameData, world: World, wave: Wave, at: Date): Promise<{ weakness: number; until: string } | undefined> {
  if (!wave.path) return undefined;
  const spell = crossingSpell(data, await landAt(client, data, world, at), wave.path, wave.spawnAt, at, world.speed);
  return spell ? { weakness: spell.weakness, until: spell.until.toISOString() } : undefined;
}

// An army told to cross the ice that has a frozen lake ahead on its road
// (`land`, the land it was routed over): looked at as it steps onto the
// first, for every lake hex still ahead.
export async function planArmyIce(client: DbClient, world: World, army: Army, land: Land, at: Date): Promise<void> {
  if (!army.crossIce || land.iceUntil === undefined) return;
  const returning = army.status === 'returning';
  const road = returning ? reversedRoute(army.path) : army.path;
  const base = (returning ? army.leavesAt! : army.departsAt).getTime();
  const ahead = iceSteps(land, road).filter((i) => base + road[i]!.atMs >= at.getTime());
  if (ahead.length === 0) return;
  const arrive = (returning ? army.returnsAt! : army.arrivesAt).getTime();
  await scheduleEvent(client, world.id, new Date(base + road[ahead[0]!]!.atMs), 'army_ice', { armyId: army.id, arrive, tiles: ahead.length });
}

// A horde with frozen lakes ahead on its road: looked at as its first party
// steps onto the first.
export async function planWaveIce(client: DbClient, data: GameData, world: World, waveId: number, at: Date): Promise<void> {
  const wave = await loadWave(client, waveId);
  if (wave.status !== 'marching' || !wave.path || !wave.arrivesAt) return;
  const land = await landAt(client, data, world, at);
  if (land.iceUntil === undefined) return;
  const base = wave.spawnAt.getTime();
  const ahead = iceSteps(land, wave.path).filter((i) => base + wave.path![i]!.atMs >= at.getTime());
  if (ahead.length === 0) return;
  await scheduleEvent(client, world.id, new Date(base + wave.path[ahead[0]!]!.atMs), 'wave_ice', { waveId, arrive: wave.arrivesAt.getTime(), tiles: ahead.length });
}

// When the event comes, minutes since the epoch: one more input to the roll.
function minutes(at: Date): number {
  return Math.floor(at.getTime() / 60_000);
}

export const iceHandlers: HandlerRegistry = {
  async army_ice({ client, data, world }, event) {
    const payload = iceArmyPayload.parse(event.payload);
    const army = await loadArmy(client, payload.armyId).catch(() => null);
    if (!army || (army.status !== 'marching' && army.status !== 'returning')) return;
    const arrive = army.status === 'returning' ? army.returnsAt?.getTime() : army.arrivesAt.getTime();
    if (arrive !== payload.arrive) return;
    const units = total(army.units);
    if (!drowns(data, units, payload.tiles, iceSeed(world.seed, army.id, minutes(event.dueAt)))) return;
    const name = (await loadVillage(client, army.homeVillageId).catch(() => null))?.name ?? '';
    await endArmy(client, data, world, army, event.dueAt);
    await tell(client, world, army.ownerAccountId, {
      kind: 'battle_result',
      tier: 'push',
      title: 'An army from {village} fell through the ice',
      body: 'The lake gave way under all {units} of them; none came back.',
      vars: { village: name, units },
    }, event.dueAt);
    await notifyWorld(client, { worldId: world.id, type: 'armies' });
  },

  async wave_ice({ client, data, world }, event) {
    const payload = iceWavePayload.parse(event.payload);
    const wave = await loadWave(client, payload.waveId);
    if (wave.status !== 'marching' || wave.arrivesAt?.getTime() !== payload.arrive) return;
    const units = total(wave.composition);
    const { count } = hordeParties(data, units);
    const lost = partiesLost(data, units, payload.tiles, iceSeed(world.seed, wave.id, minutes(event.dueAt)));
    if (lost === 0) return;
    let drowned = units;
    if (lost >= count) {
      await endWave(client, wave.id, 'dispersed', event.dueAt);
      if (wave.errand) await afterErrand(client, data, world, wave, 'dispersed', event.dueAt);
    } else {
      const rest: Record<string, number> = {};
      drowned = 0;
      for (const [unit, n] of Object.entries(wave.composition)) {
        const gone = Math.floor((n * lost) / count);
        drowned += gone;
        if (n - gone > 0) rest[unit] = n - gone;
      }
      await setWaveStrength(client, wave.id, rest);
    }
    for (const member of await listMembers(client, world.id)) {
      await tell(client, world, member.accountId, {
        kind: 'event',
        tier: 'digest',
        title: 'A horde fell through the ice',
        body: '{units} of the {front} drowned crossing a frozen lake.',
        vars: { units: drowned, front: wave.front },
      }, event.dueAt);
    }
    await notifyWorld(client, { worldId: world.id, type: 'waves' });
  },
};
