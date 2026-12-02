// The caretaker (orders.json caretaker): a player who hasn't opened the
// world for `absentHours` real hours has their villages run for them every
// `everyHours` game hours (caretaker_turn) until they open it again; then
// they are told why it stepped in and what it did. caretaker_check watches
// for the absence: one per player, put off while they keep coming by.
import { z } from 'zod';
import type { GameData } from '../data/index.js';
import { listCamps } from '../db/camps.js';
import { countVillagesOwned } from '../db/expeditions.js';
import { notifyWorld } from '../db/notify.js';
import type { DbClient } from '../db/pool.js';
import { damagedRoads, standingRoads } from '../db/roads.js';
import { listSites } from '../db/sites.js';
import { listVillages, saveVillageState, type Village } from '../db/villages.js';
import { listMembers, loadHexes, setCaretaker, setLastSeen, type CaretakerLog, type Member, type World } from '../db/worlds.js';
import { InsufficientResourcesError, amountsAt, RESOURCE_KINDS } from '../sim/resources.js';
import { RuleError } from '../errors.js';
import { fighters } from '../sim/armies.js';
import { recommendedGarrison } from '../sim/expansion.js';
import { hex, hexDistance, hexKey, type Hex } from '../sim/hex.js';
import { rebuildsFree } from '../sim/horde.js';
import { roadLink } from '../sim/land.js';
import { batchCompletesAt } from '../sim/training.js';
import { claimOutpost, completeTraining, HALL, outpostHex, outpostLimit, outpostPlots, queueBuild, queueTraining, unitsFed, type VillageState } from '../sim/village.js';
import { scheduleEvent, type HandlerRegistry } from './events.js';
import { startRebuild } from './horde.js';
import { tell } from './notices.js';

const caretakerPayload = z.object({ accountId: z.number().int() });

function absentMs(data: GameData): number {
  return data.orders.caretaker.absentHours * 3_600_000;
}

function everyMs(data: GameData, world: World): number {
  return Math.round((data.orders.caretaker.everyHours * 3_600_000) / world.speed);
}

// Watches for a player's absence from `from` (on joining a run, or coming back).
export async function watchAbsence(client: DbClient, data: GameData, world: World, accountId: number, from: Date): Promise<void> {
  await scheduleEvent(client, world.id, new Date(from.getTime() + absentMs(data)), 'caretaker_check', { accountId });
}

// A player opens the world: seen now. Back from an absence, they hear what
// the caretaker did and take over again.
export async function markSeen(client: DbClient, data: GameData, world: World, accountId: number, at: Date): Promise<void> {
  const member = (await listMembers(client, world.id)).find((m) => m.accountId === accountId);
  if (!member) return;
  await setLastSeen(client, world.id, accountId, at);
  if (member.caretakerSince) {
    await caretakerLeaves(client, world, member, at);
    await watchAbsence(client, data, world, accountId, at);
  } else if (!member.lastSeenAt) {
    // Never seen since the caretaker came to the game: watched from now.
    await watchAbsence(client, data, world, accountId, at);
  }
}

async function caretakerLeaves(client: DbClient, world: World, member: Member, at: Date): Promise<void> {
  const log = member.caretakerLog;
  const since = member.lastSeenAt ?? member.caretakerSince!;
  await setCaretaker(client, world.id, member.accountId, null, {});
  await tell(client, world, member.accountId, {
    kind: 'caretaker',
    tier: 'push',
    title: 'Welcome back: a caretaker ran your villages',
    body: 'You were away {hours} hours, so a caretaker looked after your villages to keep them growing and defended. While you were gone it queued {builds} builds, claimed {outposts} outposts, trained {trained} soldiers and rebuilt {rebuilt} villages. You are in charge again.',
    vars: { hours: Math.floor((at.getTime() - since.getTime()) / 3_600_000), builds: log.builds ?? 0, outposts: log.outposts ?? 0, trained: log.trained ?? 0, rebuilt: log.rebuilt ?? 0 },
  }, at);
  await notifyWorld(client, { worldId: world.id, type: 'world' });
}

// The hex nearest a village (then by q, r) where it could claim an outpost:
// land that yields something, within range, free of villages, outposts,
// camps and ancient sites still to explore.
function outpostSite(data: GameData, home: Hex, terrain: ReadonlyMap<string, string>, taken: ReadonlySet<string>): Hex | null {
  const yields: Record<string, unknown> = data.buildings.buildings.outpost?.yields ?? {};
  const range = data.buildings.village.outpostRange;
  let best: Hex | null = null;
  for (const [key, t] of terrain) {
    if (!yields[t] || taken.has(key)) continue;
    const [q, r] = key.split(',').map(Number) as [number, number];
    const cell = hex(q, r);
    const d = hexDistance(cell, home);
    if (d < 1 || d > range) continue;
    if (!best || d < hexDistance(best, home) || (d === hexDistance(best, home) && (q < best.q || (q === best.q && r < best.r)))) best = cell;
  }
  return best;
}

interface TurnInput {
  data: GameData;
  world: World;
  terrain: Map<string, string>;
  taken: Set<string>;
  link: (cell: Hex, home: Hex) => number;
  villagesOwned: number;
  at: Date;
}

// One turn for one village: what it queued (build_complete and
// training_complete events are the caller's), and the state after.
export function caretakerTurn(input: TurnInput, village: Pick<Village, 'q' | 'r'>, start: VillageState): { state: VillageState; builds: { plot: string; building: string; targetLevel: number; completesAt: Date }[]; trained: { count: number; completesAt: Date } | null; outpost: boolean } {
  const { data, world, at } = input;
  const rules = data.orders.caretaker;
  let state = start;
  const builds: { plot: string; building: string; targetLevel: number; completesAt: Date }[] = [];
  let trained: { count: number; completesAt: Date } | null = null;
  let outpost = false;
  const hall = state.levels[HALL] ?? 0;
  const amounts = () => amountsAt(state.ledger, at);

  // Defenders: the garrison kept at the recommended size.
  const unit = data.units.units[rules.unit];
  const have = Object.values(fighters(data, unitsFed(state))).reduce((n, c) => n + c, 0);
  const missing = recommendedGarrison(data, input.villagesOwned) - have;
  if (unit && missing > 0 && (state.levels[unit.building] ?? 0) >= unit.requiresLevel && !state.training.some((b) => b.unit === rules.unit)) {
    const stores = amounts();
    const affordable = Math.min(...RESOURCE_KINDS.filter((k) => unit.cost[k] > 0).map((k) => Math.floor((stores[k] * rules.spendShare) / unit.cost[k])));
    const count = Math.min(missing, data.units.maxBatch, affordable);
    if (count > 0) {
      try {
        const step = queueTraining(data, state, rules.unit, count, at, world.speed, input.villagesOwned, 0);
        state = step.state;
        trained = { count, completesAt: batchCompletesAt(step.batch) };
      } catch (error) {
        if (!(error instanceof RuleError) && !(error instanceof InsufficientResourcesError)) throw error;
      }
    }
  }

  const tryBuild = (order: string | { plot: string }): boolean => {
    try {
      const step = queueBuild(data, state, order, at, world.speed);
      state = step.state;
      builds.push(step.queued);
      return true;
    } catch (error) {
      if (!(error instanceof RuleError) && !(error instanceof InsufficientResourcesError)) throw error;
      return false;
    }
  };

  // Storage when a store is nearly full; the walls up to the Hall's level.
  const stores = amounts();
  if (RESOURCE_KINDS.some((k) => stores[k] >= state.ledger.capacity[k] * rules.storageShare)) tryBuild('storehouse');
  if ((state.levels.wall ?? 0) < hall) tryBuild('wall');
  // A new outpost on the nearest free hex that yields something.
  if (outpostPlots(state.plots).length < outpostLimit(data, hall)) {
    const home = hex(village.q, village.r);
    const cell = outpostSite(data, home, input.terrain, input.taken);
    if (cell) {
      try {
        const step = claimOutpost(data, state, { cell, terrain: input.terrain.get(hexKey(cell)) as never, home, taken: input.taken, road: input.link(cell, home) }, at, world.speed);
        state = step.state;
        builds.push(step.queued);
        input.taken.add(hexKey(cell));
        outpost = true;
      } catch (error) {
        if (!(error instanceof RuleError) && !(error instanceof InsufficientResourcesError)) throw error;
      }
    }
  }
  // The fields, the lowest first; the Hall once no field is below it; the
  // outposts up to the Hall's level.
  const kinds = [...new Set(data.buildings.village.fields)];
  const lowest = (kind: string) => Math.min(...Object.values(state.plots).filter((p) => p.building === kind).map((p) => p.level));
  const fields = kinds
    .filter((k) => Number.isFinite(lowest(k)) && lowest(k) < (data.buildings.buildings[k]?.maxLevel ?? 0))
    .sort((a, b) => lowest(a) - lowest(b) || kinds.indexOf(a) - kinds.indexOf(b));
  for (const kind of fields) tryBuild(kind);
  const fieldFloor = Math.min(...kinds.map(lowest).filter(Number.isFinite));
  if (hall < (data.buildings.buildings[HALL]?.maxLevel ?? 0) && hall <= fieldFloor) tryBuild(HALL);
  const outposts = outpostPlots(state.plots)
    .filter((id) => state.plots[id]!.level < hall && !state.queue.some((q) => q.plot === id))
    .sort((a, b) => state.plots[a]!.level - state.plots[b]!.level || (a < b ? -1 : a > b ? 1 : 0));
  for (const id of outposts) tryBuild({ plot: id });
  return { state, builds, trained, outpost };
}

// The caretaker's turn for a player: every village of theirs, oldest first.
async function runCaretaker(client: DbClient, data: GameData, world: World, member: Member, at: Date): Promise<void> {
  const villages = await listVillages(client, world.id);
  const mine = villages.filter((v) => v.ownerAccountId === member.accountId).sort((a, b) => a.id - b.id);
  const log: CaretakerLog = { ...member.caretakerLog };
  const hexes = await loadHexes(client, world.id);
  const terrain = new Map<string, string>(hexes.map(([q, r, t]) => [`${q},${r}`, t]));
  const taken = new Set<string>();
  for (const v of villages) {
    taken.add(hexKey(hex(v.q, v.r)));
    for (const plot of outpostPlots(v.state.plots)) taken.add(hexKey(outpostHex(plot)!));
  }
  for (const c of await listCamps(client, world.id)) taken.add(hexKey(hex(c.q, c.r)));
  for (const s of await listSites(client, world.id)) if (s.status === 'unexplored') taken.add(hexKey(hex(s.q, s.r)));
  const roads = await standingRoads(client, world.id);
  const damaged = await damagedRoads(client, world.id);
  const typed = terrain as Map<string, never>;
  const input: TurnInput = { data, world, terrain, taken, link: (cell, home) => roadLink(data, roads, cell, home, damaged, typed), villagesOwned: await countVillagesOwned(client, world.id, member.accountId), at };
  for (const village of mine) {
    if (village.ruin) {
      // A ruin, rebuilt when that is free.
      if (!village.ruin.rebuildingUntil && rebuildsFree(villages, member.accountId)) {
        const until = await startRebuild(client, data, world, village, at, true);
        village.ruin = { ...village.ruin, rebuildingUntil: until.toISOString() };
        log.rebuilt = (log.rebuilt ?? 0) + 1;
      }
      continue;
    }
    const turn = caretakerTurn(input, village, completeTraining(village.state, at));
    for (const b of turn.builds) {
      await scheduleEvent(client, world.id, b.completesAt, 'build_complete', { villageId: village.id, plot: b.plot, building: b.building, targetLevel: b.targetLevel });
    }
    if (turn.trained) await scheduleEvent(client, world.id, turn.trained.completesAt, 'training_complete', { villageId: village.id });
    log.builds = (log.builds ?? 0) + turn.builds.length;
    log.outposts = (log.outposts ?? 0) + (turn.outpost ? 1 : 0);
    log.trained = (log.trained ?? 0) + (turn.trained?.count ?? 0);
    await saveVillageState(client, village.id, turn.state);
    await notifyWorld(client, { worldId: world.id, type: 'village', villageId: village.id });
  }
  await setCaretaker(client, world.id, member.accountId, member.caretakerSince, log);
}

export const caretakerHandlers: HandlerRegistry = {
  // Away long enough? Then a caretaker takes over; if not, looked at again
  // when they would be.
  async caretaker_check({ client, data, world }, event) {
    const { accountId } = caretakerPayload.parse(event.payload);
    const member = (await listMembers(client, world.id)).find((m) => m.accountId === accountId);
    if (!member || member.caretakerSince) return;
    const seen = member.lastSeenAt ?? member.joinedAt;
    const due = new Date(seen.getTime() + absentMs(data));
    if (event.dueAt < due) {
      await scheduleEvent(client, world.id, due, 'caretaker_check', { accountId });
      return;
    }
    await setCaretaker(client, world.id, accountId, event.dueAt, {});
    const hours = Math.floor((event.dueAt.getTime() - seen.getTime()) / 3_600_000);
    await tell(client, world, accountId, {
      kind: 'caretaker',
      tier: 'push',
      title: 'A caretaker runs your villages',
      body: "You haven't come by for {hours} hours, so a caretaker keeps your villages growing and defended until you are back.",
      vars: { hours },
    }, event.dueAt);
    for (const other of await listMembers(client, world.id)) {
      if (other.accountId === accountId) continue;
      await tell(client, world, other.accountId, {
        kind: 'caretaker',
        tier: 'digest',
        title: '{player} is away',
        body: 'A caretaker runs their villages until they are back.',
        vars: { player: member.displayName },
      }, event.dueAt);
    }
    await runCaretaker(client, data, world, { ...member, caretakerSince: event.dueAt, caretakerLog: {} }, event.dueAt);
    await scheduleEvent(client, world.id, new Date(event.dueAt.getTime() + everyMs(data, world)), 'caretaker_turn', { accountId });
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  },

  // The caretaker's next round, while its player is still away.
  async caretaker_turn({ client, data, world }, event) {
    const { accountId } = caretakerPayload.parse(event.payload);
    const member = (await listMembers(client, world.id)).find((m) => m.accountId === accountId);
    if (!member?.caretakerSince) return;
    await runCaretaker(client, data, world, member, event.dueAt);
    await scheduleEvent(client, world.id, new Date(event.dueAt.getTime() + everyMs(data, world)), 'caretaker_turn', { accountId });
  },
};
