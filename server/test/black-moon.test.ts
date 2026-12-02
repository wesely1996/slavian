// The Black Moon (bridge.json blackMoon): the run's deadline. Omens warn of
// it, darker as it nears; when it rises Ritual Night begins, the hordes
// bigger for every stage still missing; and a city that holds without the
// Arch wins the lesser victory.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import type { Db } from '../src/db/pool.js';
import { inTransaction } from '../src/db/pool.js';
import { getWorld } from '../src/db/worlds.js';
import { ensureBlackMoon } from '../src/scheduler/blackMoon.js';
import { handlers } from '../src/scheduler/handlers.js';
import { tick } from '../src/scheduler/worker.js';
import { blackMoonDue, missingStageFactor } from '../src/sim/blackMoon.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const DAY = 86_400_000;

describe('the Black Moon', () => {
  const data = scheduler.data;
  it('rises days after the start, later for a run already under way', () => {
    const start = new Date('2026-05-01T00:00:00Z');
    expect(blackMoonDue(data, start, 2, start).getTime()).toBe(start.getTime() + (42 * DAY) / 2);
    const late = new Date(start.getTime() + 40 * DAY);
    expect(blackMoonDue(data, start, 1, late).getTime()).toBe(late.getTime() + 14 * DAY);
    expect(blackMoonDue(data, start, 1, new Date(start.getTime() + DAY)).getTime()).toBe(start.getTime() + 42 * DAY);
  });

  it('makes the hordes bigger for each stage missing', () => {
    expect(missingStageFactor(data, 5)).toBe(1);
    expect(missingStageFactor(data, 2)).toBeCloseTo(1 + 3 * data.bridge.blackMoon.perMissingStage);
  });

  it('has omens that come nearer and nearer, ever more urgent', () => {
    const omens = data.bridge.blackMoon.omens;
    for (let i = 1; i < omens.length; i++) expect(omens[i]!.daysLeft).toBeLessThan(omens[i - 1]!.daysLeft);
    expect(omens.at(-1)!.tier).toBe('push');
  });
});

describe.skipIf(!TEST_DATABASE_URL)('the Black Moon (postgres)', () => {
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

  const titled = async (worldId: number, title: string) =>
    (await db.query<{ body: string }>('SELECT body FROM notifications WHERE world_id = $1 AND title = $2', [worldId, title])).rows[0]?.body ?? null;
  async function call(method: string, url: string, token?: string, body?: unknown) {
    const res = await app.inject({ method: method as 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(body === undefined ? {} : { payload: body as object }) });
    return { status: res.statusCode, body: res.json() };
  }

  it('warns, rises, and lets a city that holds win without the Arch', async () => {
    const { token } = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Vesna' })).body;
    const clan = Object.keys(scheduler.data.clans.clans)[0];
    const created = (await call('POST', '/v1/worlds', token, { name: 'Moon', solo: true, speed: 50, clan, hero: 'vasilisa' })).body;
    const world = await inTransaction(db, (c) => getWorld(c, created.id));
    expect(world.blackMoonAt!.getTime()).toBe(world.startedAt!.getTime() + (42 * DAY) / 50);
    expect((await call('GET', `/v1/worlds/${world.id}`, token)).body.blackMoonAt).toBe(world.blackMoonAt!.toISOString());
    // Set once.
    await inTransaction(db, (client) => ensureBlackMoon(client, scheduler.data, world, now));
    const { rows } = await db.query("SELECT count(*)::int AS n FROM scheduled_events WHERE world_id = $1 AND type = 'black_moon_rise'", [world.id]);
    expect(rows[0].n).toBe(1);

    // Nothing else happens in the weeks skipped: no hordes, no events.
    await db.query("DELETE FROM scheduled_events WHERE world_id = $1 AND type NOT LIKE 'black_moon%' AND status = 'pending'", [world.id]);
    // The first omen at once; then, three weeks before, another.
    now = new Date(world.blackMoonAt!.getTime() - (21 * DAY) / 50 + 1000);
    await tick(db, now, scheduler);
    expect(await titled(world.id, 'A moon foretold')).toMatch(/six weeks/);
    expect(await titled(world.id, 'Milk turns in the pail')).toMatch(/The bridge: 0 of 5 stages stand\./);
    expect(await titled(world.id, 'Nav stirs')).toBeNull();

    // It rises: Ritual Night is called, its dusk six hours on.
    await db.query("UPDATE waves SET status = 'dispersed' WHERE world_id = $1", [world.id]);
    now = new Date(world.blackMoonAt!.getTime() + 1000);
    await tick(db, now, scheduler);
    const risen = await inTransaction(db, (c) => getWorld(c, world.id));
    expect(risen.ritualAt).not.toBeNull();
    expect(risen.ritualWatch).toBe('called');
    expect(await titled(world.id, 'The Black Moon')).toMatch(/moon is gone/);

    // Its three watches come and go, every horde beaten: the lesser victory.
    const watches = scheduler.data.bridge.ritualNight.watches;
    for (const watch of ['dusk', 'midnight', 'dawn'] as const) {
      now = new Date(risen.ritualAt!.getTime() + (watches[watch].atHours * 3_600_000) / 50 + 1000);
      await tick(db, now, scheduler);
      await db.query("UPDATE waves SET status = 'defeated' WHERE world_id = $1 AND ritual", [world.id]);
    }
    now = new Date(now.getTime() + (2 * 3_600_000) / 50);
    await tick(db, now, scheduler);
    const won = await inTransaction(db, (c) => getWorld(c, world.id));
    expect(won.status).toBe('won');
    expect(won.victory).toBe('lesser');
    expect(await titled(world.id, 'The city holds')).toMatch(/Another generation/);
  });
});
