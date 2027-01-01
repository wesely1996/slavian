// The Mercenary Camp (units.json mercenaries): five troops, one more every
// 2 levels, each a copy of a unit of our own at half as much again and three
// times the grain, taking no army slots; they leave a village whose grain
// runs out, some of them turning bandit nearby; a bandit camp near a
// Mercenary Camp can be hired whole, at once, a quarter dearer.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { loadGameData } from '../src/data/index.js';
import type { Db } from '../src/db/pool.js';
import { buildApp } from '../src/api/app.js';
import { handlers } from '../src/scheduler/handlers.js';
import { tick } from '../src/scheduler/worker.js';
import { checkSlots } from '../src/sim/slots.js';
import { hex, hexDistance } from '../src/sim/hex.js';
import { deserterCampSize, hireOffer, mercenaryFor } from '../src/sim/mercenaries.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;
const MERCS = ['sellsword', 'hired_bowman', 'free_rider', 'varangian', 'steppe_archer'];

describe('mercenaries', () => {
  it('copy a unit of ours at 1.5x the price and 3x the grain, one more every 2 levels, taking no slots', () => {
    const rules = data.units.mercenaries;
    expect(MERCS.map((m) => data.units.units[m]!.requiresLevel)).toEqual([1, 3, 5, 7, 9]);
    for (const merc of MERCS) {
      const def = data.units.units[merc]!;
      const base = data.units.units[def.mercenary!]!;
      expect(def.building).toBe('mercenary_camp');
      expect(def.slots).toBe(0);
      expect([def.attack, def.defense, def.health, def.speed, def.family]).toEqual([base.attack, base.defense, base.health, base.speed, base.family]);
      for (const [kind, n] of Object.entries(base.cost)) expect(def.cost[kind as keyof typeof def.cost]).toBe(Math.round(n * rules.costFactor));
      expect(def.upkeepPerHour).toBe(base.upkeepPerHour * rules.upkeepFactor);
      // First or second tier only.
      expect(base.requiresLevel).toBeLessThan(7);
    }
    // No army slots needed, however full they are.
    expect(() => checkSlots(data, { used: 500, cap: 100 }, 'varangian', 50)).not.toThrow();
    expect(() => checkSlots(data, { used: 500, cap: 100 }, 'warrior', 1)).toThrow(/slots/);
  });

  it('hire a bandit camp soldier for soldier by family and tier, a quarter dearer', () => {
    expect(mercenaryFor(data, 'infantry', 1)).toBe('sellsword');
    expect(mercenaryFor(data, 'infantry', 3)).toBe('varangian');
    expect(mercenaryFor(data, 'archers', 2)).toBe('hired_bowman');
    expect(mercenaryFor(data, 'cavalry', 2)).toBe('steppe_archer');
    const offer = hireOffer(data, 'south', { zealot: 10, inquisitor: 4, crossbowman: 3, sergeant_rider: 2, knight_brother: 1 })!;
    expect(offer.units).toEqual({ sellsword: 10, varangian: 4, hired_bowman: 3, free_rider: 2, steppe_archer: 1 });
    const recruit = (kind: 'wood' | 'iron') => Object.entries(offer.units).reduce((sum, [u, n]) => sum + data.units.units[u]!.cost[kind] * n, 0);
    expect(offer.cost.wood).toBe(Math.round(recruit('wood') * 1.25));
    expect(offer.cost.iron).toBe(Math.round(recruit('iron') * 1.25));
    expect(deserterCampSize(data, 23)).toBe(5);
  });
});

describe.skipIf(!TEST_DATABASE_URL)('mercenaries (postgres)', () => {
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

  it('take no army slots, leave when the grain runs out (some turning bandit), and bandit camps are hired whole', async () => {
    const mira = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Mira' })).body;
    const created = (await call('POST', '/v1/worlds', mira.token, { name: 'Sellswords', maxPlayers: 1, speed: 10 })).body;
    const started = (await call('POST', `/v1/worlds/${created.id}/start`, mira.token)).body;
    const home = started.villages[0];
    const world = async () => (await call('GET', `/v1/worlds/${created.id}`, mira.token)).body;
    await db.query(
      `UPDATE villages SET amounts = '{"wood": 50000, "stone": 50000, "grain": 50000, "iron": 50000}', capacity = '{"wood": 90000, "stone": 90000, "grain": 90000, "iron": 90000}',
         plots = plots || '{"c7": {"building": "mercenary_camp", "level": 9}}', levels = levels || '{"mercenary_camp": 9}' WHERE id = $1`,
      [home.id],
    );
    // Steppe Archers at level 9; no slots taken.
    const trained = await call('POST', `/v1/villages/${home.id}/train`, mira.token, { unit: 'steppe_archer', count: 5 });
    expect(trained.status).toBe(200);
    const slots = (await world()).members[0].armySlots;
    expect(slots.used).toBe(0);

    // A bandit camp nearby, hired whole: its soldiers join the garrison.
    const cell = [...started.map.hexes as [number, number, string][]].find(([q, r, t]) => t === 'plains' && hexDistance(hex(q, r), hex(home.q, home.r)) === 3)!;
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO camps (world_id, kind, front, q, r, units, created_at) VALUES ($1, 'bandit', 'south', $2, $3, '{"zealot": 30, "crossbowman": 10}', $4) RETURNING id`,
      [created.id, cell[0], cell[1], now],
    );
    const camp = (await world()).camps.find((c: { id: number }) => c.id === rows[0]!.id);
    expect(camp.hire.units).toEqual({ sellsword: 30, hired_bowman: 10 });
    const before = (await world()).villages.find((v: { id: number }) => v.id === home.id).resources.amounts.iron;
    const hired = await call('POST', `/v1/villages/${home.id}/hire-camp`, mira.token, { campId: camp.id });
    expect(hired.status).toBe(200);
    expect(hired.body.village.garrison).toMatchObject({ sellsword: 30, hired_bowman: 10 });
    expect(Math.round(before - hired.body.village.resources.amounts.iron)).toBe(camp.hire.cost.iron);
    expect((await world()).camps.some((c: { id: number }) => c.id === camp.id)).toBe(false);
    // A lair is no bandit camp; nothing is hired twice.
    expect((await call('POST', `/v1/villages/${home.id}/hire-camp`, mira.token, { campId: camp.id })).status).toBe(404);

    // The grain runs out: within the hour they are gone, a fifth of them as bandits nearby.
    await db.query(`UPDATE villages SET amounts = amounts || '{"grain": 0}', rates_per_hour = rates_per_hour || '{"grain": -500}', settled_at = $2 WHERE id = $1`, [home.id, now]);
    const campsBefore = (await world()).camps.length;
    now = new Date(now.getTime() + 3_600_000 / 10 + 1);
    await tick(db, now, scheduler);
    const w = await world();
    const garrison = w.villages.find((v: { id: number }) => v.id === home.id).garrison;
    expect(garrison.sellsword ?? 0).toBe(0);
    expect(garrison.hired_bowman ?? 0).toBe(0);
    // The Steppe Archers trained meanwhile went too: 45 in all.
    expect(garrison.steppe_archer ?? 0).toBe(0);
    const deserters = w.camps.filter((c: { kind: string; waveId: number | null }) => c.kind === 'bandit' && c.waveId === null);
    expect(w.camps.length).toBe(campsBefore + 1);
    expect(deserters.at(-1).size).toBe(deserterCampSize(data, 45));
    // The check had come round every hour till then, and stops with none left.
    const checks = await db.query("SELECT status FROM scheduled_events WHERE world_id = $1 AND type = 'mercenary_check'", [created.id]);
    expect(checks.rows.filter((r: { status: string }) => r.status === 'done').length).toBeGreaterThan(0);
    expect(checks.rows.some((r: { status: string }) => r.status === 'pending')).toBe(false);
  });
});
