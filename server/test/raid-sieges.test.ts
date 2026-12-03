// Sieges on a raid's road (raids.json siege): a raid breaks through the
// enemy's walls; with a settlement's garrison (and the hero or general
// stationed there, enemy-lands.json champions) or a war band behind them,
// it is a siege. Won, the walls lose a tier, the settlement is sacked and
// its champion falls (a hero may leave an Ember); lost, the raid goes home.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import { loadArmy, saveArmy } from '../src/db/armies.js';
import { edgeWallAt, insertEnemyWall, saveEdgeWall } from '../src/db/edgeWalls.js';
import { insertEnemySettlement, listEnemySettlements } from '../src/db/enemySettlements.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { getWorld } from '../src/db/worlds.js';
import { handlers } from '../src/scheduler/handlers.js';
import { scheduleEvent } from '../src/scheduler/events.js';
import { tick } from '../src/scheduler/worker.js';
import { championFactors, settlementChampion } from '../src/sim/enemyChampions.js';
import { enemyLands } from '../src/sim/enemyLands.js';
import { hex, hexKey, neighbors } from '../src/sim/hex.js';
import { landOf, withWalls } from '../src/sim/land.js';
import { raidRoad, siegeWallDefense } from '../src/sim/raids.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;

describe('sieges on a raid road', () => {
  it('breaks through an enemy wall when that is quicker than going round', () => {
    const world = { seed: 7, radius: 10, activeFronts: ['north', 'south'] };
    const lands = enemyLands(data, world.seed, world.radius, ['north', 'south']);
    const terrain = new Map(lands.map((e) => [hexKey(e.cell), e.terrain]));
    const from = lands.find((e) => e.front === 'north' && e.band === 1)!.cell;
    const input = { world, from, front: 'north', toBand: 2, sight: 4, scouts: 0, hexesPerHour: 2, worldSpeed: 1 };
    const open = raidRoad(data, { ...input, land: landOf(terrain, []) })!;
    expect(open.length).toBeGreaterThan(1);
    // Walls of the enemy all round the first step: it breaks through one.
    const walls = new Map(neighbors(from).map((n) => [[from, n].map(hexKey).sort().join('|'), [{ gate: false, tier: 1, enemy: true }]]));
    const walled = raidRoad(data, { ...input, land: withWalls(landOf(terrain, []), walls as never) });
    expect(walled).not.toBeNull();
    expect(walled!.at(-1)!.atMs).toBeGreaterThan(open.at(-1)!.atMs);
  });

  it('shelters the defenders behind the walls, the champions make them stronger', () => {
    expect(siegeWallDefense(data, [{ tier: 1 }])).toBeCloseTo(data.walls.defensePerLevel * data.field.edgeWalls.gatehouse.fortRingLevels[0]!);
    expect(siegeWallDefense(data, [{ tier: 3 }, { tier: 1 }])).toBeGreaterThan(siegeWallDefense(data, [{ tier: 3 }]));
    const seat = settlementChampion(data, 1, { id: 1, front: 'east', kind: 'seat' })!;
    expect(seat.kind).toBe('hero');
    expect(data.leaders.fronts.east!.names).toContain(seat.name);
    expect(championFactors(data, seat).attack).toBeCloseTo(1 + data.enemyLands.champions.hero.attack);
    expect(championFactors(data, null)).toEqual({ attack: 1, defense: 1 });
    const camps = Array.from({ length: 50 }, (_, id) => settlementChampion(data, 3, { id, front: 'west', kind: 'camp' }));
    expect(camps.every((c) => c === null || c.kind === 'general')).toBe(true);
    expect(camps.some((c) => c?.name.startsWith(data.enemyLands.champions.generalTitles.west!))).toBe(true);
  });
});

describe.skipIf(!TEST_DATABASE_URL)('sieges on a raid road (postgres)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;
  let now = new Date('2026-05-01T10:00:00Z');

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDb());
    app = await buildApp({ db, scheduler, clock: () => now });
  });
  afterAll(async () => {
    await app?.close();
    await cleanup?.();
  });

  async function call(method: string, url: string, token?: string, body?: unknown) {
    const res = await app.inject({ method: method as 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(body === undefined ? {} : { payload: body as object }) });
    return { status: res.statusCode, body: res.json() };
  }

  // A raid standing at the edge, its road over an enemy wall into a seat.
  async function raidAtTheWalls(name: string, units: Record<string, number>) {
    const { token } = (await call('POST', '/v1/auth/guest', undefined, { displayName: name })).body;
    const created = (await call('POST', '/v1/worlds', token, { name, maxPlayers: 1, speed: 10 })).body;
    const started = (await call('POST', `/v1/worlds/${created.id}/start`, token)).body;
    const village = started.villages[0];
    const worldId = created.id as number;
    const world = await inTransaction(db, (c) => getWorld(c, worldId));
    const front = world.activeFronts[0]!;
    const lands = enemyLands(data, world.seed, world.radius!, world.activeFronts);
    const into = lands.find((e) => e.front === front && e.band === 2 && data.terrain.terrain[e.terrain].moveCost !== null)!.cell;
    const from = neighbors(into).find((n) => lands.some((e) => e.cell.q === n.q && e.cell.r === n.r))!;
    await db.query('DELETE FROM enemy_settlements WHERE world_id = $1', [worldId]);
    const settlementId = await inTransaction(db, async (c) => {
      const id = await insertEnemySettlement(c, worldId, { front, kind: 'seat', band: 2, cell: into, foundedAt: new Date(now.getTime() - 86_400_000) });
      await insertEnemyWall(c, worldId, from, into, front);
      const wall = (await edgeWallAt(c, worldId, from, into, 0))!;
      await saveEdgeWall(c, worldId, { ...wall, tier: 2 });
      return id;
    });
    // The raid, on its road at the edge.
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO armies (world_id, owner_account_id, home_village_id, status, orders, target_q, target_r, units, path, departs_at, arrives_at)
       VALUES ($1, $2, $3, 'stationed', 'raid', $4, $5, $6, $7, $8, $8) RETURNING id`,
      // Its road out to the edge (the way it comes home).
      [worldId, started.members[0].accountId, village.id, from.q, from.r, JSON.stringify(units), JSON.stringify([{ q: village.q, r: village.r, atMs: 0 }, { q: from.q, r: from.r, atMs: 3_600_000 }]), now],
    );
    const armyId = rows[0]!.id;
    await inTransaction(db, async (c) => {
      const army = await loadArmy(c, armyId);
      await saveArmy(c, { ...army, raid: { front, depth: 1, stage: 0, battles: [], finds: [], road: [{ q: from.q, r: from.r, atMs: 0 }, { q: into.q, r: into.r, atMs: 3_600_000 }], edgeAt: now.toISOString(), stageAt: [3_600_000, 3_600_000] } });
      await scheduleEvent(c, worldId, new Date(now.getTime() + 1), 'raid_wall', { armyId, q: into.q, r: into.r });
    });
    now = new Date(now.getTime() + 1);
    await tick(db, now, scheduler);
    return { worldId, token, armyId, settlementId, from, into, accountId: started.members[0].accountId as number };
  }

  it('storms the walls of a seat: walls a tier lower, sacked, its hero slain', async () => {
    const r = await raidAtTheWalls('Storm', { axe_levy: 400 });
    const { rows } = await db.query<{ setup: { raid?: { siege?: boolean } }; status: string }>('SELECT setup, status FROM battles WHERE world_id = $1', [r.worldId]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.setup.raid?.siege).toBe(true);
    expect(rows[0]!.status).toBe('cleared');
    const wall = await inTransaction(db, (c) => edgeWallAt(c, r.worldId, r.from, r.into, 0));
    expect(wall?.tier).toBe(1);
    const [seat] = await inTransaction(db, (c) => listEnemySettlements(c, r.worldId));
    expect(seat!.sackedUntil!.getTime()).toBeGreaterThan(now.getTime());
    expect(seat!.championSlainAt).not.toBeNull();
    const army = await inTransaction(db, (c) => loadArmy(c, r.armyId));
    expect(army.raid!.battles.at(-1)).toMatchObject({ siege: true, won: true });
  });

  it('goes home beaten when the garrison holds', async () => {
    // Too few to win, enough that some come home.
    const r = await raidAtTheWalls('Beaten', { axe_levy: 25 });
    const army = await inTransaction(db, (c) => loadArmy(c, r.armyId));
    // Beaten: home with what is left, by the road it came.
    expect(army.status).toBe('returning');
    const [seat] = await inTransaction(db, (c) => listEnemySettlements(c, r.worldId));
    expect(seat!.sackedUntil).toBeNull();
    expect((await inTransaction(db, (c) => edgeWallAt(c, r.worldId, r.from, r.into, 0)))?.tier).toBe(2);
  });
});
