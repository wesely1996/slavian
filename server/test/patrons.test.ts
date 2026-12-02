// The run's patron (events.json blessings.patrons): a god drawn by the
// world's seed when the run starts, whose blessing every member's villages
// take for the whole run.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { playerBonuses } from '../src/scheduler/research.js';
import { handlers } from '../src/scheduler/handlers.js';
import { drawPatron, patronBonuses } from '../src/sim/patrons.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

// (Every other test runs without a patron: test/setup.ts.)
vi.unmock('../src/sim/patrons.js');

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;

describe('the run patron', () => {
  it('is drawn by the seed, every god in turn', () => {
    expect(drawPatron(data, 1234)).toBe(drawPatron(data, 1234));
    const drawn = new Set(Array.from({ length: 400 }, (_, i) => drawPatron(data, i * 7919)));
    expect([...drawn].sort()).toEqual(Object.keys(data.events.blessings.patrons).sort());
    expect(patronBonuses(data, null)).toEqual({});
    expect(patronBonuses(data, 'perun')).toEqual(data.events.blessings.patrons.perun!.effects);
  });

  it('gives every god a story and something to give', () => {
    for (const def of Object.values(data.events.blessings.patrons)) {
      expect(def.story.length).toBeGreaterThan(40);
      expect(Object.keys(def.effects).length).toBeGreaterThan(0);
    }
  });
});

describe.skipIf(!TEST_DATABASE_URL)('the run patron (postgres)', () => {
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

  it('blesses every village of the run from its start', async () => {
    const guest = await app.inject({ method: 'POST', url: '/v1/auth/guest', payload: { displayName: 'Milica' } });
    const { token } = guest.json();
    const clan = Object.keys(data.clans.clans)[0];
    const world = (await app.inject({ method: 'POST', url: '/v1/worlds', headers: { authorization: `Bearer ${token}` }, payload: { name: 'Patron', solo: true, speed: 10, clan, hero: 'vasilisa' } })).json();
    expect(world.patron).toBeTruthy();
    const def = data.events.blessings.patrons[world.patron]!;
    // Its blessing, on top of everything else the player has.
    const accountId = world.members[0].accountId;
    const blessed = await inTransaction(db, (c) => playerBonuses(c, data, world.id, accountId));
    await db.query('UPDATE worlds SET patron = NULL WHERE id = $1', [world.id]);
    const plain = await inTransaction(db, (c) => playerBonuses(c, data, world.id, accountId));
    for (const [key, value] of Object.entries(def.effects)) expect((blessed[key] ?? 0) - (plain[key] ?? 0)).toBeCloseTo(value);
    const { rows } = await db.query('SELECT title FROM notifications WHERE world_id = $1 AND title = $2', [world.id, `${def.god} watches over this run`]);
    expect(rows).toHaveLength(1);
  });
});
