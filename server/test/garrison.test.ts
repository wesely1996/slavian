// The Garrison (buildings.json garrison): militia by its level, modules with
// levels of their own (defenders or local strength), mustering back 10% an
// hour while there is grain, eating grain but taking no army slots.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadGameData } from '../src/data/index.js';
import type { Db } from '../src/db/pool.js';
import { buildApp } from '../src/api/app.js';
import { handlers } from '../src/scheduler/handlers.js';
import { tick } from '../src/scheduler/worker.js';
import { battleRng, enemyStats, playerStats, resolveRound, total } from '../src/sim/battle.js';
import { defendersWanted, militiaAt, modulePlot, musterCount, musterDefenders } from '../src/sim/garrison.js';
import { newVillage, queueBuild, queueTraining, villageRates } from '../src/sim/village.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;
const at = new Date('2026-05-01T10:00:00Z');

describe('garrison', () => {
  it('keeps 3, 10, 30, 90 and 250 militia by its level, half of them slingers', () => {
    expect([1, 2, 3, 4, 5].map((l) => total(militiaAt(data, l)))).toEqual([3, 10, 30, 90, 250]);
    expect(militiaAt(data, 1)).toEqual({ militia: 2, militia_slinger: 1 });
    expect(militiaAt(data, 5)).toEqual({ militia: 125, militia_slinger: 125 });
    // Militia are the weakest in the land.
    const weakest = Math.min(...Object.values(data.units.units).filter((u) => !u.defender && u.attack > 0).map((u) => u.attack + u.defense));
    for (const unit of ['militia', 'militia_slinger']) expect(data.units.units[unit]!.attack + data.units.units[unit]!.defense).toBeLessThan(weakest);
  });

  it("adds the modules' defenders by their own levels, and none without a Garrison", () => {
    expect(defendersWanted(data, { spear_ward: 3 })).toEqual({});
    const wanted = defendersWanted(data, { garrison: 2, spear_ward: 1, archer_nest: 5 });
    expect(wanted).toEqual({ militia: 5, militia_slinger: 5, spearman: 4, archer: Math.round(4 * 5 * 1.25 ** 4) });
  });

  it('musters 10% of the complement back each hour (at least one), more with a Muster Hall, the kind most short first', () => {
    const wanted = { militia: 45, militia_slinger: 45 };
    expect(musterCount(data, wanted, {})).toBe(9);
    expect(musterCount(data, { militia: 2, militia_slinger: 1 }, {})).toBe(1);
    expect(musterCount(data, wanted, { 'garrison.muster': 0.1 })).toBe(18);
    expect(musterDefenders(wanted, { militia: 40 }, 9)).toEqual({ militia: 40, militia_slinger: 9 });
    // Those beyond the complement (a module torn down) go.
    expect(musterDefenders({ militia: 2 }, { militia: 2, spearman: 30 }, 1)).toEqual({ militia: 2 });
  });

  it('eats grain for every defender but trains none', () => {
    const village = newVillage(data, at, 1);
    const fed = villageRates(data, { ...village, defenders: { militia: 100 } }, 1).grain;
    expect(villageRates(data, village, 1).grain - fed).toBeCloseTo(100 * data.buildings.garrison.upkeepPerDefender);
    expect(() => queueTraining(data, { ...village, levels: { ...village.levels, garrison: 5 } }, 'militia', 5, at, 1)).toThrow(/Garrison/);
  });

  it('builds modules on their own plots, once there is a Garrison, up to level 5', () => {
    const rich = { ...newVillage(data, at, 1) };
    const stocked = { ...rich, ledger: { ...rich.ledger, amounts: { wood: 1e6, stone: 1e6, grain: 1e6, iron: 1e6 }, capacity: { wood: 1e7, stone: 1e7, grain: 1e7, iron: 1e7 } } };
    expect(() => queueBuild(data, stocked, { plot: modulePlot('drill_yard') }, at, 1)).toThrow(/needs Garrison/);
    const withGarrison = { ...stocked, levels: { ...stocked.levels, garrison: 1 } };
    const { queued } = queueBuild(data, withGarrison, { building: 'drill_yard' }, at, 1);
    expect(queued.plot).toBe('m:drill_yard');
    const top = { ...withGarrison, plots: { ...withGarrison.plots, 'm:drill_yard': { building: 'drill_yard', level: 5 } } };
    expect(() => queueBuild(data, top, { plot: 'm:drill_yard' }, at, 1)).toThrow(/max level/);
    expect(data.buildings.buildings.garrison!.maxLevel).toBe(5);
    // Dearer than the Barracks, the Shooting Range and the Stables.
    const sum = (b: string) => Object.values(data.buildings.buildings[b]!.cost).reduce((a, n) => a + n, 0);
    for (const b of ['garrison', 'spear_ward', 'archer_nest', 'horse_pen', 'drill_yard', 'armory', 'muster_hall']) {
      expect(data.buildings.buildings[b]!.maxLevel).toBe(5);
      for (const military of ['barracks', 'shooting_range', 'stables']) expect(sum(b)).toBeGreaterThan(sum(military));
    }
  });

  it("slingers reach only the enemy's front line, never its archers", () => {
    const slingers = { units: { militia_slinger: 400 }, stance: 'offensive' as const, stats: playerStats(data, {}, true), home: true };
    const horde = { units: { zealot: 100, crossbowman: 100 }, stance: 'balanced' as const, stats: enemyStats(data, 'south'), home: false };
    let shotArchers = 0;
    let shotInfantry = 0;
    for (let i = 1; i <= 50; i++) {
      const r = resolveRound(data, slingers, horde, battleRng(3, i, 2));
      shotArchers += r.defenderLosses.crossbowman ?? 0;
      shotInfantry += r.defenderLosses.zealot ?? 0;
    }
    expect(shotArchers).toBe(0);
    expect(shotInfantry).toBeGreaterThan(0);
  });
});

describe.skipIf(!TEST_DATABASE_URL)('garrison (postgres)', () => {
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

  it('raises a Garrison whose militia muster hour by hour, and modules with their own levels', async () => {
    const vesna = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Vesna' })).body;
    const created = (await call('POST', '/v1/worlds', vesna.token, { name: 'Militia', maxPlayers: 1, speed: 10 })).body;
    const started = (await call('POST', `/v1/worlds/${created.id}/start`, vesna.token)).body;
    const home = started.villages[0];
    const village = async () => (await call('GET', `/v1/worlds/${created.id}`, vesna.token)).body.villages.find((v: { id: number }) => v.id === home.id);
    await db.query(
      `UPDATE villages SET amounts = '{"wood": 60000, "stone": 60000, "grain": 60000, "iron": 60000}', capacity = '{"wood": 90000, "stone": 90000, "grain": 90000, "iron": 90000}',
         plots = plots || '{"c1": {"building": "garrison", "level": 2}}', levels = levels || '{"garrison": 2}' WHERE id = $1`,
      [home.id],
    );
    // A Spear Ward, built like any building, on its own plot.
    const built = await call('POST', `/v1/villages/${home.id}/build`, vesna.token, { plot: 'm:spear_ward', building: 'spear_ward' });
    expect(built.body.error ?? built.status).toBe(200);
    now = new Date(Date.parse(built.body.village.queue.at(-1).completesAt) + 1);
    await tick(db, now, scheduler);
    expect((await village()).levels.spear_ward).toBe(1);
    // The muster began when... a Garrison stands: start it, as a Garrison raised would.
    const { ensureGarrisonMuster } = await import('../src/scheduler/garrison.js');
    const { getWorld } = await import('../src/db/worlds.js');
    const { inTransaction } = await import('../src/db/pool.js');
    await inTransaction(db, async (client) => ensureGarrisonMuster(client, data, await getWorld(client, created.id), now));
    // 10 militia and 4 spearmen wanted: 10% of 14 is 1 an hour.
    for (let h = 0; h < 3; h++) {
      now = new Date(now.getTime() + 3_600_000 / 10 + 1);
      await tick(db, now, scheduler);
    }
    const defenders = (await village()).defenders;
    expect(total(defenders)).toBe(3);
    // No army slots taken.
    const w = (await call('GET', `/v1/worlds/${created.id}`, vesna.token)).body;
    expect(w.members[0].armySlots.used).toBe(0);
  });

  it("fights a horde at the gates with the Garrison's defenders, who fall and muster back", async () => {
    const mira = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Mira' })).body;
    const created = (await call('POST', '/v1/worlds', mira.token, { name: 'Pitchforks', maxPlayers: 1, speed: 10 })).body;
    const started = (await call('POST', `/v1/worlds/${created.id}/start`, mira.token)).body;
    const home = started.villages[0];
    const world = async () => (await call('GET', `/v1/worlds/${created.id}`, mira.token)).body;
    // No troops at home: only the Garrison's defenders.
    await db.query(
      `UPDATE villages SET garrison = '{}', defenders = '{"militia": 60, "militia_slinger": 60, "spearman": 20}',
         plots = plots || '{"c1": {"building": "garrison", "level": 4}, "m:spear_ward": {"building": "spear_ward", "level": 3}}', levels = levels || '{"garrison": 4, "spear_ward": 3}' WHERE id = $1`,
      [home.id],
    );
    const first = started.waves[0];
    now = new Date(first.spawnAt);
    await tick(db, now, scheduler);
    // A horde big enough to draw blood.
    const { rows: [spawned] } = await db.query<{ composition: Record<string, number> }>('SELECT composition FROM waves WHERE id = $1', [first.id]);
    const big = Object.fromEntries(Object.entries(spawned!.composition).map(([u, n]) => [u, n * 15]));
    await db.query('UPDATE waves SET target_village_id = $2, composition = $3 WHERE id = $1', [first.id, home.id, JSON.stringify(big)]);
    now = new Date((await world()).waves.find((w: { id: number }) => w.id === first.id).arrivesAt);
    await tick(db, now, scheduler);
    // A few rounds: someone falls.
    for (let i = 0; i < 6; i++) {
      now = new Date(now.getTime() + scheduler.data.battle.roundMinutes * 60_000);
      await tick(db, now, scheduler);
    }
    const w = await world();
    const battle = w.battles.find((b: { villageId: number }) => b.villageId === home.id);
    expect(battle.defenderInitial).toMatchObject({ militia: 60, militia_slinger: 60, spearman: 20 });
    const after = w.villages.find((v: { id: number }) => v.id === home.id).defenders;
    expect(total(after)).toBeLessThan(140);
  });
});
