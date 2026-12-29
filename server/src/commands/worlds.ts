import { quietProblem } from '../sim/difficulty.js';
import { ensureBlackMoon } from '../scheduler/blackMoon.js';
import { ensurePatron } from '../scheduler/patrons.js';
import { grantMercy } from '../scheduler/mercy.js';
import { watchAbsence } from '../scheduler/caretaker.js';
import { loadFort } from '../db/forts.js';
import { openStage } from '../scheduler/bridgeQuests.js';
import { randomInt } from 'node:crypto';
import { insertRivers } from '../db/rivers.js';
import type { Difficulty } from '../data/index.js';
import { ForbiddenError, NotFoundError, RuleError } from '../errors.js';
import type { Account } from '../db/accounts.js';
import { notifyWorld } from '../db/notify.js';
import { inTransaction, type Db, type DbClient } from '../db/pool.js';
import { ensureHeroes } from '../db/heroes.js';
import { ensureDigests, tell } from '../scheduler/notices.js';
import { ensureMapEvents } from '../scheduler/mapEvents.js';
import { applySeason, ensureSeasons } from '../scheduler/seasons.js';
import { ensureEnemyLands } from '../scheduler/enemySettlements.js';
import { ensurePrune } from '../scheduler/prune.js';
import { insertVillage, listVillages, loadVillage } from '../db/villages.js';
import { placeStarterCamps } from '../scheduler/camps.js';
import {
  activeWorldCounts,
  addMember,
  createWorld,
  findWorldByInviteCode,
  getWorld,
  insertHexes,
  isMember,
  listMembers,
  markAbandoned,
  markLeft,
  markStarted,
  removeMember,
  setClan,
  setHeroKind,
  setHost,
  setLastSeen,
  setQuietHours,
  setRallyPoint,
  type Member,
  type World,
  setOaths,
} from '../db/worlds.js';
import type { SchedulerDeps } from '../scheduler/events.js';
import { announceFirstWaves } from '../scheduler/waves.js';
import { ensureSites } from '../scheduler/sites.js';
import { loadBridge } from '../db/bridges.js';
import { drainWorld, lockWorld, withWorld } from '../scheduler/world.js';
import { refreshBonuses, settleResearchPoints } from '../scheduler/research.js';
import { claimOnboarding, skipOnboarding } from '../scheduler/onboarding.js';
import type { Resources } from '../sim/resources.js';
import { generateMap, seatsTaken, startSitesFor } from '../sim/mapgen.js';
import { newVillage } from '../sim/village.js';
import { record } from '../db/telemetry.js';
import { townName } from '../sim/names.js';
import { freeSeat, joinSite } from '../sim/expansion.js';
import { hex, type Hex } from '../sim/hex.js';
import { roadRoute } from '../sim/logistics.js';
import { loadLand } from '../db/rivers.js';
import { takenHexes } from '../scheduler/horde.js';
import { createRng } from '../sim/rng.js';

// No 0/O, 1/I/L: invite codes get read aloud and typed on phones.
const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const INVITE_LENGTH = 6;
const UNIQUE_VIOLATION = '23505';

export function newInviteCode(): string {
  return Array.from({ length: INVITE_LENGTH }, () => INVITE_ALPHABET[randomInt(INVITE_ALPHABET.length)]).join('');
}

export function normalizeInviteCode(code: string): string {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

// How many worlds a player may have under way at once: solo, and in a group.
export const MAX_ACTIVE_WORLDS = { solo: 3, group: 3 };

// Refuses a new world (solo or in a group) to a player who has as many under
// way as they may.
async function checkWorldSlots(client: DbClient, accountId: number, solo: boolean): Promise<void> {
  const counts = await activeWorldCounts(client, accountId);
  if (solo && counts.solo >= MAX_ACTIVE_WORLDS.solo) throw new RuleError(`You already have ${MAX_ACTIVE_WORLDS.solo} solo worlds under way; finish or leave one first`);
  if (!solo && counts.group >= MAX_ACTIVE_WORLDS.group) throw new RuleError(`You already play in ${MAX_ACTIVE_WORLDS.group} group worlds; finish or leave one first`);
}

// A new world, in the lobby (or, solo, for one player who picks their clan
// and hero now: the caller starts it at once).
export async function createWorldCommand(
  db: Db,
  input: { account: Account; name: string; maxPlayers: number; speed: number; difficulty?: Difficulty; pvp?: boolean; solo?: boolean; frontMaps?: boolean; clockUtcOffset?: number | undefined; clan?: string | undefined; hero?: string | undefined; oaths?: string[]; quiet?: { start: number; end: number } | null },
): Promise<World> {
  const solo = input.solo ?? false;
  for (let attempt = 0; ; attempt++) {
    try {
      return await inTransaction(db, async (client) => {
        await checkWorldSlots(client, input.account.id, solo);
        const world = await createWorld(client, {
          name: input.name,
          seed: randomInt(2 ** 31),
          speed: input.speed,
          hostAccountId: input.account.id,
          maxPlayers: solo ? 1 : input.maxPlayers,
          // Nobody joins a solo world.
          ...(solo ? {} : { inviteCode: newInviteCode() }),
          difficulty: input.difficulty ?? 'baron',
          pvp: solo ? false : (input.pvp ?? false),
          solo,
          frontMaps: input.frontMaps ?? false,
          clockUtcOffset: input.clockUtcOffset ?? null,
        });
        await addMember(client, world.id, input.account.id);
        if (input.oaths?.length) await setOaths(client, world.id, input.oaths);
        if (input.quiet && input.quiet.start !== input.quiet.end) {
          const problem = quietProblem(input.quiet.start, input.quiet.end);
          if (problem) throw new RuleError(problem);
          await setQuietHours(client, world.id, { ...input.quiet, utcOffsetMinutes: input.clockUtcOffset ?? 0 });
        }
        if (input.clan) await setClan(client, world.id, input.account.id, input.clan);
        if (input.hero) await setHeroKind(client, world.id, input.account.id, input.hero);
        return world;
      });
    } catch (error) {
      // Invite code collision: try another code.
      if ((error as { code?: string }).code !== UNIQUE_VIOLATION || attempt >= 5) throw error;
    }
  }
}

// Joins a world by its invite code: in the lobby, or a run under way, where
// the newcomer (with the clan and hero they chose, if still free) founds a
// village of their own at once.
export async function joinWorldCommand(
  db: Db,
  deps: SchedulerDeps,
  input: { account: Account; inviteCode: string; clan?: string | undefined; hero?: string | undefined; now: Date },
): Promise<World> {
  return inTransaction(db, async (client) => {
    const found = await findWorldByInviteCode(client, normalizeInviteCode(input.inviteCode));
    if (!found) throw new NotFoundError('No world with that invite code');
    await lockWorld(client, found.id);
    const world = await getWorld(client, found.id);
    if (await isMember(client, world.id, input.account.id)) return world;
    if (world.solo) throw new RuleError('A solo world is for one player');
    if (world.status !== 'lobby' && world.status !== 'running') throw new RuleError('This run is over');
    await checkWorldSlots(client, input.account.id, false);
    const members = await listMembers(client, world.id);
    if (members.length >= world.maxPlayers) throw new RuleError('This world is full');
    if (world.status === 'running') {
      // Catch the world up first, so the newcomer starts from now.
      await drainWorld(client, world.id, input.now, deps);
      await lateJoin(client, deps, world, input, members);
    } else {
      await addMember(client, world.id, input.account.id);
    }
    await notifyWorld(client, { worldId: world.id, type: 'world' });
    return getWorld(client, world.id);
  });
}

// A newcomer to a run under way: a member with their clan and hero (if
// still free), a village on free ground near the starting ring, a hero,
// their bonuses and daily digest; the others hear of it.
async function lateJoin(
  client: DbClient,
  deps: SchedulerDeps,
  world: World,
  input: { account: Account; clan?: string | undefined; hero?: string | undefined; now: Date },
  members: readonly Member[],
): Promise<void> {
  const data = deps.data;
  const land = await loadLand(client, world.id);
  const villages = await listVillages(client, world.id);
  const reachable = (cell: Hex) => {
    try {
      roadRoute(data, land, cell, hex(0, 0), 1, 1);
      return true;
    } catch {
      return false;
    }
  };
  // A free seat of those the world was made for first, else free ground
  // near the starting ring.
  const cells = villages.map((v) => hex(v.q, v.r));
  const taken = await takenHexes(client, world.id);
  const site = freeSeat(data, land, startSitesFor(world.maxPlayers), cells, taken, reachable) ?? joinSite(data, land, cells, taken, reachable);
  if (!site) throw new RuleError('There is no free ground left for another village');
  await addMember(client, world.id, input.account.id);
  if (input.clan && data.clans.clans[input.clan]) await setClan(client, world.id, input.account.id, input.clan);
  if (input.hero && data.heroes.roster[input.hero] && !members.some((m) => m.heroKind === input.hero)) {
    await setHeroKind(client, world.id, input.account.id, input.hero);
  }
  const names = villages.map((v) => v.name);
  const name = townName(data, names, createRng((world.seed ^ 0x7a11 ^ Math.imul(members.length + 1, 0x9e3779b1)) >>> 0));
  await insertVillage(client, { worldId: world.id, ownerAccountId: input.account.id, name, q: site.q, r: site.r, state: newVillage(data, input.now, world.speed) });
  await ensureHeroes(client, data, world.id);
  await refreshBonuses(client, data, world, [input.account.id], input.now);
  // Its village on today's season.
  await applySeason(client, data, world, input.now);
  await ensureDigests(client, world, input.now);
  // Mokosh watches over the latecomer for a while.
  await grantMercy(client, data, world, input.account.id, 'joined', input.now);
  await setLastSeen(client, world.id, input.account.id, input.now);
  await watchAbsence(client, data, world, input.account.id, input.now);
  for (const member of members) {
    await tell(client, world, member.accountId, {
      kind: 'world',
      tier: 'digest',
      title: '{player} joined the run',
      body: 'They founded {village} at ({q}, {r}).',
      vars: { player: input.account.displayName, village: name, q: site.q, r: site.r },
    }, input.now);
  }
}

// Generates the map for the actual number of players and founds a village
// for each of them on the starting ring.
export async function startWorldCommand(
  db: Db,
  deps: SchedulerDeps,
  input: { account: Account; worldId: number; now: Date },
): Promise<World> {
  return inTransaction(db, async (client) => {
    await lockWorld(client, input.worldId);
    const world = await getWorld(client, input.worldId);
    if (world.hostAccountId !== input.account.id) throw new ForbiddenError('Only the host can start the world');
    if (world.status !== 'lobby') throw new RuleError('This world has already started');

    const members = await listMembers(client, world.id);
    // Made for every player the world was made for, not only those here:
    // the rest take the free seats when they join.
    const map = generateMap(deps.data, world.seed, world.maxPlayers);
    const seats = seatsTaken(members.length, map.startSites.length);
    await markStarted(client, world.id, map, input.now, deps.data.horde.holyCity.sanctity);
    await insertHexes(client, world.id, map);
    await insertRivers(client, world.id, map.rivers);
    // Every town gets a name of its own (data/names.json).
    const names: string[] = [];
    const nameRng = createRng((world.seed ^ 0x7a11) >>> 0);
    for (const [i, member] of members.entries()) {
      const site = map.startSites[seats[i]!]!;
      const name = townName(deps.data, names, nameRng);
      names.push(name);
      await insertVillage(client, {
        worldId: world.id,
        ownerAccountId: member.accountId,
        name,
        q: site.q,
        r: site.r,
        state: newVillage(deps.data, input.now, world.speed),
      });
    }
    await ensureHeroes(client, deps.data, world.id);
    const started = await getWorld(client, world.id);
    // Each village carries its owner's clan.
    await refreshBonuses(client, deps.data, started, members.map((m) => m.accountId), input.now);
    await ensureSites(client, deps.data, started);
    await placeStarterCamps(client, deps.data, started, input.now);
    await loadBridge(client, started.id, input.now, started.sanctity);
    await announceFirstWaves(client, deps.data, started);
    // The bridge's first stage raises its quest's places.
    await openStage(client, deps.data, started, 0, input.now);
    await ensureDigests(client, started, input.now);
    await ensureMapEvents(client, deps.data, started, input.now);
    await ensureSeasons(client, deps.data, started, input.now);
    await ensureBlackMoon(client, deps.data, started, input.now);
    // The run's patron god.
    await ensurePatron(client, deps.data, started, input.now);
    await ensureEnemyLands(client, deps.data, started, input.now);
    await ensurePrune(client, started, input.now);
    // Seen now; a caretaker steps in for anyone away too long.
    for (const member of members) {
      await setLastSeen(client, world.id, member.accountId, input.now);
      await watchAbsence(client, deps.data, started, member.accountId, input.now);
    }
    await record(client, world.id, 'run_start', { players: members.length, seats: world.maxPlayers, difficulty: started.difficulty, speed: started.speed, fronts: map.activeFronts }, input.now);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
    return started;
  });
}

// A member picks their clan: freely in the lobby, once a run has started
// only if they have none yet.
export async function setClanCommand(
  db: Db,
  deps: SchedulerDeps,
  input: { account: Account; worldId: number; clan: string; now: Date },
): Promise<void> {
  if (!deps.data.clans.clans[input.clan]) throw new RuleError(`Unknown clan "${input.clan}"`);
  await withWorld(db, input.worldId, input.now, deps, async (client, world) => {
    const member = (await listMembers(client, world.id)).find((m) => m.accountId === input.account.id);
    if (!member) throw new ForbiddenError('You are not in this world');
    if (world.status !== 'lobby' && member.clan !== null) throw new RuleError('Your clan is chosen for this run');
    await setClan(client, world.id, input.account.id, input.clan);
    if (world.status === 'running') await refreshBonuses(client, deps.data, world, [input.account.id], input.now);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  });
}

// Each member picks a hero from the roster, one nobody else in the group has.
// It can change in the lobby; once the run starts it is set (members of a run
// from before the roster pick once).
export async function pickHeroCommand(
  db: Db,
  deps: SchedulerDeps,
  input: { account: Account; worldId: number; kind: string; now: Date },
): Promise<void> {
  const def = deps.data.heroes.roster[input.kind];
  if (!def) throw new RuleError(`Unknown hero "${input.kind}"`);
  await withWorld(db, input.worldId, input.now, deps, async (client, world) => {
    const members = await listMembers(client, world.id);
    const member = members.find((m) => m.accountId === input.account.id);
    if (!member) throw new ForbiddenError('You are not in this world');
    if (world.status !== 'lobby' && member.heroKind !== null) throw new RuleError('Your hero is chosen for this run');
    if (members.some((m) => m.accountId !== member.accountId && m.heroKind === input.kind)) throw new RuleError(`${def.name} already rides with someone else`);
    await setHeroKind(client, world.id, input.account.id, input.kind);
    if (world.status === 'running') await refreshBonuses(client, deps.data, world, [input.account.id], input.now);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
    await notifyWorld(client, { worldId: world.id, type: 'heroes' });
  });
}

// Claims a getting-started reward from the quest card.
export async function claimOnboardingCommand(
  db: Db,
  deps: SchedulerDeps,
  input: { account: Account; worldId: number; step: string; now: Date },
): Promise<{ villageId: number | null; finale: boolean }> {
  return withWorld(db, input.worldId, input.now, deps, async (client, world) => {
    if (world.status !== 'running') throw new RuleError('The run is not under way');
    return claimOnboarding(client, deps.data, world, input.account.id, input.step, input.now);
  });
}

// Skips the getting-started chain for a share of its rewards at once.
export async function skipOnboardingCommand(db: Db, deps: SchedulerDeps, input: { account: Account; worldId: number; now: Date }): Promise<{ villageId: number | null; reward: Resources; building: string | null }> {
  return withWorld(db, input.worldId, input.now, deps, async (client, world) => {
    if (world.status !== 'running') throw new RuleError('The run is not under way');
    return skipOnboarding(client, deps.data, world, input.account.id, input.now);
  });
}

// A player sets their rally point: one of their own villages, or one of
// their forts, where every batch trained in their other villages marches
// once done (both null: none).
export async function setRallyCommand(
  db: Db,
  deps: SchedulerDeps,
  input: { account: Account; worldId: number; villageId: number | null; fortId?: number | null; now: Date },
): Promise<void> {
  await withWorld(db, input.worldId, input.now, deps, async (client, world) => {
    if (!(await isMember(client, world.id, input.account.id))) throw new ForbiddenError('Not a member of this world');
    const fortId = input.villageId === null ? (input.fortId ?? null) : null;
    if (input.villageId !== null) {
      const village = await loadVillage(client, input.villageId).catch(() => null);
      if (!village || village.worldId !== world.id || village.ownerAccountId !== input.account.id || village.ruin) {
        throw new RuleError('The rally point is one of your own settlements');
      }
    }
    if (fortId !== null) {
      const fort = await loadFort(client, fortId);
      if (!fort || fort.worldId !== world.id || fort.ownerAccountId !== input.account.id || fort.kind !== 'fort') {
        throw new RuleError('The rally point is one of your own settlements or forts');
      }
    }
    await setRallyPoint(client, world.id, input.account.id, input.villageId, fortId);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  });
}

// The host sets when hordes may not arrive (the group's night).
export async function setQuietHoursCommand(
  db: Db,
  input: { account: Account; worldId: number; start: number | null; end: number | null; utcOffsetMinutes: number },
): Promise<void> {
  await inTransaction(db, async (client) => {
    const world = await getWorld(client, input.worldId);
    if (world.hostAccountId !== input.account.id) throw new ForbiddenError('Only the host sets the quiet hours');
    const none = input.start === null || input.end === null || input.start === input.end;
    const problem = none ? '' : quietProblem(input.start!, input.end!);
    if (problem) throw new RuleError(problem);
    await setQuietHours(client, world.id, none ? null : { start: input.start!, end: input.end!, utcOffsetMinutes: input.utcOffsetMinutes });
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  });
}

// A player quits a world (they can't or don't want to play any more).
// - In the lobby they are simply gone; if they hosted it, the longest-standing
//   member hosts it now.
// - In a running world their villages go to the teammates who stay, spread
//   evenly, and any hand-over they were part of ends.
// - Quitting a finished world only takes it off their list.
// When nobody is left, the world is abandoned: it stands still and doesn't
// count as a loss.
export async function leaveWorldCommand(
  db: Db,
  deps: SchedulerDeps,
  input: { account: Account; worldId: number; now: Date },
): Promise<void> {
  await inTransaction(db, async (client) => {
    await lockWorld(client, input.worldId);
    let world = await getWorld(client, input.worldId);
    if (world.status === 'running') {
      // Catch up first, so the villages change hands in the present.
      await drainWorld(client, world.id, input.now, deps);
      world = await getWorld(client, world.id);
    }
    const members = await listMembers(client, world.id);
    const me = members.find((m) => m.accountId === input.account.id);
    if (!me) throw new NotFoundError('You are not in this world');
    const others = members.filter((m) => m.accountId !== me.accountId);

    if (world.status === 'lobby') {
      await removeMember(client, world.id, me.accountId);
      if (world.hostAccountId === me.accountId) await setHost(client, world.id, others[0]?.accountId ?? null);
    } else {
      await markLeft(client, world.id, me.accountId, input.now);
    }

    if (world.status === 'running' && others.length > 0) {
      await handOverVillages(client, deps, world, me, others, input.now);
    }
    if (others.length === 0) await markAbandoned(client, world.id, input.now);
    await notifyWorld(client, { worldId: world.id, type: 'world' });
  });
}

async function handOverVillages(
  client: DbClient,
  deps: SchedulerDeps,
  world: World,
  leaver: Member,
  stayers: Member[],
  now: Date,
): Promise<void> {
  await client.query(
    'DELETE FROM delegations WHERE world_id = $1 AND (owner_account_id = $2 OR delegate_account_id = $2)',
    [world.id, leaver.accountId],
  );
  // Academies change hands: what they brought in so far stays with whoever held them.
  for (const member of [leaver, ...stayers]) await settleResearchPoints(client, deps.data, world, member.accountId, now);
  const villages = await listVillages(client, world.id);
  const held = new Map(stayers.map((m) => [m.accountId, villages.filter((v) => v.ownerAccountId === m.accountId).length]));
  const given = new Map<number, number>();
  for (const village of villages.filter((v) => v.ownerAccountId === leaver.accountId)) {
    // Whoever holds the fewest takes the next one; ties go to the earliest to join.
    const to = stayers.reduce((best, m) => (held.get(m.accountId)! < held.get(best.accountId)! ? m : best));
    await client.query('UPDATE villages SET owner_account_id = $2 WHERE id = $1', [village.id, to.accountId]);
    held.set(to.accountId, held.get(to.accountId)! + 1);
    given.set(to.accountId, (given.get(to.accountId) ?? 0) + 1);
  }
  // Villages carry their owner's clan and research.
  await refreshBonuses(client, deps.data, world, [...given.keys()], now);
  for (const member of stayers) {
    const count = given.get(member.accountId) ?? 0;
    await tell(client, world, member.accountId, {
      kind: 'member_left',
      tier: 'push',
      title: '{name} left the world',
      body: count === 0 ? 'Their villages went to your teammates.' : count === 1 ? 'You now command one of their villages.' : 'You now command {count} of their villages.',
      vars: { name: leaver.displayName, count },
    }, now);
  }
}
