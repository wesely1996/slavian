// How a run is remembered (bridge.json oaths and grades): its grade from a
// red stamp to a crowned eagle, the oaths it kept, its chronicle, and the
// account's run history.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import { addMoment } from '../src/db/chronicle.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { getWorld } from '../src/db/worlds.js';
import { handlers } from '../src/scheduler/handlers.js';
import { tick } from '../src/scheduler/worker.js';
import { oathProblem, oathsKept, runGrade, type RunRecord } from '../src/sim/grades.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;
const DAY = 86_400_000;
const end = new Date('2026-06-12T00:00:00Z');

const won: RunRecord = {
  status: 'won',
  victory: 'full',
  speed: 1,
  sanctity: 80,
  lowestSanctity: null,
  ritualCalledAt: new Date(end.getTime() - 2 * DAY),
  blackMoonAt: new Date(end.getTime() + 5 * DAY),
  endedAt: end,
  activeFronts: ['north', 'south'],
  oaths: [],
  chronicle: [],
};

describe('a run\'s grade', () => {
  it('runs from a red stamp to a crowned eagle', () => {
    expect(runGrade(data, { ...won, status: 'lost' })).toBe(0);
    expect(runGrade(data, { ...won, victory: 'lesser' })).toBe(1);
    expect(runGrade(data, { ...won, sanctity: 50 })).toBe(1);
    expect(runGrade(data, { ...won, ritualCalledAt: new Date(won.blackMoonAt!.getTime() + 1) })).toBe(1);
    const razed = (daysBefore: number) => ({ kind: 'razed' as const, at: new Date(end.getTime() - daysBefore * DAY).toISOString(), village: 'Brod', accountId: 1 });
    expect(runGrade(data, { ...won, chronicle: [razed(3)] })).toBe(2);
    expect(runGrade(data, { ...won, chronicle: [razed(20)] })).toBe(3);
  });

  it('keeps the oaths a won run kept', () => {
    const sworn = { ...won, oaths: ['unbroken', 'swift_bridge', 'strongholds', 'holy_ground'] };
    expect(oathsKept(data, { ...sworn, status: 'lost' })).toEqual([]);
    const arch = { kind: 'stage' as const, at: end.toISOString(), stage: data.bridge.stages.length, name: 'The Ritual Arch', day: 25 };
    const sacked = (front: string) => ({ kind: 'stronghold' as const, at: end.toISOString(), front, accountId: 1 });
    expect(oathsKept(data, { ...sworn, chronicle: [arch, sacked('north'), sacked('south')] })).toEqual(['unbroken', 'swift_bridge', 'strongholds', 'holy_ground']);
    expect(oathsKept(data, { ...sworn, lowestSanctity: 90, chronicle: [{ ...arch, day: 31 }, sacked('north')] })).toEqual(['unbroken']);
  });

  it('takes at most two known oaths, each once', () => {
    expect(oathProblem(data, ['unbroken', 'holy_ground'])).toBeNull();
    expect(oathProblem(data, ['unbroken', 'holy_ground', 'strongholds'])).toMatch(/At most 2/);
    expect(oathProblem(data, ['unbroken', 'unbroken'])).toMatch(/once/);
    expect(oathProblem(data, ['glory'])).toMatch(/Unknown oath/);
  });
});

describe.skipIf(!TEST_DATABASE_URL)('a run\'s record (postgres)', () => {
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

  it('swears oaths, keeps a chronicle, and remembers how the run ended', async () => {
    const { token } = (await call('POST', '/v1/auth/guest', undefined, { displayName: 'Stanislava' })).body;
    // In the lobby, the host swears; too many, or after the start, not.
    const lobby = (await call('POST', '/v1/worlds', token, { name: 'Oaths', maxPlayers: 2, speed: 10 })).body;
    expect((await call('PUT', `/v1/worlds/${lobby.id}/oaths`, token, { oaths: ['unbroken', 'holy_ground', 'strongholds'] })).body.message).toMatch(/At most 2/);
    expect((await call('PUT', `/v1/worlds/${lobby.id}/oaths`, token, { oaths: ['unbroken', 'holy_ground'] })).body.oaths).toEqual(['unbroken', 'holy_ground']);
    await call('POST', `/v1/worlds/${lobby.id}/start`, token);
    expect((await call('PUT', `/v1/worlds/${lobby.id}/oaths`, token, { oaths: [] })).body.message).toMatch(/before the run starts/);

    // A solo run swears at its creation.
    const clan = Object.keys(data.clans.clans)[0];
    const solo = (await call('POST', '/v1/worlds', token, { name: 'Vow', solo: true, speed: 10, clan, hero: 'vasilisa', oaths: ['unbroken'] })).body;
    expect(solo.oaths).toEqual(['unbroken']);

    // A village burns: in the chronicle, and the oath is broken.
    await inTransaction(db, (c) => addMoment(c, solo.id, { kind: 'razed', village: 'Brod', accountId: null }, now));
    // The run is won at Ritual Night's dawn.
    await db.query("DELETE FROM scheduled_events WHERE world_id = $1 AND status = 'pending'", [solo.id]);
    await db.query("UPDATE waves SET status = 'dispersed' WHERE world_id = $1", [solo.id]);
    await db.query("UPDATE worlds SET ritual_at = $2, ritual_called_at = $2, ritual_watch = 'dawn' WHERE id = $1", [solo.id, now]);
    await db.query("INSERT INTO scheduled_events (world_id, due_at, type, payload) VALUES ($1, $2, 'ritual_check', '{}')", [solo.id, now]);
    await tick(db, now, scheduler);
    const world = await inTransaction(db, (c) => getWorld(c, solo.id));
    expect(world.status).toBe('won');
    expect(world.grade).toBe(1);
    expect(world.oathsKept).toEqual([]);
    const view = (await call('GET', `/v1/worlds/${solo.id}`, token)).body;
    expect(view.chronicle.map((m: { kind: string }) => m.kind)).toContain('razed');
    expect(view.members[0].tally).toBeTypeOf('object');

    // The account's runs: this one, with its grade.
    const runs = (await call('GET', '/v1/me/runs', token)).body.runs as { worldId: number; grade: number; status: string; oaths: string[] }[];
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ worldId: solo.id, status: 'won', grade: 1, oaths: ['unbroken'], oathsKept: [] });
    now = new Date(now.getTime() + 1000);
  });
});
