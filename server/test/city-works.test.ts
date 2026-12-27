// The Holy City's works (horde.json holyCity.works): paid from the vault
// once the bridge's first stage stands, one at a time; the walls and towers
// fight for the city, the fire restores Sanctity, the hall adds guards.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import { loadBattle } from '../src/db/battles.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { insertWave, loadWave } from '../src/db/waves.js';
import { getWorld, saveCityWorks } from '../src/db/worlds.js';
import { handlers } from '../src/scheduler/handlers.js';
import { startHolyCityBattle } from '../src/scheduler/horde.js';
import { tick } from '../src/scheduler/worker.js';
import { guardWithHall, towerStrike, workCost } from '../src/sim/cityWorks.js';
import { holyCityGuard } from '../src/sim/horde.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;

describe("the Holy City's works", () => {
  it('cost more and take longer each level', () => {
    const one = workCost(data, 'walls', 1, 1);
    const two = workCost(data, 'walls', 2, 1);
    expect(one.cost).toEqual(data.horde.holyCity.works.walls.cost);
    expect(two.cost.stone).toBe(Math.round(one.cost.stone * data.horde.holyCity.works.walls.costGrowth));
    expect(two.ms).toBeGreaterThan(one.ms);
    expect(workCost(data, 'walls', 1, 10).ms).toBeCloseTo(one.ms / 10);
  });

  it('strike hordes from the towers, at most half of them, and add guards', () => {
    expect(towerStrike(data, {}, { a: 100 })).toEqual({});
    expect(towerStrike(data, { levels: { towers: 2 } }, { a: 100, b: 10 })).toEqual({ a: 6 });
    expect(towerStrike(data, { levels: { towers: 99 } }, { a: 100 })).toEqual({ a: 50 });
    expect(guardWithHall(data, { levels: { hall: 2 } }, { spearman: 20 })).toEqual({ spearman: 30 });
  });
});

describe.skipIf(!TEST_DATABASE_URL)("the Holy City's works (postgres)", () => {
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

  it('builds from the vault once a stage stands, up to three queued', async () => {
    const { token } = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Ljubica' })).body;
    const clan = Object.keys(data.clans.clans)[0];
    const id = (await call('POST', '/v1/worlds', token, { name: 'Works', solo: true, speed: 10, clan, hero: 'vasilisa' })).body.id as number;
    const build = (work: string) => call('POST', `/v1/worlds/${id}/holy-city/works`, token, { work });
    expect((await build('walls')).body.message).toMatch(/first stage stands/);
    await db.query(`UPDATE bridges SET state = state || '{"stage": 1}' WHERE world_id = $1`, [id]);
    expect((await build('walls')).body.message).toMatch(/vault is short/);
    await db.query(`UPDATE vaults SET amounts = '{"wood": 50000, "stone": 50000, "grain": 50000, "iron": 50000}' WHERE world_id = $1`, [id]);
    expect((await build('moat')).body.message).toMatch(/Unknown work/);

    // The fire: Sanctity back, up to what the city began with.
    await db.query('UPDATE worlds SET sanctity = 75 WHERE id = $1', [id]);
    const view = (await build('fire')).body;
    expect(view.cityWorks.building).toMatchObject({ work: 'fire', level: 1 });
    const vault = (await db.query('SELECT amounts FROM vaults WHERE world_id = $1', [id])).rows[0].amounts;
    expect(vault.grain).toBe(50000 - data.horde.holyCity.works.fire.cost.grain);
    // Two more queue behind it, each starting when the one before is done;
    // a fourth waits.
    const fireDone = new Date(view.cityWorks.building.until).getTime();
    const walls = (await build('walls')).body;
    expect(walls.cityWorks.queue).toHaveLength(2);
    const wallsMs = workCost(data, 'walls', 1, 10).ms;
    expect(new Date(walls.cityWorks.queue[1].until).getTime()).toBe(fireDone + wallsMs);
    expect((await build('walls')).body.cityWorks.queue[2]).toMatchObject({ work: 'walls', level: 2 });
    expect((await build('hall')).body.message).toMatch(/3 works queued/);
    now = new Date(fireDone);
    await tick(db, now, scheduler);
    const after = await inTransaction(db, (c) => getWorld(c, id));
    expect(after.cityWorks.levels).toEqual({ fire: 1 });
    expect(after.sanctity).toBe(85);
    // The fire done, a place in the queue opens; the walls rise in turn.
    expect((await build('hall')).status).toBe(200);
    now = new Date(fireDone + wallsMs);
    await tick(db, now, scheduler);
    expect((await inTransaction(db, (c) => getWorld(c, id))).cityWorks.levels).toEqual({ fire: 1, walls: 1 });
  });

  it('fights for the city: more guards, towers before, walls during', async () => {
    const { token } = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Bojan' })).body;
    const clan = Object.keys(data.clans.clans)[0];
    const id = (await call('POST', '/v1/worlds', token, { name: 'Siege', solo: true, speed: 10, clan, hero: 'vasilisa' })).body.id as number;
    await inTransaction(db, (c) => saveCityWorks(c, id, { levels: { walls: 2, towers: 3, hall: 1 } }));
    const battle = await inTransaction(db, async (c) => {
      const world = await getWorld(c, id);
      const wave = await insertWave(c, id, { index: 40, front: world.activeFronts[0]!, spawnAt: now, composition: { [Object.keys(data.enemies.fronts[world.activeFronts[0]!]!.units)[0]!]: 100 }, threat: 'Severe', stance: 'offensive' });
      const b = await startHolyCityBattle(c, data, world, wave, now);
      return { b: await loadBattle(c, b.id), wave: await loadWave(c, wave.id) };
    });
    const unit = Object.keys(battle.wave.composition)[0]!;
    expect(battle.wave.composition[unit]).toBe(91);
    expect(battle.b.setup.towersStruck).toEqual({ [unit]: 9 });
    expect(battle.b.setup.cityWalls).toBeCloseTo(0.2);
    expect(battle.b.setup.guard).toEqual(guardWithHall(data, { levels: { hall: 1 } }, holyCityGuard(data, 40)));
  });
});
