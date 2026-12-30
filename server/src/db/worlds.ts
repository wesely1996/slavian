import type { Smithing, SmithQueued, SmithWork } from '../sim/smithing.js';
import type { CityWorks } from '../sim/cityWorks.js';
import type { Moment } from '../sim/grades.js';
import type { Difficulty, TerrainId } from '../data/index.js';
import type { QuietWindow } from '../sim/difficulty.js';
import type { Front, WorldMap } from '../sim/mapgen.js';
import type { FrontState } from '../sim/frontMap.js';
import { NotFoundError } from '../errors.js';
import type { Db, DbClient } from './pool.js';

export type Watch = 'dusk' | 'midnight' | 'dawn';
export type RitualWatch = 'called' | Watch;

// abandoned: everyone left (migration 037).
export type WorldStatus = 'lobby' | 'running' | 'won' | 'lost' | 'abandoned';

export interface World {
  id: number;
  name: string;
  seed: number;
  speed: number;
  status: WorldStatus;
  inviteCode: string | null;
  hostAccountId: number | null;
  maxPlayers: number;
  radius: number | null;
  activeFronts: Front[];
  startedAt: Date | null;
  // The Holy City's health: the run is lost at 0.
  sanctity: number;
  // The group's Svarog's Ember.
  embers: number;
  difficulty: Difficulty;
  // The group's quiet hours for horde arrivals (null: none).
  quietStart: number | null;
  quietEnd: number | null;
  quietUtcOffset: number;
  // When Ritual Night's hordes set out (null: not called yet), when it was
  // called, and which of its watches it has reached ('called' until dusk;
  // null for a night from before the watches, fought as one volley).
  ritualAt: Date | null;
  ritualCalledAt: Date | null;
  ritualWatch: RitualWatch | null;
  // When the run was won or lost.
  endedAt: Date | null;
  // When the Black Moon rises and Ritual Night begins, finished bridge or
  // not (bridge.json blackMoon; null: not set yet).
  blackMoonAt: Date | null;
  // How the run was won: with the Ritual Arch standing, or without (null:
  // not won).
  victory: 'full' | 'lesser' | null;
  // The run's patron god (events.json blessings.patrons; null: not drawn yet).
  patron: string | null;
  // The Holy City's works (sim/cityWorks.ts).
  cityWorks: CityWorks;
  // How the run is remembered (sim/grades.ts): the oaths sworn and those
  // kept (null until it ends), its grade (0 lost .. 3; null until it ends),
  // its chronicle, and the lowest its Sanctity fell (null: never struck).
  oaths: string[];
  oathsKept: string[] | null;
  grade: number | null;
  chronicle: Moment[];
  lowestSanctity: number | null;
  // Each front's hatred (horde.json hatred), taken by its next horde to set out.
  hatred: Partial<Record<Front, number>>;
  // Players may attack each other's villages (armies.json pvp).
  pvp: boolean;
  // A solo world: one player, started at once, nobody can join.
  solo: boolean;
  // When an army brought home the secrets of an enemy stronghold: the elite
  // troops unlocked for the group (null: not yet).
  elitesUnlockedAt: Date | null;
  // A run from before the unlocks: everything unlocked.
  legacyUnlocks: boolean;
  // The gods' blessings (events.json blessings): when each came (ISO), and
  // the longest river line the players have dug.
  blessings: Blessings;
  // Bands of each front's enemy lands seen (enemy-lands.json sight; absent: the starting sight).
  enemySight: Partial<Record<Front, number>>;
  // Made with front maps (sim/frontMap.ts): no enemy lands beyond the edge;
  // expeditions on maps made afresh each time instead of raids.
  frontMaps: boolean;
  // What the run remembers of each front between expeditions (absent: nothing yet).
  frontStates: Partial<Record<Front, Partial<FrontState>>>;
  // The host's clock, minutes ahead of UTC (sim/seasons.ts; null: a world from before it).
  clockUtcOffset: number | null;
}

export interface Blessings {
  water?: string;
  forge?: string;
  riverLine?: number;
}

// How many gods have blessed the world.
export function blessingCount(world: Pick<World, 'blessings'>): number {
  return (world.blessings.water ? 1 : 0) + (world.blessings.forge ? 1 : 0);
}

// An army reached band `band` of a front's enemy lands: it sees the band past it.
export async function widenSight(client: DbClient, worldId: number, front: Front, bands: number): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE worlds SET enemy_sight = enemy_sight || jsonb_build_object($2::text, $3::int)
     WHERE id = $1 AND COALESCE((enemy_sight->>$2)::int, 0) < $3`,
    [worldId, front, bands],
  );
  return rowCount === 1;
}

// A front's state between expeditions (sim/frontMap.ts), replaced whole.
export async function saveFrontState(client: DbClient, worldId: number, front: Front, state: FrontState): Promise<void> {
  await client.query('UPDATE worlds SET front_states = front_states || jsonb_build_object($2::text, $3::jsonb) WHERE id = $1', [worldId, front, JSON.stringify(state)]);
}

// The next expedition's number on a front, taken: it is this one's.
export async function takeExpeditionNumber(client: DbClient, worldId: number, front: Front): Promise<number> {
  const { rows } = await client.query<{ n: number }>(
    `UPDATE worlds SET front_states = jsonb_set(front_states, ARRAY[$2::text],
       COALESCE(front_states->$2, '{}'::jsonb) || jsonb_build_object('expeditions', COALESCE((front_states->$2->>'expeditions')::int, 0) + 1))
     WHERE id = $1 RETURNING (front_states->$2->>'expeditions')::int - 1 AS n`,
    [worldId, front],
  );
  return rows[0]!.n;
}

export async function saveBlessings(client: DbClient, worldId: number, blessings: Blessings): Promise<void> {
  await client.query('UPDATE worlds SET blessings = $2 WHERE id = $1', [worldId, JSON.stringify(blessings)]);
}

export function quietWindow(world: World): QuietWindow | null {
  if (world.quietStart === null || world.quietEnd === null || world.quietStart === world.quietEnd) return null;
  return { start: world.quietStart, end: world.quietEnd, utcOffsetMinutes: world.quietUtcOffset };
}

export interface NewWorld {
  name: string;
  seed: number;
  speed: number;
  hostAccountId?: number;
  maxPlayers?: number;
  inviteCode?: string;
  difficulty?: Difficulty;
  pvp?: boolean;
  solo?: boolean;
  frontMaps?: boolean;
  clockUtcOffset?: number | null;
}

const COLUMNS = `id, name, seed, speed, status, invite_code AS "inviteCode", host_account_id AS "hostAccountId",
  max_players AS "maxPlayers", radius, active_fronts AS "activeFronts", started_at AS "startedAt", sanctity,
  (SELECT COALESCE(sum(m.embers), 0) FROM world_members m WHERE m.world_id = worlds.id AND m.left_at IS NULL)::int AS embers,
  difficulty, quiet_start AS "quietStart", quiet_end AS "quietEnd", quiet_utc_offset AS "quietUtcOffset",
  ritual_at AS "ritualAt", ritual_called_at AS "ritualCalledAt", ritual_watch AS "ritualWatch", ended_at AS "endedAt", black_moon_at AS "blackMoonAt", victory, patron, city_works AS "cityWorks", oaths, oaths_kept AS "oathsKept", grade, chronicle, lowest_sanctity AS "lowestSanctity", hatred, pvp, solo, elites_unlocked_at AS "elitesUnlockedAt", legacy_unlocks AS "legacyUnlocks", blessings, enemy_sight AS "enemySight",
  front_maps AS "frontMaps", front_states AS "frontStates", clock_utc_offset AS "clockUtcOffset"`;

export async function createWorld(client: DbClient, world: NewWorld): Promise<World> {
  const { rows } = await client.query<World>(
    `INSERT INTO worlds (name, seed, speed, host_account_id, max_players, invite_code, difficulty, pvp, solo, front_maps, clock_utc_offset)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING ${COLUMNS}`,
    [world.name, world.seed, world.speed, world.hostAccountId ?? null, world.maxPlayers ?? 6, world.inviteCode ?? null, world.difficulty ?? 'baron', world.pvp ?? false, world.solo ?? false, world.frontMaps ?? false, world.clockUtcOffset ?? null],
  );
  return rows[0]!;
}

export async function getWorld(client: DbClient, id: number): Promise<World> {
  const { rows } = await client.query<World>(`SELECT ${COLUMNS} FROM worlds WHERE id = $1`, [id]);
  if (!rows[0]) throw new NotFoundError(`World ${id} not found`);
  return rows[0];
}

export async function findWorldByInviteCode(client: DbClient, inviteCode: string): Promise<World | null> {
  const { rows } = await client.query<World>(`SELECT ${COLUMNS} FROM worlds WHERE invite_code = $1`, [inviteCode]);
  return rows[0] ?? null;
}

export async function listWorldsForAccount(client: DbClient, accountId: number): Promise<World[]> {
  const { rows } = await client.query<World>(
    `SELECT ${COLUMNS} FROM worlds
     WHERE id IN (SELECT world_id FROM world_members WHERE account_id = $1 AND left_at IS NULL)
     ORDER BY id DESC`,
    [accountId],
  );
  return rows;
}

// The group's elite troops unlocked (an enemy stronghold's secrets brought home).
export async function unlockElites(client: DbClient, worldId: number, at: Date): Promise<boolean> {
  const { rowCount } = await client.query('UPDATE worlds SET elites_unlocked_at = $2 WHERE id = $1 AND elites_unlocked_at IS NULL', [worldId, at]);
  return (rowCount ?? 0) > 0;
}

// The worlds a player has under way (in the lobby or running), solo and in
// a group.
export async function activeWorldCounts(client: DbClient, accountId: number): Promise<{ solo: number; group: number }> {
  const { rows } = await client.query<{ solo: boolean; n: string }>(
    `SELECT w.solo, count(*) AS n FROM worlds w JOIN world_members m ON m.world_id = w.id
     WHERE m.account_id = $1 AND m.left_at IS NULL AND w.status IN ('lobby', 'running')
     GROUP BY w.solo`,
    [accountId],
  );
  return { solo: Number(rows.find((r) => r.solo)?.n ?? 0), group: Number(rows.find((r) => !r.solo)?.n ?? 0) };
}

export interface Member {
  accountId: number;
  displayName: string;
  joinedAt: Date;
  // Their clan (data/clans.json); null until they pick one.
  clan: string | null;
  // Their hero (data/heroes.json roster); null until they pick one.
  heroKind: string | null;
  // Getting-started steps done: step -> when.
  onboarding: Record<string, string>;
  // Their rewards claimed: step (or 'finale') -> when.
  onboardingClaimed: Record<string, string>;
  // Research their Academies brought in, as of researchSettledAt.
  researchPoints: number;
  researchSettledAt: Date | null;
  // Units bought that grow dearer (units.json costStep): unit -> count.
  bought: Record<string, number>;
  // Their rally point: the village their newly trained troops march to.
  rallyVillageId: number | null;
  // Or one of their forts: troops march there and hold it.
  rallyFortId: number | null;
  // Their Svarog's Embers: each player's own.
  embers: number;
  // Their research goal (a tech; null: none) and when they set it, and the
  // share (percent) of their villages' production they give to research.
  researchGoal: string | null;
  researchGoalAt: Date | null;
  researchShare: number;
  // Their aggro with each front (horde.json aggro): front -> amount.
  aggro: Partial<Record<Front, number>>;
  // When they may send their next merchant caravan (null: now).
  merchantReadyAt: Date | null;
  // Their Blacksmith's work: forged levels (unit -> line -> level), and the
  // improvement being forged (null: none), and those waiting behind it.
  smithing: Smithing;
  smithWork: SmithWork | null;
  smithQueue: SmithQueued[];
  // Mokosh's mercy (sim/mercy.ts): until when, and how strong (null: none).
  mercyUntil: Date | null;
  mercyPower: number | null;
  // When they last opened the world (null: not since the caretaker came in),
  // since when a caretaker runs their villages (null: none), and what it did.
  lastSeenAt: Date | null;
  caretakerSince: Date | null;
  caretakerLog: CaretakerLog;
  // How notorious they are for attacking other players (PvP worlds).
  notoriety: number;
  // What they did in the run (db/chronicle.ts): achievement keys and
  // 'vault' (resources they sent there) -> how many.
  tally: Record<string, number>;
}

// What a caretaker did while its player was away.
export interface CaretakerLog {
  builds?: number;
  outposts?: number;
  trained?: number;
  rebuilt?: number;
}

export async function setMerchantReadyAt(client: DbClient, worldId: number, accountId: number, at: Date): Promise<void> {
  await client.query('UPDATE world_members SET merchant_ready_at = $3 WHERE world_id = $1 AND account_id = $2', [worldId, accountId, at]);
}

// A player's notoriety (PvP worlds).
export async function setNotoriety(client: DbClient, worldId: number, accountId: number, notoriety: number): Promise<void> {
  await client.query('UPDATE world_members SET notoriety = $3 WHERE world_id = $1 AND account_id = $2', [worldId, accountId, notoriety]);
}

// When a player last opened the world.
export async function setLastSeen(client: DbClient, worldId: number, accountId: number, at: Date): Promise<void> {
  await client.query('UPDATE world_members SET last_seen_at = $3 WHERE world_id = $1 AND account_id = $2', [worldId, accountId, at]);
}

// A caretaker for a player: since when (null: none), and what it did.
export async function setCaretaker(client: DbClient, worldId: number, accountId: number, since: Date | null, log: CaretakerLog): Promise<void> {
  await client.query('UPDATE world_members SET caretaker_since = $3, caretaker_log = $4 WHERE world_id = $1 AND account_id = $2', [worldId, accountId, since, JSON.stringify(log)]);
}

// Mokosh's mercy on a player: until when and how strong (both null: none).
export async function setMercy(client: DbClient, worldId: number, accountId: number, until: Date | null, power: number | null): Promise<void> {
  await client.query('UPDATE world_members SET mercy_until = $3, mercy_power = $4 WHERE world_id = $1 AND account_id = $2', [worldId, accountId, until, power]);
}

export async function setSmithing(client: DbClient, worldId: number, accountId: number, smithing: Smithing, work: SmithWork | null, queue: SmithQueued[]): Promise<void> {
  await client.query('UPDATE world_members SET smithing = $3, smith_work = $4, smith_queue = $5 WHERE world_id = $1 AND account_id = $2', [worldId, accountId, JSON.stringify(smithing), work === null ? null : JSON.stringify(work), JSON.stringify(queue)]);
}

export async function addMember(client: DbClient, worldId: number, accountId: number): Promise<void> {
  await client.query(
    'INSERT INTO world_members (world_id, account_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [worldId, accountId],
  );
}

export async function listMembers(client: DbClient, worldId: number): Promise<Member[]> {
  const { rows } = await client.query<Member>(
    `SELECT m.account_id AS "accountId", a.display_name AS "displayName", m.joined_at AS "joinedAt", m.clan, m.hero_kind AS "heroKind", m.onboarding, m.onboarding_claimed AS "onboardingClaimed",
            m.research_points AS "researchPoints", m.research_settled_at AS "researchSettledAt", m.bought,
            m.rally_village_id AS "rallyVillageId", m.rally_fort_id AS "rallyFortId", m.embers, m.merchant_ready_at AS "merchantReadyAt",
            m.smithing, m.smith_work AS "smithWork", m.smith_queue AS "smithQueue", m.mercy_until AS "mercyUntil", m.mercy_power AS "mercyPower",
            m.last_seen_at AS "lastSeenAt", m.caretaker_since AS "caretakerSince", m.caretaker_log AS "caretakerLog",
            m.notoriety, m.tally, m.research_goal AS "researchGoal", m.research_goal_at AS "researchGoalAt", m.research_share AS "researchShare", m.aggro
     FROM world_members m JOIN accounts a ON a.id = m.account_id
     WHERE m.world_id = $1 AND m.left_at IS NULL
     ORDER BY m.joined_at, m.account_id`,
    [worldId],
  );
  return rows;
}

// A player's rally point: one of their villages or forts (both null: none).
export async function rallyPoint(client: DbClient, worldId: number, accountId: number): Promise<{ villageId: number | null; fortId: number | null }> {
  const { rows } = await client.query<{ villageId: number | null; fortId: number | null }>(
    'SELECT rally_village_id AS "villageId", rally_fort_id AS "fortId" FROM world_members WHERE world_id = $1 AND account_id = $2',
    [worldId, accountId],
  );
  return { villageId: rows[0]?.villageId ?? null, fortId: rows[0]?.fortId ?? null };
}

export async function setRallyPoint(client: DbClient, worldId: number, accountId: number, villageId: number | null, fortId: number | null = null): Promise<void> {
  await client.query('UPDATE world_members SET rally_village_id = $3, rally_fort_id = $4 WHERE world_id = $1 AND account_id = $2', [worldId, accountId, villageId, fortId]);
}

// How many of `unit` a player has bought (units.json costStep).
export async function boughtCount(client: DbClient, worldId: number, accountId: number, unit: string): Promise<number> {
  const { rows } = await client.query<{ n: number | null }>(
    "SELECT (bought ->> $3)::int AS n FROM world_members WHERE world_id = $1 AND account_id = $2",
    [worldId, accountId, unit],
  );
  return rows[0]?.n ?? 0;
}

// (A negative count: some died; it never falls below 0.)
export async function addBought(client: DbClient, worldId: number, accountId: number, unit: string, count: number): Promise<void> {
  await client.query(
    "UPDATE world_members SET bought = bought || jsonb_build_object($3::text, GREATEST(0, COALESCE((bought ->> $3)::int, 0) + $4)) WHERE world_id = $1 AND account_id = $2",
    [worldId, accountId, unit, count],
  );
}

// Quitting before the start: the player is simply gone from the lobby.
export async function removeMember(client: DbClient, worldId: number, accountId: number): Promise<void> {
  await client.query('DELETE FROM world_members WHERE world_id = $1 AND account_id = $2', [worldId, accountId]);
}

// Quitting a started world: kept on its record, no longer one of its players.
export async function markLeft(client: DbClient, worldId: number, accountId: number, at: Date): Promise<void> {
  await client.query('UPDATE world_members SET left_at = $3 WHERE world_id = $1 AND account_id = $2', [worldId, accountId, at]);
}

export async function setHost(client: DbClient, worldId: number, accountId: number | null): Promise<void> {
  await client.query('UPDATE worlds SET host_account_id = $2 WHERE id = $1', [worldId, accountId]);
}

// The last player left: the world stands still from now on.
export async function markAbandoned(client: DbClient, worldId: number, at: Date): Promise<void> {
  await client.query(
    "UPDATE worlds SET status = 'abandoned', ended_at = $2 WHERE id = $1 AND status IN ('lobby', 'running')",
    [worldId, at],
  );
}

export async function setClan(client: DbClient, worldId: number, accountId: number, clan: string): Promise<void> {
  await client.query('UPDATE world_members SET clan = $3 WHERE world_id = $1 AND account_id = $2', [worldId, accountId, clan]);
}

export async function setHeroKind(client: DbClient, worldId: number, accountId: number, kind: string): Promise<void> {
  await client.query('UPDATE world_members SET hero_kind = $3 WHERE world_id = $1 AND account_id = $2', [worldId, accountId, kind]);
}

// Marks a getting-started step done; false if it already was.
export async function markOnboarding(client: DbClient, worldId: number, accountId: number, step: string, at: Date): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE world_members SET onboarding = onboarding || jsonb_build_object($3::text, $4::text)
     WHERE world_id = $1 AND account_id = $2 AND NOT onboarding ? $3`,
    [worldId, accountId, step, at.toISOString()],
  );
  return rowCount === 1;
}

// Marks a getting-started reward claimed; false if it already was.
export async function markClaimed(client: DbClient, worldId: number, accountId: number, key: string, at: Date): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE world_members SET onboarding_claimed = onboarding_claimed || jsonb_build_object($3::text, $4::text)
     WHERE world_id = $1 AND account_id = $2 AND NOT onboarding_claimed ? $3`,
    [worldId, accountId, key, at.toISOString()],
  );
  return rowCount === 1;
}

export async function isMember(client: DbClient | Db, worldId: number, accountId: number): Promise<boolean> {
  const { rowCount } = await client.query(
    'SELECT 1 FROM world_members WHERE world_id = $1 AND account_id = $2 AND left_at IS NULL',
    [worldId, accountId],
  );
  return rowCount === 1;
}

export async function markStarted(client: DbClient, worldId: number, map: WorldMap, at: Date, sanctity: number): Promise<void> {
  await client.query(
    `UPDATE worlds SET status = 'running', seed = $2, radius = $3, active_fronts = $4, started_at = $5, sanctity = $6 WHERE id = $1`,
    [worldId, map.seed, map.radius, map.activeFronts, at, sanctity],
  );
}

// A horde struck the Holy City: Sanctity falls, and at 0 the run is lost.
export async function damageSanctity(client: DbClient, worldId: number, damage: number, at: Date): Promise<number> {
  const { rows } = await client.query<{ sanctity: number }>(
    `UPDATE worlds SET sanctity = GREATEST(0, sanctity - $2),
       lowest_sanctity = LEAST(COALESCE(lowest_sanctity, sanctity), GREATEST(0, sanctity - $2)),
       status = CASE WHEN sanctity - $2 <= 0 THEN 'lost' ELSE status END,
       ended_at = CASE WHEN sanctity - $2 <= 0 THEN $3 ELSE ended_at END
     WHERE id = $1 RETURNING sanctity`,
    [worldId, damage, at],
  );
  return rows[0]!.sanctity;
}

// Ritual Night is called at `calledAt`, to begin at `at`.
export async function markRitual(client: DbClient, worldId: number, at: Date, calledAt: Date): Promise<void> {
  await client.query("UPDATE worlds SET ritual_at = $2, ritual_called_at = $3, ritual_watch = 'called' WHERE id = $1", [worldId, at, calledAt]);
}

// The group chose another hour for Ritual Night to begin.
export async function moveRitual(client: DbClient, worldId: number, at: Date): Promise<void> {
  await client.query("UPDATE worlds SET ritual_at = $2 WHERE id = $1 AND ritual_watch = 'called'", [worldId, at]);
}

export async function setRitualWatch(client: DbClient, worldId: number, watch: Watch): Promise<void> {
  await client.query('UPDATE worlds SET ritual_watch = $2 WHERE id = $1', [worldId, watch]);
}

// The Holy City outlasted Ritual Night, with the Arch standing or without.
export async function markWon(client: DbClient, worldId: number, at: Date, victory: 'full' | 'lesser' = 'full'): Promise<void> {
  await client.query("UPDATE worlds SET status = 'won', ended_at = $2, victory = $3 WHERE id = $1 AND status = 'running'", [worldId, at, victory]);
}

export async function saveCityWorks(client: DbClient, worldId: number, works: CityWorks): Promise<void> {
  await client.query('UPDATE worlds SET city_works = $2 WHERE id = $1', [worldId, JSON.stringify(works)]);
}

// Restores Sanctity, up to `max`.
export async function restoreSanctity(client: DbClient, worldId: number, amount: number, max: number): Promise<number> {
  const { rows } = await client.query<{ sanctity: number }>(
    'UPDATE worlds SET sanctity = LEAST($3, sanctity + $2) WHERE id = $1 RETURNING sanctity',
    [worldId, amount, max],
  );
  return rows[0]!.sanctity;
}

export async function setOaths(client: DbClient, worldId: number, oaths: readonly string[]): Promise<void> {
  await client.query('UPDATE worlds SET oaths = $2 WHERE id = $1', [worldId, oaths]);
}

// The run is over: its grade and the oaths it kept.
export async function setRunRecord(client: DbClient, worldId: number, grade: number, kept: readonly string[]): Promise<void> {
  await client.query('UPDATE worlds SET grade = $2, oaths_kept = $3 WHERE id = $1', [worldId, grade, kept]);
}

export async function setPatron(client: DbClient, worldId: number, patron: string): Promise<boolean> {
  const { rowCount } = await client.query('UPDATE worlds SET patron = $2 WHERE id = $1 AND patron IS NULL', [worldId, patron]);
  return rowCount === 1;
}

export async function setBlackMoon(client: DbClient, worldId: number, at: Date): Promise<void> {
  await client.query('UPDATE worlds SET black_moon_at = $2 WHERE id = $1', [worldId, at]);
}

export function isOver(world: World): boolean {
  return world.status === 'won' || world.status === 'lost' || world.status === 'abandoned';
}

// A world's terrain is stored as one row (migration 059): runs of hexes
// along a row, "r:q0:t,t,t", joined by ";" in (r, q) order.
export function encodeTerrain(cells: Iterable<readonly [number, number, string]>): string {
  const sorted = [...cells].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const runs: string[] = [];
  let run: { r: number; q0: number; next: number; terrain: string[] } | null = null;
  for (const [q, r, terrain] of sorted) {
    if (run && run.r === r && run.next === q) {
      run.terrain.push(terrain);
      run.next++;
      continue;
    }
    if (run) runs.push(`${run.r}:${run.q0}:${run.terrain.join(',')}`);
    run = { r, q0: q, next: q + 1, terrain: [terrain] };
  }
  if (run) runs.push(`${run.r}:${run.q0}:${run.terrain.join(',')}`);
  return runs.join(';');
}

export function decodeTerrain(cells: string): [number, number, TerrainId][] {
  const out: [number, number, TerrainId][] = [];
  if (!cells) return out;
  for (const run of cells.split(';')) {
    const [r, q0, terrain] = run.split(':');
    const row = Number(r);
    let q = Number(q0);
    for (const t of terrain!.split(',')) out.push([q++, row, t as TerrainId]);
  }
  return out;
}

export async function insertHexes(client: DbClient, worldId: number, map: WorldMap): Promise<void> {
  const cells: [number, number, string][] = [];
  for (const [key, type] of map.terrain) {
    const [q, r] = key.split(',').map(Number);
    cells.push([q!, r!, type]);
  }
  await client.query('INSERT INTO world_terrain (world_id, cells) VALUES ($1, $2)', [worldId, encodeTerrain(cells)]);
}

// [q, r, terrain] for every hex of the map, in (r, q) order (none before
// the map is made).
export async function loadHexes(client: DbClient, worldId: number): Promise<[number, number, TerrainId][]> {
  const { rows } = await client.query<{ cells: string }>('SELECT cells FROM world_terrain WHERE world_id = $1', [worldId]);
  return rows[0] ? decodeTerrain(rows[0].cells) : [];
}

// Changes one hex's terrain (terraforming).
export async function setHexTerrain(client: DbClient, worldId: number, q: number, r: number, terrain: TerrainId): Promise<void> {
  const cells = (await loadHexes(client, worldId)).map(([cq, cr, t]) => [cq, cr, cq === q && cr === r ? terrain : t] as const);
  await client.query('UPDATE world_terrain SET cells = $2 WHERE world_id = $1', [worldId, encodeTerrain(cells)]);
}

// Gives a player Svarog's Embers (theirs alone). With no player to give
// them to (an army without an owner), the first member gets them.
export async function addEmbers(client: DbClient, worldId: number, accountId: number | null, n: number): Promise<void> {
  await client.query(
    `UPDATE world_members SET embers = embers + $3 WHERE world_id = $1 AND account_id = COALESCE(
       (SELECT account_id FROM world_members WHERE world_id = $1 AND account_id = $2 AND left_at IS NULL),
       (SELECT account_id FROM world_members WHERE world_id = $1 AND left_at IS NULL ORDER BY joined_at, account_id LIMIT 1))`,
    [worldId, accountId, n],
  );
}

// A player's own Svarog's Embers.
export async function memberEmbers(client: DbClient, worldId: number, accountId: number | null): Promise<number> {
  const { rows } = await client.query<{ embers: number }>('SELECT embers FROM world_members WHERE world_id = $1 AND account_id = $2', [worldId, accountId]);
  return rows[0]?.embers ?? 0;
}

export async function setQuietHours(client: DbClient, worldId: number, window: QuietWindow | null): Promise<void> {
  await client.query('UPDATE worlds SET quiet_start = $2, quiet_end = $3, quiet_utc_offset = $4 WHERE id = $1', [
    worldId,
    window?.start ?? null,
    window?.end ?? null,
    window?.utcOffsetMinutes ?? 0,
  ]);
}

// Spends a player's Svarog's Embers; false if they haven't enough.
export async function spendEmbers(client: DbClient, worldId: number, accountId: number | null, n: number): Promise<boolean> {
  const { rowCount } = await client.query('UPDATE world_members SET embers = embers - $3 WHERE world_id = $1 AND account_id = $2 AND embers >= $3', [worldId, accountId, n]);
  return rowCount === 1;
}

// A front's hatred so far (0 if none), locking the world's row.
async function frontHatred(client: DbClient, worldId: number, front: Front): Promise<number> {
  const { rows } = await client.query<{ hatred: number | null }>(
    'SELECT (hatred->>$2::text)::double precision AS hatred FROM worlds WHERE id = $1 FOR UPDATE',
    [worldId, front],
  );
  return Number(rows[0]?.hatred ?? 0);
}

// A front's hatred rises; returns what it was before.
export async function addFrontHatred(client: DbClient, worldId: number, front: Front, amount: number): Promise<number> {
  const before = await frontHatred(client, worldId, front);
  await client.query('UPDATE worlds SET hatred = hatred || jsonb_build_object($2::text, $3::double precision) WHERE id = $1', [worldId, front, before + amount]);
  return before;
}

// A front's horde sets out: it takes all of the front's hatred, which is
// drained. Returns what it took.
export async function drainFrontHatred(client: DbClient, worldId: number, front: Front): Promise<number> {
  const taken = await frontHatred(client, worldId, front);
  await client.query('UPDATE worlds SET hatred = hatred - $2::text WHERE id = $1', [worldId, front]);
  return taken;
}

// The horde floor (difficulty.json hordeFloor): the power of the strongest
// horde lifted to it so far (0: none yet).
export async function hordeFloor(client: DbClient, worldId: number): Promise<number> {
  const { rows } = await client.query<{ horde_floor: number }>('SELECT horde_floor FROM worlds WHERE id = $1', [worldId]);
  return Number(rows[0]?.horde_floor ?? 0);
}

export async function raiseHordeFloor(client: DbClient, worldId: number, power: number): Promise<void> {
  await client.query('UPDATE worlds SET horde_floor = GREATEST(horde_floor, $2) WHERE id = $1', [worldId, power]);
}

// The events of events.json oncePerRun that have risen this run.
export async function risenEvents(client: DbClient, worldId: number): Promise<string[]> {
  const { rows } = await client.query<{ risen: string[] }>('SELECT risen_events AS risen FROM worlds WHERE id = $1', [worldId]);
  return rows[0]?.risen ?? [];
}

// An event that rises once a run has risen.
export async function markEventRisen(client: DbClient, worldId: number, kind: string): Promise<void> {
  await client.query('UPDATE worlds SET risen_events = array_append(risen_events, $2) WHERE id = $1 AND NOT ($2 = ANY(risen_events))', [worldId, kind]);
}

// A member's research goal (null: none), set now.
export async function setResearchGoal(client: DbClient, worldId: number, accountId: number, tech: string | null, at: Date): Promise<void> {
  await client.query('UPDATE world_members SET research_goal = $3, research_goal_at = $4 WHERE world_id = $1 AND account_id = $2', [worldId, accountId, tech, tech === null ? null : at]);
}

// The share of a member's production given to research (percent).
export async function setResearchShare(client: DbClient, worldId: number, accountId: number, share: number): Promise<void> {
  await client.query('UPDATE world_members SET research_share = $3 WHERE world_id = $1 AND account_id = $2', [worldId, accountId, share]);
}

// The Svarog's Embers given to techs ahead of their turn (tech -> how many).
export async function researchEmbers(client: DbClient, worldId: number): Promise<Record<string, number>> {
  const { rows } = await client.query<{ embers: Record<string, number> }>('SELECT research_embers AS embers FROM worlds WHERE id = $1', [worldId]);
  return rows[0]?.embers ?? {};
}

// `n` more Embers given to `tech` (negative: spent when it begins).
export async function addResearchEmbers(client: DbClient, worldId: number, tech: string, n: number): Promise<void> {
  await client.query(
    `UPDATE worlds SET research_embers = research_embers || jsonb_build_object($2::text, GREATEST(0, COALESCE((research_embers->>$2)::int, 0) + $3::int)) WHERE id = $1`,
    [worldId, tech, n],
  );
}

// `amount` more of a player's aggro with `front` (horde.json aggro).
export async function addAggro(client: DbClient, worldId: number, accountId: number, front: Front, amount: number): Promise<void> {
  await client.query(
    `UPDATE world_members SET aggro = aggro || jsonb_build_object($3::text, COALESCE((aggro->>$3)::double precision, 0) + $4::double precision)
     WHERE world_id = $1 AND account_id = $2`,
    [worldId, accountId, front, amount],
  );
}

// Aggro shrinks by `factor`: one player's (null: everyone's) with one front
// (null: every front).
export async function scaleAggro(client: DbClient, worldId: number, accountId: number | null, front: Front | null, factor: number): Promise<void> {
  const members = (await listMembers(client, worldId)).filter((m) => accountId === null || m.accountId === accountId);
  for (const m of members) {
    const next: Partial<Record<Front, number>> = {};
    for (const [f, n] of Object.entries(m.aggro ?? {}) as [Front, number][]) {
      const v = front === null || f === front ? n * factor : n;
      if (v >= 0.005) next[f] = Math.round(v * 1000) / 1000;
    }
    await client.query('UPDATE world_members SET aggro = $3 WHERE world_id = $1 AND account_id = $2', [worldId, m.accountId, JSON.stringify(next)]);
  }
}
