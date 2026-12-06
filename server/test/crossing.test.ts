// Getting across (sim/crossing.ts): an army or a horde with no bridge in
// its way throws a temporary one across a river; the players' armies (and
// hordes) swim lakes, war bands don't; an army with fighters breaks through the enemy's
// walls. Each costs hours on the road, and they fight the weaker for a
// while once across.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import { loadArmy } from '../src/db/armies.js';
import { insertEnemyWall } from '../src/db/edgeWalls.js';
import { insertEnemySettlement, listEnemySettlements } from '../src/db/enemySettlements.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { getWorld } from '../src/db/worlds.js';
import { handlers } from '../src/scheduler/handlers.js';
import { tick } from '../src/scheduler/worker.js';
import { enemyLands } from '../src/sim/enemyLands.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';
import { crossingSpell, crossingWeakness, weakened } from '../src/sim/crossing.js';
import { hex, hexKey, neighbors } from '../src/sim/hex.js';
import { edgeKey, landOf, withWalls } from '../src/sim/land.js';
import { roadRoute } from '../src/sim/logistics.js';
import { routeFrom } from '../src/sim/waves.js';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;
const H = 3_600_000;
const ARMY = { walls: true, swim: true };

// A corridor of three hexes, the middle one `middle`.
function corridor(middle: string) {
  return new Map([
    [hexKey(hex(0, 0)), 'plains'],
    [hexKey(hex(1, 0)), middle],
    [hexKey(hex(2, 0)), 'plains'],
  ]) as Map<string, never>;
}

describe('getting across', () => {
  it('throws a temporary bridge over a river with none, hours on the road', () => {
    const river = [edgeKey(hex(0, 0), hex(1, 0))];
    const open = roadRoute(data, landOf(corridor('plains'), []), hex(0, 0), hex(2, 0), 1, 1);
    expect(() => roadRoute(data, landOf(corridor('plains'), river), hex(0, 0), hex(2, 0), 1, 1)).toThrow('No road leads there');
    const bridged = roadRoute(data, landOf(corridor('plains'), river), hex(0, 0), hex(2, 0), 1, 1, 0, undefined, ARMY);
    expect(bridged.at(-1)!.atMs - open.at(-1)!.atMs).toBeCloseTo(data.field.bridge.temporary.hours * H, -3);
  });

  it('swims a lake, slowly; caravans and the like still go round', () => {
    expect(() => roadRoute(data, landOf(corridor('lake'), []), hex(0, 0), hex(2, 0), 1, 1)).toThrow('No road leads there');
    const swum = roadRoute(data, landOf(corridor('lake'), []), hex(0, 0), hex(2, 0), 1, 1, 0, undefined, ARMY);
    expect(swum.map((s) => s.q)).toEqual([0, 1, 2]);
    expect(swum[1]!.atMs).toBeCloseTo(data.field.swim.hours * H, -3);
    // A war band doesn't swim.
    expect(() => roadRoute(data, landOf(corridor('lake'), []), hex(0, 0), hex(2, 0), 1, 1, 0, undefined, { walls: false, swim: false })).toThrow();
  });

  it("breaks through the enemy's walls, never the players'", () => {
    const enemy = new Map([[edgeKey(hex(0, 0), hex(1, 0)), [{ gate: false, tier: 1, enemy: true }]]]);
    const route = roadRoute(data, withWalls(landOf(corridor('plains'), []), enemy), hex(0, 0), hex(2, 0), 1, 1, 0, undefined, ARMY);
    expect(route[1]!.atMs).toBeCloseTo((1 + data.field.edgeWalls.tiers[0]!.breakHours) * H, -3);
    // Scouts alone go round (here: no way round).
    expect(() => roadRoute(data, withWalls(landOf(corridor('plains'), []), enemy), hex(0, 0), hex(2, 0), 1, 1, 0, undefined, { walls: false, swim: true })).toThrow();
    const players = new Map([[edgeKey(hex(0, 0), hex(1, 0)), [{ gate: false, tier: 1 }]]]);
    expect(() => roadRoute(data, withWalls(landOf(corridor('plains'), []), players), hex(0, 0), hex(2, 0), 1, 1, 0, undefined, ARMY)).toThrow();
  });

  it('leaves them weaker for a while once across: off a bridge a little, out of a lake a lot', () => {
    const departs = new Date('2026-05-01T00:00:00Z');
    const lake = landOf(corridor('lake'), []);
    const path = roadRoute(data, lake, hex(0, 0), hex(2, 0), 1, 1, 0, undefined, ARMY);
    const ashore = departs.getTime() + path[2]!.atMs;
    expect(crossingWeakness(data, lake, path, departs, new Date(ashore + 0.5 * H), 1)).toBe(data.field.swim.weakness);
    expect(crossingWeakness(data, lake, path, departs, new Date(ashore + (data.field.swim.weakHours + 0.5) * H), 1)).toBe(0);
    // Still in the lake: not out of it yet.
    expect(crossingWeakness(data, lake, path, departs, new Date(ashore - H), 1)).toBe(0);
    const river = landOf(corridor('plains'), [edgeKey(hex(0, 0), hex(1, 0))]);
    const over = roadRoute(data, river, hex(0, 0), hex(2, 0), 1, 1, 0, undefined, ARMY);
    const spell = crossingSpell(data, river, over, departs, new Date(departs.getTime() + over[1]!.atMs), 1)!;
    expect(spell.weakness).toBe(data.field.bridge.temporary.vulnerability);
    expect(spell.until.getTime()).toBe(departs.getTime() + over[1]!.atMs + data.field.bridge.temporary.weakHours * H);
    const stats = weakened(() => ({ attack: 10, defense: 4 }), 0.5)('x');
    expect(stats).toEqual({ attack: 5, defense: 2 });
  });

  it('hordes bridge rivers and swim lakes too', () => {
    const route = (terrain: Map<string, never>, blocked: string[] = []) =>
      routeFrom(data, { terrain: landOf(terrain, blocked), from: hex(0, 0), targets: [{ id: 1, cell: hex(2, 0) }], front: 'east', composition: { steppe_levy: 10 } as never, rng: () => 0, startMs: 0, worldSpeed: 1 });
    const open = route(corridor('plains'))!;
    const bridged = route(corridor('plains'), [edgeKey(hex(0, 0), hex(1, 0))])!;
    expect(bridged.path.map((s) => s.q)).toEqual([0, 1, 2]);
    expect(bridged.arrivesMs).toBeGreaterThan(open.arrivesMs);
    const swum = route(corridor('lake'))!;
    expect(swum.path.map((s) => s.q)).toEqual([0, 1, 2]);
    expect(swum.arrivesMs).toBeGreaterThan(bridged.arrivesMs);
  });
});

describe.skipIf(!TEST_DATABASE_URL)('an army at the enemy walls (postgres)', () => {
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

  // An army standing beside an enemy seat walled on every side, told to
  // march onto it; time runs until it has fought at the walls.
  async function marchOnTheSeat(name: string, units: Record<string, number>) {
    const { token } = (await call('POST', '/v1/auth/guest', undefined, { displayName: name })).body;
    const created = (await call('POST', '/v1/worlds', token, { name, maxPlayers: 1, speed: 10 })).body;
    const started = (await call('POST', `/v1/worlds/${created.id}/start`, token)).body;
    const village = started.villages[0];
    const worldId = created.id as number;
    const world = await inTransaction(db, (c) => getWorld(c, worldId));
    const front = world.activeFronts[0]!;
    const lands = enemyLands(data, world.seed, world.radius!, world.activeFronts);
    const inLands = (h: { q: number; r: number }) => lands.some((e) => e.cell.q === h.q && e.cell.r === h.r && data.terrain.terrain[e.terrain].moveCost !== null);
    const into = lands.find((e) => e.front === front && e.band === 2 && data.terrain.terrain[e.terrain].moveCost !== null && neighbors(e.cell).filter(inLands).length >= 3)!.cell;
    const from = neighbors(into).find(inLands)!;
    await db.query('DELETE FROM enemy_settlements WHERE world_id = $1', [worldId]);
    await db.query('DELETE FROM enemy_bands WHERE world_id = $1', [worldId]);
    await db.query('DELETE FROM edge_walls WHERE world_id = $1 AND front IS NOT NULL', [worldId]);
    await inTransaction(db, async (c) => {
      await insertEnemySettlement(c, worldId, { front, kind: 'seat', band: 2, cell: into, foundedAt: new Date(now.getTime() - 86_400_000) });
      for (const n of neighbors(into)) await insertEnemyWall(c, worldId, n, into, front);
    });
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO armies (world_id, owner_account_id, home_village_id, status, orders, target_q, target_r, units, path, departs_at, arrives_at)
       VALUES ($1, $2, $3, 'stationed', 'hold', $4, $5, $6, $7, $8, $8) RETURNING id`,
      [worldId, started.members[0].accountId, village.id, from.q, from.r, JSON.stringify(units), JSON.stringify([{ q: village.q, r: village.r, atMs: 0 }, { q: from.q, r: from.r, atMs: 3_600_000 }]), now],
    );
    const armyId = rows[0]!.id;
    const moved = await call('POST', `/v1/armies/${armyId}/move`, token, { target: { q: into.q, r: into.r } });
    expect(moved.status).toBe(200);
    for (let i = 0; i < 60; i++) {
      now = new Date(now.getTime() + 60_000);
      await tick(db, now, scheduler);
      const { rows: fought } = await db.query('SELECT 1 FROM battles WHERE world_id = $1', [worldId]);
      if (fought.length) break;
    }
    return { worldId, armyId, from, into };
  }

  it('storms the walls of a settlement it marches on, and marches on in', async () => {
    const r = await marchOnTheSeat('Through', { axe_levy: 400 });
    const { rows } = await db.query<{ setup: { raid?: { siege?: boolean } }; status: string }>('SELECT setup, status FROM battles WHERE world_id = $1', [r.worldId]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.setup.raid?.siege).toBe(true);
    expect(rows[0]!.status).toBe('cleared');
    const [seat] = await inTransaction(db, (c) => listEnemySettlements(c, r.worldId));
    expect(seat!.sackedUntil).not.toBeNull();
    const army = await inTransaction(db, (c) => loadArmy(c, r.armyId));
    expect(army.status).toBe('marching');
    expect(army.targetQ).toBe(r.into.q);
  });

  it('stops outside the walls when the garrison holds', async () => {
    const r = await marchOnTheSeat('Held', { axe_levy: 25 });
    const army = await inTransaction(db, (c) => loadArmy(c, r.armyId));
    expect(army.status).toBe('stationed');
    expect(army.targetQ !== r.into.q || army.targetR !== r.into.r).toBe(true);
    const [seat] = await inTransaction(db, (c) => listEnemySettlements(c, r.worldId));
    expect(seat!.sackedUntil).toBeNull();
  });
});
