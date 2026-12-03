// Sieges at the walls along the edges (field.json edgeWalls): a horde that
// comes up to a wall with anyone behind it (a village with troops, armies
// holding the hex, a fort, the Holy City's guard) fights a siege there, the
// wall its outer ring; a village with walls of its own is two wall lines.
// With nobody behind it, the horde tears the wall down and marches on.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import { loadBattle } from '../src/db/battles.js';
import { saveEdgeWall, insertEdgeWall, edgeWallAt } from '../src/db/edgeWalls.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { loadWave } from '../src/db/waves.js';
import { getWorld } from '../src/db/worlds.js';
import { planBreaches } from '../src/scheduler/edgeWalls.js';
import { handlers } from '../src/scheduler/handlers.js';
import { tick } from '../src/scheduler/worker.js';
import { hex, type Hex } from '../src/sim/hex.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;
// (No cultists: their Avatar would raze the villages under siege here.)
data.events.kinds.ritual.weight = 0;

describe.skipIf(!TEST_DATABASE_URL)('sieges at edge walls (postgres)', () => {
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

  // A wall (tier `tier`) of the village's owner along a|b.
  async function wallAlong(worldId: number, villageId: number, owner: number, a: Hex, b: Hex, kind: 'wall' | 'gate', tier: number) {
    await inTransaction(db, async (c) => {
      await insertEdgeWall(c, worldId, { a, b, kind, builtBy: villageId, ownerAccountId: owner, completesAt: null, side: 0 });
      const wall = (await edgeWallAt(c, worldId, a, b, 0))!;
      await saveEdgeWall(c, worldId, { ...wall, tier, status: 'standing' });
    });
  }

  // A world whose first horde has set out; then it is given the road
  // `cells` (an hour a step from now), ending at the village or, with
  // `holy`, the Holy City, and a wall (tier 2) on the last edge of it.
  async function hordeAtTheWalls(name: string, road: (village: Hex) => Hex[], wallOn = 1) {
    const { token, account } = (await call('POST', '/v1/auth/guest', undefined, { displayName: name })).body;
    const created = (await call('POST', '/v1/worlds', token, { name, maxPlayers: 1, speed: 10 })).body;
    const started = (await call('POST', `/v1/worlds/${created.id}/start`, token)).body;
    const village = started.villages[0];
    await db.query('DELETE FROM camps WHERE world_id = $1', [created.id]);
    now = new Date(started.waves[0].spawnAt);
    await tick(db, now, scheduler);
    const waveId: number = started.waves[0].id;
    const cells = road(hex(village.q, village.r));
    const spawnAt = (await inTransaction(db, (c) => loadWave(c, waveId))).spawnAt;
    const base = now.getTime() - spawnAt.getTime();
    const hour = 3_600_000 / 10;
    const path = cells.map((c, i) => ({ q: c.q, r: c.r, atMs: base + i * hour }));
    const end = cells.at(-1)!;
    const toVillage = end.q === village.q && end.r === village.r;
    await db.query("UPDATE scheduled_events SET status = 'done' WHERE world_id = $1 AND status = 'pending' AND payload @> $2::jsonb", [created.id, JSON.stringify({ waveId })]);
    await db.query('UPDATE waves SET path = $2, target_village_id = $3, arrives_at = $4 WHERE id = $1', [waveId, JSON.stringify(path), toVillage ? village.id : null, new Date(spawnAt.getTime() + path.at(-1)!.atMs)]);
    await db.query("INSERT INTO scheduled_events (world_id, due_at, type, payload) VALUES ($1, $2, 'wave_arrive', $3)", [created.id, new Date(spawnAt.getTime() + path.at(-1)!.atMs), JSON.stringify({ waveId })]);
    // The wall across the road, `wallOn` edges from its end.
    const a = cells[cells.length - 1 - wallOn]!;
    const b = cells[cells.length - wallOn]!;
    await wallAlong(created.id, village.id, account.id, a, b, 'wall', 2);
    const wave = await inTransaction(db, async (c) => {
      const w = await loadWave(c, waveId);
      await planBreaches(c, await getWorld(c, created.id), w, 0);
      return w;
    });
    return { worldId: created.id as number, token, owner: account.id as number, village, wave, behind: b, wallAt: new Date(spawnAt.getTime() + path[cells.length - 1 - wallOn]!.atMs + 1) };
  }
  const westOf = (v: Hex) => [hex(v.q - 2, v.r), hex(v.q - 1, v.r), v];
  // The horde's own battles there (a daily map event's Avatar may strike too).
  const battleAt = async (worldId: number, cell: Hex, waveId: number) =>
    (await db.query<{ id: number }>('SELECT id FROM battles WHERE world_id = $1 AND q = $2 AND r = $3 AND wave_id = $4 ORDER BY id', [worldId, cell.q, cell.r, waveId])).rows;

  it('besieges a village behind an edge wall: two wall lines', async () => {
    const w = await hordeAtTheWalls('Siege', westOf);
    // Walls of its own (level 3) and a garrison to man them.
    const { rows } = await db.query<{ plots: Record<string, unknown> }>('SELECT plots FROM villages WHERE id = $1', [w.village.id]);
    await db.query(`UPDATE villages SET plots = $2, garrison = '{"spearman": 40, "archer": 20}' WHERE id = $1`, [w.village.id, JSON.stringify({ ...rows[0]!.plots, w: { building: 'wall', level: 3 } })]);
    now = w.wallAt;
    await tick(db, now, scheduler);
    // The battle at the village began at the edge wall, before the horde arrived.
    expect((await inTransaction(db, (c) => loadWave(c, w.wave.id))).status).toBe('battling');
    const [found] = await battleAt(w.worldId, w.behind, w.wave.id);
    const battle = await inTransaction(db, (c) => loadBattle(c, found!.id));
    expect(battle.villageId).toBe(w.village.id);
    expect(battle.setup.rings).toHaveLength(1);
    expect(battle.setup.rings![0]).toMatchObject({ ring: 3, tier: 2 });
    expect(battle.setup.wall?.level).toBe(3);
    // Round on: the edge wall is battered first, the village's walls after.
    for (let i = 0; i < 20; i++) {
      now = new Date(now.getTime() + data.battle.roundMinutes * 60_000);
      await tick(db, now, scheduler);
    }
    const fought = await inTransaction(db, (c) => loadBattle(c, found!.id));
    const battered = fought.rounds.filter((r) => r.wallLeft !== undefined);
    expect(battered.length).toBeGreaterThan(0);
    expect(battered[0]!.ring).toBe(3);
    const firstInner = battered.findIndex((r) => r.ring === undefined);
    if (firstInner >= 0) expect(battered.slice(0, firstInner).some((r) => r.breach)).toBe(true);
  });

  it('besieges an army holding the hex behind a wall', async () => {
    const w = await hordeAtTheWalls('Hold', westOf, 2);
    await db.query(`UPDATE villages SET garrison = '{}' WHERE id = $1`, [w.village.id]);
    await db.query(
      `INSERT INTO armies (world_id, owner_account_id, home_village_id, status, orders, target_q, target_r, units, path, departs_at, arrives_at)
       VALUES ($1, $2, $3, 'stationed', 'hold', $4, $5, '{"spearman": 30}', $6, $7, $7)`,
      // Its road out from home (the way it comes back).
      [w.worldId, w.owner, w.village.id, w.behind.q, w.behind.r, JSON.stringify([{ q: w.village.q, r: w.village.r, atMs: 0 }, { q: w.behind.q, r: w.behind.r, atMs: 3_600_000 }]), now],
    );
    now = w.wallAt;
    await tick(db, now, scheduler);
    const rows = await battleAt(w.worldId, w.behind, w.wave.id);
    expect(rows).toHaveLength(1);
    const battle = await inTransaction(db, (c) => loadBattle(c, rows[0]!.id));
    expect(battle.setup.rings![0]).toMatchObject({ ring: 3, tier: 2 });
    now = new Date(now.getTime() + data.battle.roundMinutes * 60_000);
    await tick(db, now, scheduler);
    const fought = await inTransaction(db, (c) => loadBattle(c, rows[0]!.id));
    expect(fought.rounds[0]?.ring).toBe(3);
  });

  it("besieges the Holy City's guard behind a wall on its edge", async () => {
    const w = await hordeAtTheWalls('Holy', () => [hex(-2, 0), hex(-1, 0), hex(0, 0)]);
    now = w.wallAt;
    await tick(db, now, scheduler);
    const rows = await battleAt(w.worldId, hex(0, 0), w.wave.id);
    expect(rows).toHaveLength(1);
    const battle = await inTransaction(db, (c) => loadBattle(c, rows[0]!.id));
    expect(battle.setup.holyCity).toBe(true);
    expect(battle.setup.rings![0]).toMatchObject({ ring: 3, tier: 2 });
  });

  it('lets a horde tear down a wall with nobody behind it', async () => {
    const w = await hordeAtTheWalls('Empty', westOf);
    await db.query(`UPDATE villages SET garrison = '{}' WHERE id = $1`, [w.village.id]);
    now = w.wallAt;
    await tick(db, now, scheduler);
    expect((await inTransaction(db, (c) => loadWave(c, w.wave.id))).status).toBe('marching');
    expect(await battleAt(w.worldId, w.behind, w.wave.id)).toHaveLength(0);
  });
});
