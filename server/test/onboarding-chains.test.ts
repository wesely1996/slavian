// The getting-started chains (data/onboarding.json): after the first come
// "Hold the line" and "Grow the realm", each open once the one before is
// over. A later chain's step done early counts, but is claimed only once
// its chain opens; its last claim brings the chain's own reward.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { getWorld, listMembers, markClaimed } from '../src/db/worlds.js';
import { handlers } from '../src/scheduler/handlers.js';
import { finishSpentChains, onboardingStep } from '../src/scheduler/onboarding.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };

describe.skipIf(!TEST_DATABASE_URL)('onboarding chains (postgres)', () => {
  let db: Db;
  let cleanup: () => Promise<void>;
  let app: FastifyInstance;
  const now = new Date('2026-05-01T10:00:00Z');

  beforeAll(async () => {
    ({ db, cleanup } = await createTestDb());
    app = await buildApp({ db, scheduler, clock: () => now });
  });
  afterAll(async () => {
    await app?.close();
    await cleanup?.();
  });

  it('opens each chain after the one before, and pays its finale', async () => {
    const call = async (method: string, url: string, token?: string, body?: unknown) => {
      const res = await app.inject({ method: method as 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(body === undefined ? {} : { payload: body as object }) });
      return { status: res.statusCode, body: res.json() };
    };
    const { token, account } = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Vuk' })).body;
    const clan = Object.keys(scheduler.data.clans.clans)[0];
    const world = (await call('POST', '/v1/worlds', token, { name: 'Quests', solo: true, speed: 10, clan, hero: 'vasilisa' })).body;
    const step = (id: Parameters<typeof onboardingStep>[4]) =>
      inTransaction(db, async (client) => onboardingStep(client, scheduler.data, await getWorld(client, world.id), account.id, id, now));
    const claim = (id: string) => call('POST', `/v1/worlds/${world.id}/onboarding/claim`, token, { step: id });

    // Done early (the first chain still open): it counts, quietly, and waits.
    await step('walls');
    expect((await claim('walls')).body.message).toMatch(/Finish the quests before it first/);
    const inbox = (await call('GET', `/v1/worlds/${world.id}/notifications`, token)).body.notifications as { title: string }[];
    expect(inbox.some((n) => n.title.includes('Raise the walls'))).toBe(false);

    // Skipping skips only the open chain: then "Hold the line" opens.
    expect((await call('POST', `/v1/worlds/${world.id}/onboarding/skip`, token)).status).toBe(200);
    expect((await claim('walls')).status).toBe(200);
    expect((await claim('second_village')).body.message).toMatch(/Finish the quests before it first/);

    // Every step of it claimed: its finale too, and "Grow the realm" opens.
    const defence = scheduler.data.onboarding.chains[0]!;
    for (const s of defence.steps.slice(1)) {
      await step(s.id);
      expect((await claim(s.id)).status).toBe(200);
    }
    const member = (await call('GET', `/v1/worlds/${world.id}`, token)).body.members[0];
    expect(member.onboardingClaimed['finale:defence']).toBeTruthy();
    await step('second_village');
    expect((await claim('second_village')).status).toBe(200);
    // The last chain skipped as well: nothing left.
    expect((await call('POST', `/v1/worlds/${world.id}/onboarding/skip`, token)).status).toBe(200);
    expect((await call('POST', `/v1/worlds/${world.id}/onboarding/skip`, token)).body.message).toMatch(/nothing left/);
  });

  it('keeps the steps that wait on a horde for the end', () => {
    const last = scheduler.data.onboarding.chains.at(-1)!;
    expect(last.steps.slice(-2).map((s) => s.id)).toEqual(['defend', 'hold']);
    for (const chain of scheduler.data.onboarding.chains.slice(0, -1)) {
      expect(chain.steps.some((s) => s.id === 'defend' || s.id === 'hold')).toBe(false);
    }
  });

  it('pays a chain left with only its finale to claim, and opens the next', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/auth/guest', payload: { displayName: 'Mara' } });
    const { token, account } = res.json();
    const clan = Object.keys(scheduler.data.clans.clans)[0];
    const created = await app.inject({ method: 'POST', url: '/v1/worlds', headers: { authorization: `Bearer ${token}` }, payload: { name: 'Spent', solo: true, speed: 10, clan, hero: 'vasilisa' } });
    const worldId = created.json().id as number;
    // The first chain over, and every step left in "Hold the line" claimed
    // (the horde's steps claimed back when they were in it).
    const finished = await inTransaction(db, async (client) => {
      await markClaimed(client, worldId, account.id, 'finale', now);
      for (const s of scheduler.data.onboarding.chains[0]!.steps) await markClaimed(client, worldId, account.id, s.id, now);
      return finishSpentChains(client, scheduler.data, await getWorld(client, worldId), now);
    });
    expect(finished).toBe(1);
    const member = (await inTransaction(db, (client) => listMembers(client, worldId)))[0]!;
    expect(member.onboardingClaimed['finale:defence']).toBeTruthy();
    expect(member.onboardingClaimed['finale:growth']).toBeUndefined();
    // Nothing more to do the second time.
    expect(await inTransaction(db, async (client) => finishSpentChains(client, scheduler.data, await getWorld(client, worldId), now))).toBe(0);
  });
});
