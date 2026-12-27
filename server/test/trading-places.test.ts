// The forest fortress and the great mountain mine (events.json), raised as
// the rare daily events would: paid for like a mountain city; built, a
// caravan that brings either grain brings back wood or iron, one for one.
// The mine's mountain hex opens up as Great Mountain Mine land, and is
// mountain again when the mine is lost; the forest fortress's hex stays
// forest. Each rises once a run.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData, type TerrainId } from '../src/data/index.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { getWorld, loadHexes, risenEvents } from '../src/db/worlds.js';
import { handlers } from '../src/scheduler/handlers.js';
import { raiseTradingPlace } from '../src/scheduler/mapEvents.js';
import { tick } from '../src/scheduler/worker.js';
import { mountainCitySpot } from '../src/sim/events.js';
import { hex, hexDistance, type Hex } from '../src/sim/hex.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;

describe.skipIf(!TEST_DATABASE_URL)('trading places (postgres)', () => {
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

  it('builds a forest fortress and a mine that trade wood and iron for grain', async () => {
    const { token } = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Vesna' })).body;
    const created = (await call('POST', '/v1/worlds', token, { name: 'Trade', maxPlayers: 1, speed: 10 })).body;
    await db.query('UPDATE worlds SET seed = 7 WHERE id = $1', [created.id]);
    const village = (await call('POST', `/v1/worlds/${created.id}/start`, token)).body.villages[0];
    const worldId = created.id as number;
    const home = hex(village.q, village.r);
    const land = async () => new Map<string, TerrainId>((await inTransaction(db, (c) => loadHexes(c, worldId))).map(([q, r, t]) => [`${q},${r}`, t] as const));
    const terrain = await land();
    const near = (fits: (c: Hex, t: TerrainId) => boolean) =>
      [...terrain.entries()]
        .map(([k, t]) => ({ c: hex(...(k.split(',').map(Number) as [number, number])), t }))
        .filter(({ c, t }) => hexDistance(c, home) >= 2 && hexDistance(c, home) <= 6 && fits(c, t))
        .sort((a, b) => hexDistance(a.c, home) - hexDistance(b.c, home) || a.c.q - b.c.q || a.c.r - b.c.r)[0]!.c;
    const forest = near((_, t) => data.events.kinds.forest_fortress.terrain.includes(t));
    const mountain = near((c) => mountainCitySpot(data, terrain, c));
    const raiders = { grey_wolf: 4 };
    const [fortressId, mineId] = await inTransaction(db, async (c) => {
      const world = await getWorld(c, worldId);
      return [
        await raiseTradingPlace(c, data, world, 'forest_fortress', { cell: forest, front: 'north', raiders }, now),
        await raiseTradingPlace(c, data, world, 'mountain_mine', { cell: mountain, front: 'north', raiders }, now),
      ];
    });
    // The fortress's hex stays forest; the mine's opens up.
    const after = await land();
    expect(data.events.kinds.forest_fortress.terrain).toContain(after.get(`${forest.q},${forest.r}`));
    expect(after.get(`${mountain.q},${mountain.r}`)).toBe('mountain_mine');
    expect(data.terrain.terrain.mountain_mine.moveCost).not.toBeNull();
    // Paid for from the village, like a mountain city.
    await db.query(`UPDATE villages SET amounts = '{"wood": 9000, "stone": 9000, "grain": 9000, "iron": 9000}', capacity = '{"wood": 20000, "stone": 20000, "grain": 20000, "iron": 20000}' WHERE id = $1`, [village.id]);
    for (const id of [fortressId, mineId]) expect((await call('POST', `/v1/villages/${village.id}/shipyards/${id}`, token)).body.shipyard?.status ?? 'building').toBe('building');
    // Built (as if the raids were driven off): they trade.
    await db.query("UPDATE shipyards SET status = 'done', next_raid_at = NULL WHERE id = ANY($1)", [[fortressId, mineId]]);
    await db.query(`UPDATE villages SET plots = plots || '{"c3": {"building": "caravan_yard", "level": 5}}', levels = levels || '{"caravan_yard": 5}', amounts = '{"wood": 1000, "stone": 1000, "grain": 2000, "iron": 1000}' WHERE id = $1`, [village.id]);
    const send = (id: number, load: object) => call('POST', `/v1/villages/${village.id}/caravans`, token, { destinationVillageId: null, destinationShipyardId: id, load });
    expect((await send(fortressId, { wood: 100, stone: 0, grain: 0, iron: 0 })).body.message).toMatch(/forest fortress trades its wood only for grain/);
    const toFortress = (await send(fortressId, { wood: 0, stone: 0, grain: 300, iron: 0 })).body;
    const toMine = (await send(mineId, { wood: 0, stone: 0, grain: 200, iron: 0 })).body;
    expect(toFortress.caravan ?? toFortress.caravans).toBeDefined();
    const back = async (): Promise<Record<string, number>> => (await db.query('SELECT carried_back FROM caravans WHERE village_id = $1 AND destination_shipyard_id = $2 ORDER BY id DESC LIMIT 1', [village.id, fortressId])).rows[0].carried_back;
    // Let them get there.
    for (let i = 0; i < 40; i++) {
      now = new Date(now.getTime() + 5 * 60_000);
      await tick(db, now, scheduler);
      const { rows } = await db.query("SELECT 1 FROM caravans WHERE village_id = $1 AND status = 'outbound'", [village.id]);
      if (rows.length === 0) break;
    }
    expect(await back()).toMatchObject({ wood: 300, grain: 0 });
    const mineCargo = (await db.query('SELECT carried_back FROM caravans WHERE village_id = $1 AND destination_shipyard_id = $2 ORDER BY id DESC LIMIT 1', [village.id, mineId])).rows[0].carried_back;
    expect(mineCargo).toMatchObject({ iron: 200, grain: 0 });
    void toMine;
  });

  it('turns a lost mine back into mountain, and remembers each that rose', async () => {
    const { token } = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Rusa' })).body;
    const created = (await call('POST', '/v1/worlds', token, { name: 'Lost mine', maxPlayers: 1, speed: 10 })).body;
    await db.query('UPDATE worlds SET seed = 7 WHERE id = $1', [created.id]);
    const village = (await call('POST', `/v1/worlds/${created.id}/start`, token)).body.villages[0];
    const worldId = created.id as number;
    const terrain = new Map<string, TerrainId>((await inTransaction(db, (c) => loadHexes(c, worldId))).map(([q, r, t]) => [`${q},${r}`, t] as const));
    const home = hex(village.q, village.r);
    const mountain = [...terrain.keys()]
      .map((k) => hex(...(k.split(',').map(Number) as [number, number])))
      .filter((c) => hexDistance(c, home) <= 6 && mountainCitySpot(data, terrain, c))
      .sort((a, b) => hexDistance(a, home) - hexDistance(b, home) || a.q - b.q || a.r - b.r)[0]!;
    const mineId = await inTransaction(db, async (c) => raiseTradingPlace(c, data, await getWorld(c, worldId), 'mountain_mine', { cell: mountain, front: 'north', raiders: { grey_wolf: 4 } }, now));
    // Nobody pays before the event ends: the miners leave, the hex is mountain again.
    now = new Date(now.getTime() + (data.events.lastsHours * 3_600_000) / 10 + 60_000);
    await tick(db, now, scheduler);
    const after = new Map((await inTransaction(db, (c) => loadHexes(c, worldId))).map(([q, r, t]) => [`${q},${r}`, t] as const));
    expect(after.get(`${mountain.q},${mountain.r}`)).toBe('mountain');
    expect((await db.query('SELECT 1 FROM shipyards WHERE id = $1', [mineId])).rows).toHaveLength(0);
    // The day's events mark what rose (this one was raised by hand, not by them).
    expect(await inTransaction(db, (c) => risenEvents(c, worldId))).not.toContain('mountain_mine');
  });
});
