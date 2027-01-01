// Research goals (research.json): each member sets a goal; the group's
// scholars take up the tech on the most goals' paths first (shared
// requirements before either goal), gathered for by each member's share of
// production; a tech that takes Svarog's Embers waits for them, given
// ahead of time into its slots. Its research cost grows with the members.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import type { Db } from '../src/db/pool.js';
import { handlers } from '../src/scheduler/handlers.js';
import { tick } from '../src/scheduler/worker.js';
import { nextResearch, researchCost, researchPath } from '../src/sim/research.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;
const T = new Date('2026-05-01T10:00:00Z');

describe('research goals', () => {
  it('walk the tree down to a goal, requirements first', () => {
    // Three-Field Rotation needs Two-Field Rotation and Master Builders, which needs Granary Lofts.
    const path = researchPath(data, 'three_field_rotation', new Set());
    expect(path.at(-1)).toBe('three_field_rotation');
    expect(path.indexOf('granary_lofts')).toBeLessThan(path.indexOf('master_builders'));
    expect(path).toContain('two_field_rotation');
    expect(researchPath(data, 'felling_axes', new Set(['felling_axes']))).toEqual([]);
  });

  it('take up the tech on the most goals first', () => {
    // Both goals need Granary Lofts: it comes before either player's other steps.
    const base = { known: new Set<string>(), academyLevel: 5, scrolls: new Set<string>(), bridgeStages: 0 };
    const pick = nextResearch(data, {
      ...base,
      goals: [
        { accountId: 1, tech: 'three_field_rotation', setAt: T },
        { accountId: 2, tech: 'royal_granaries', setAt: new Date(T.getTime() + 1000) },
      ],
    });
    expect(pick).toEqual({ tech: 'granary_lofts', accountId: 1 });
    // One goal alone: its path in order, the lower Academy first.
    expect(nextResearch(data, { ...base, goals: [{ accountId: 2, tech: 'master_builders', setAt: T }] })).toEqual({ tech: 'granary_lofts', accountId: 2 });
    // Nothing it can begin (an Academy too low): none.
    expect(nextResearch(data, { ...base, academyLevel: 0, goals: [{ accountId: 2, tech: 'master_builders', setAt: T }] })).toBeNull();
  });

  it('cost more research with every member', () => {
    const one = researchCost(data, 'felling_axes', 1);
    expect(one).toBe(Math.round(data.research.techs.felling_axes!.seconds * data.research.researchPerSecond));
    expect(researchCost(data, 'felling_axes', 3)).toBe(Math.round(one * (1 + 2 * data.research.perPlayer)));
  });
});

describe.skipIf(!TEST_DATABASE_URL)('research goals (postgres)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;
  let now = new Date(T);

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

  it('research the goals by the members\' share of production, and wait for Embers given ahead', async () => {
    const { token, account } = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Vida' })).body;
    const created = (await call('POST', '/v1/worlds', token, { name: 'Goals', maxPlayers: 1, speed: 10 })).body;
    const worldId = created.id as number;
    const village = (await call('POST', `/v1/worlds/${worldId}/start`, token)).body.villages[0];
    // An Academy of level 5 and plenty of research in the pool.
    await db.query(`UPDATE villages SET plots = plots || '{"c4": {"building": "academy", "level": 5}}', levels = levels || '{"academy": 5}' WHERE id = $1`, [village.id]);
    await db.query('UPDATE world_members SET research_points = 1000000, research_settled_at = $2 WHERE world_id = $1', [worldId, now]);
    // Rich, steady production to give a share of.
    await db.query(`UPDATE villages SET amounts = '{"wood": 50000, "stone": 50000, "grain": 50000, "iron": 50000}', capacity = '{"wood": 90000, "stone": 90000, "grain": 90000, "iron": 90000}', rates_per_hour = '{"wood": 20000, "stone": 20000, "grain": 20000, "iron": 20000}' WHERE id = $1`, [village.id]);

    // Refusals: a bad share, an unknown goal.
    expect((await call('PUT', `/v1/worlds/${worldId}/research/share`, token, { share: 7 })).body.message).toMatch(/steps of 5/);
    expect((await call('PUT', `/v1/worlds/${worldId}/research/goal`, token, { tech: 'nope' })).body.message).toMatch(/Unknown tech/);

    // A share given with no goal and nothing under way: nothing is taken.
    await call('PUT', `/v1/worlds/${worldId}/research/share`, token, { share: 50 });
    now = new Date(now.getTime() + 2 * 60 * 60_000 / 10);
    await tick(db, now, scheduler);
    const idle = (await call('GET', `/v1/worlds/${worldId}`, token)).body;
    expect(idle.research.filter((r: { status: string }) => r.status !== 'done')).toEqual([]);
    expect(idle.villages[0].resources.amounts.wood).toBeGreaterThanOrEqual(50000);
    await call('PUT', `/v1/worlds/${worldId}/research/share`, token, { share: 0 });
    // A goal: the scholars take up its first step at once, gathering for it.
    const goal = await call('PUT', `/v1/worlds/${worldId}/research/goal`, token, { tech: 'stone_splitting' });
    expect(goal.status).toBe(200);
    expect(goal.body.members[0]).toMatchObject({ researchGoal: 'stone_splitting', researchShare: 0 });
    expect(goal.body.research.find((r: { status: string }) => r.status === 'funding')).toMatchObject({ tech: 'felling_axes' });
    // A share of production: an hour of game time on, it is paid and studied.
    await call('PUT', `/v1/worlds/${worldId}/research/share`, token, { share: 50 });
    for (let i = 0; i < 6; i++) {
      now = new Date(now.getTime() + 60 * 60_000 / 10 + 1000);
      await tick(db, now, scheduler);
    }
    const after = (await call('GET', `/v1/worlds/${worldId}`, token)).body;
    const axes = after.research.find((r: { tech: string }) => r.tech === 'felling_axes');
    expect(['researching', 'done']).toContain(axes.status);
    expect(axes.donors[String(account.id)]).toBeDefined();
    // The share is taken hour after hour while a tech is gathered for.
    const tithes = await db.query("SELECT 1 FROM scheduled_events WHERE world_id = $1 AND type = 'research_tithe' AND status = 'done'", [worldId]);
    expect(tithes.rows.length).toBeGreaterThan(1);

    // An Ember given ahead to a tech that takes them fills its slot.
    await db.query('UPDATE world_members SET embers = 1 WHERE world_id = $1', [worldId]);
    const given = await call('POST', `/v1/worlds/${worldId}/research/embers`, token, { tech: 'sun_forged_steel' });
    expect(given.body.researchEmbers).toEqual({ sun_forged_steel: 1 });
    expect((await call('POST', `/v1/worlds/${worldId}/research/embers`, token, { tech: 'sun_forged_steel' })).body.message).toMatch(/no Svarog's Ember/);
    expect((await call('POST', `/v1/worlds/${worldId}/research/embers`, token, { tech: 'felling_axes' })).body.message).toMatch(/takes no/);
    // No goal: nothing more is taken up.
    await call('PUT', `/v1/worlds/${worldId}/research/goal`, token, { tech: null });
  });
});
