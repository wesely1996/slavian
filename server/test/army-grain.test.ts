// An army leaving where it stands (a fort or a village) takes none of its
// grain: its owner takes grain there, or leaves it, as much as they choose.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import { insertFort, loadFort, markFortStanding, setFortGrain } from '../src/db/forts.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { loadLand } from '../src/db/rivers.js';
import { loadVillage } from '../src/db/villages.js';
import { amountsAt } from '../src/sim/resources.js';
import { handlers } from '../src/scheduler/handlers.js';
import { tick } from '../src/scheduler/worker.js';
import { hex, hexDistance } from '../src/sim/hex.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;

describe.skipIf(!TEST_DATABASE_URL)('an army\'s grain where it stands (postgres)', () => {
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

  it('takes none of its grain, though it set out half fed', async () => {
    const { token, account } = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Mila' })).body;
    const created = (await call('POST', '/v1/worlds', token, { name: 'Fort grain', maxPlayers: 1, speed: 10 })).body;
    await db.query('UPDATE worlds SET seed = 7 WHERE id = $1', [created.id]);
    const village = (await call('POST', `/v1/worlds/${created.id}/start`, token)).body.villages[0];
    await db.query(`UPDATE villages SET garrison = '{"spearman": 20}', amounts = jsonb_set(amounts, '{grain}', '1000') WHERE id = $1`, [village.id]);
    // A standing fort two hexes off, its Granary stocked.
    const land = await inTransaction(db, (c) => loadLand(c, created.id));
    const spot = [...land.entries()]
      .map(([key, t]) => ({ q: Number(key.split(',')[0]), r: Number(key.split(',')[1]), t }))
      .filter((c) => data.terrain.terrain[c.t]?.moveCost !== null && (c.q !== 0 || c.r !== 0))
      .find((c) => hexDistance(hex(c.q, c.r), hex(village.q, village.r)) === 2)!;
    const fort = await inTransaction(db, async (c) => {
      const f = await insertFort(c, { kind: 'fort', worldId: created.id, ownerAccountId: account.id, villageId: village.id, q: spot.q, r: spot.r, completesAt: now, plots: {} });
      await markFortStanding(c, f.id);
      await setFortGrain(c, f.id, 1000);
      return f;
    });
    // An army holds it, its own grain nearly gone.
    const sent = (await call('POST', `/v1/villages/${village.id}/armies`, token, { target: { q: spot.q, r: spot.r }, units: { spearman: 10 }, orders: 'hold' })).body.army;
    now = new Date(sent.arrivesAt);
    await tick(db, now, scheduler);
    await db.query('UPDATE armies SET supply = 1, supply_at = $2 WHERE id = $1', [sent.id, now]);
    const before = (await inTransaction(db, (c) => loadFort(c, fort.id)))!.grain;
    // It leaves for home: the fort keeps its grain (it owes nothing for no time there).
    const moved = await call('POST', `/v1/armies/${sent.id}/move`, token, { villageId: village.id });
    expect(moved.status).toBe(200);
    const after = (await inTransaction(db, (c) => loadFort(c, fort.id)))!.grain;
    expect(after).toBeCloseTo(before, 0);
    expect(moved.body.army.supply).toBeLessThan(2);
    // Told to take some there, it takes just that (a fresh army on the fort).
    const second = (await call('POST', `/v1/villages/${village.id}/armies`, token, { target: { q: spot.q, r: spot.r }, units: { spearman: 5 }, orders: 'hold' })).body.army;
    now = new Date(second.arrivesAt);
    await tick(db, now, scheduler);
    await db.query('UPDATE armies SET supply = 1, supply_at = $2 WHERE id = $1', [second.id, now]);
    const filled = await call('POST', `/v1/armies/${second.id}/resupply`, token, { grain: 7 });
    expect(filled.status).toBe(200);
    expect((await inTransaction(db, (c) => loadFort(c, fort.id)))!.grain).toBeCloseTo(after - 7, 0);
    expect(filled.body.army.supply).toBeCloseTo(8, 0);
  });

  it('an army sent later takes what is there when it sets out, down to the village floor', async () => {
    now = new Date('2026-05-01T10:00:00Z');
    const { token } = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Rada' })).body;
    const created = (await call('POST', '/v1/worlds', token, { name: 'Later grain', maxPlayers: 1, speed: 10 })).body;
    await db.query('UPDATE worlds SET seed = 7 WHERE id = $1', [created.id]);
    const village = (await call('POST', `/v1/worlds/${created.id}/start`, token)).body.villages[0];
    await db.query(`UPDATE villages SET garrison = '{"spearman": 30}' WHERE id = $1`, [village.id]);
    const land = await inTransaction(db, (c) => loadLand(c, created.id));
    const spot = [...land.entries()]
      .map(([key, t]) => ({ q: Number(key.split(',')[0]), r: Number(key.split(',')[1]), t }))
      .filter((c) => data.terrain.terrain[c.t]?.moveCost !== null && (c.q !== 0 || c.r !== 0))
      .find((c) => hexDistance(hex(c.q, c.r), hex(village.q, village.r)) === 2)!;
    const setGrain = (n: number) => db.query(`UPDATE villages SET amounts = jsonb_set(amounts, '{grain}', $2::text::jsonb), settled_at = $3 WHERE id = $1`, [village.id, String(n), now]);
    const later = async (army: Record<string, unknown>) => {
      const at = new Date(now.getTime() + 10 * 60_000);
      const placed = await call('POST', `/v1/villages/${village.id}/orders`, token, { kind: 'march', at: at.toISOString(), army: { target: { q: spot.q, r: spot.r }, units: { spearman: 10 }, orders: 'hold', ...army } });
      expect(placed.status).toBe(200);
      now = at;
      await tick(db, now, scheduler);
      const armies = (await db.query<{ supply: number }>('SELECT supply FROM armies WHERE home_village_id = $1 ORDER BY id DESC LIMIT 1', [village.id])).rows;
      return armies[0]?.supply ?? null;
    };
    const grainNow = async () => amountsAt((await inTransaction(db, (c) => loadVillage(c, village.id))).state.ledger, now).grain;
    // No amount given: all it can carry, but the village keeps its floor
    // (the grain is counted as it sets out, not when it was ordered).
    await call('PUT', `/v1/villages/${village.id}/army-floor`, token, { grain: 600 });
    await setGrain(700);
    const first = await later({});
    expect(first).toBeGreaterThan(100);
    expect(first).toBeLessThan(240);
    expect(await grainNow()).toBeCloseTo(600, 0);
    // An amount more than the granary holds by then: it goes with what there
    // is (it used to refuse to set out).
    await setGrain(50);
    const second = await later({ grain: 200 });
    expect(second).toBeGreaterThanOrEqual(50);
    expect(second).toBeLessThan(200);
    expect(await grainNow()).toBeCloseTo(0, 0);
  });

  it('takes none of a village\'s grain when it leaves; takes and leaves as told', async () => {
    const guest = async (displayName: string) => (await call('POST', '/v1/auth/guest', undefined, { displayName })).body as { token: string; account: { id: number } };
    const vid = await guest('Vid');
    const ola = await guest('Ola');
    const created = (await call('POST', '/v1/worlds', vid.token, { name: 'Village grain', maxPlayers: 2, speed: 10 })).body;
    await call('POST', '/v1/worlds/join', ola.token, { inviteCode: created.inviteCode });
    await db.query('UPDATE worlds SET seed = 7 WHERE id = $1', [created.id]);
    const started = (await call('POST', `/v1/worlds/${created.id}/start`, vid.token)).body;
    const a = started.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === vid.account.id);
    const b = started.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === ola.account.id);
    await db.query(`UPDATE villages SET garrison = '{"spearman": 20}', amounts = jsonb_set(amounts, '{grain}', '1000') WHERE id = $1`, [a.id]);
    await db.query(`UPDATE villages SET amounts = jsonb_set(amounts, '{grain}', '500') WHERE id = $1`, [b.id]);
    const grainOf = async (id: number) => amountsAt((await inTransaction(db, (c) => loadVillage(c, id))).state.ledger, now).grain;
    // Vid's army stands guard in Ola's village, its own grain nearly gone.
    const sent = (await call('POST', `/v1/villages/${a.id}/armies`, vid.token, { targetVillageId: b.id, units: { spearman: 10 }, orders: 'support' })).body.army;
    now = new Date(sent.arrivesAt);
    await tick(db, now, scheduler);
    await db.query('UPDATE armies SET supply = 1, supply_at = $2 WHERE id = $1', [sent.id, now]);
    // Told to take 10, it takes 10; to leave 4, it leaves 4.
    const before = await grainOf(b.id);
    expect((await call('POST', `/v1/armies/${sent.id}/resupply`, vid.token, { grain: 10 })).body.army.supply).toBeCloseTo(11, 0);
    expect(await grainOf(b.id)).toBeCloseTo(before - 10, 0);
    expect((await call('POST', `/v1/armies/${sent.id}/store`, vid.token, { grain: 4 })).body.army.supply).toBeCloseTo(7, 0);
    expect(await grainOf(b.id)).toBeCloseTo(before - 6, 0);
    // It leaves for home: Ola's granary keeps the rest.
    const left = await grainOf(b.id);
    const moved = await call('POST', `/v1/armies/${sent.id}/move`, vid.token, { villageId: a.id });
    expect(moved.status).toBe(200);
    expect(moved.body.army.supply).toBeCloseTo(7, 0);
    expect(await grainOf(b.id)).toBeCloseTo(left, 0);
  });
});
