// A horde on the march that turns its road on another village (on its
// rampage, after striking one): the new target's owner is told at once.
// And a world can be created with its peaceful (quiet) hours set.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { getWorld } from '../src/db/worlds.js';
import { handlers } from '../src/scheduler/handlers.js';
import { moveOn } from '../src/scheduler/horde.js';
import { hex } from '../src/sim/hex.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };

describe.skipIf(!TEST_DATABASE_URL)('hordes turning on a village (postgres)', () => {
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

  async function call(method: string, url: string, token?: string, body?: unknown) {
    const res = await app.inject({ method: method as 'GET', url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(body === undefined ? {} : { payload: body as object }) });
    return { status: res.statusCode, body: res.json() };
  }
  const guest = async (displayName: string) => (await call('POST', '/v1/auth/guest', undefined, { displayName })).body as { token: string; account: { id: number } };

  it('tells the owner of the village a horde turns on, and no one else', async () => {
    const host = await guest('Lada');
    const other = await guest('Dobro');
    const created = (await call('POST', '/v1/worlds', host.token, { name: 'Turned', maxPlayers: 2, speed: 10 })).body;
    await call('POST', `/v1/worlds/${created.id}/start`, host.token);
    const joined = (await call('POST', '/v1/worlds/join', other.token, { inviteCode: created.inviteCode, clan: Object.keys(scheduler.data.clans.clans)[0], hero: 'vasilisa' })).body;
    const first = joined.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === host.account.id);
    const second = joined.villages.find((v: { ownerAccountId: number }) => v.ownerAccountId === other.account.id);
    const waveId: number = joined.waves[0].id;
    // A horde of wrath at the first village (it goes only for villages), having struck it.
    await db.query(
      `UPDATE waves SET status = 'marching', spawn_q = $2, spawn_r = $3, target_village_id = $4, struck = $5, errand = '{"kind": "avatar"}', spawn_at = $6 WHERE id = $1`,
      [waveId, first.q, first.r, first.id, [first.id], now],
    );
    await inTransaction(db, async (c) => moveOn(c, scheduler.data, await getWorld(c, created.id), waveId, hex(first.q, first.r), now));
    const kinds = async (token: string) =>
      ((await call('GET', `/v1/worlds/${created.id}/notifications`, token)).body.notifications as { kind: string; title: string; body: string; tier: string }[]).filter((n) => n.kind === 'wave_turns');
    const told = await kinds(other.token);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ tier: 'push', title: `A horde turns on ${second.name}` });
    expect(told[0]!.body).toMatch(/has changed its road and now marches on/);
    expect(await kinds(host.token)).toEqual([]);
    // Moving on along the same road (no new target) tells no one again.
    await inTransaction(db, async (c) => moveOn(c, scheduler.data, await getWorld(c, created.id), waveId, hex(first.q, first.r), now));
    expect(await kinds(other.token)).toHaveLength(1);
  });

  it('creates a world with peaceful hours, or none by default', async () => {
    const yara = await guest('Yara');
    const quiet = (await call('POST', '/v1/worlds', yara.token, { name: 'Calm', maxPlayers: 2, quiet: { start: 22 * 60, end: 6 * 60 }, utcOffsetMinutes: 60 })).body;
    expect(quiet.quietHours).toEqual({ start: 22 * 60, end: 6 * 60, utcOffsetMinutes: 60 });
    const plain = (await call('POST', '/v1/worlds', yara.token, { name: 'Plain', maxPlayers: 2 })).body;
    expect(plain.quietHours).toBeNull();
    expect((await call('POST', '/v1/worlds', yara.token, { name: 'Bad', quiet: { start: 2000, end: 60 } })).status).toBe(400);
  });
});
