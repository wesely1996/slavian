// The Kalinov Bridge finished in a group of three: its last stage stands,
// Ritual Night is called, and its three watches come. Every village of the
// group is attacked in the night (on this map: a run's hordes need not
// reach every village before the Holy City falls), and every owner is told.
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/api/app.js';
import { loadGameData } from '../src/data/index.js';
import { inTransaction, type Db } from '../src/db/pool.js';
import { getWorld } from '../src/db/worlds.js';
import { scheduleEvent } from '../src/scheduler/events.js';
import { handlers } from '../src/scheduler/handlers.js';
import { tick } from '../src/scheduler/worker.js';
import { createTestDb, TEST_DATABASE_URL } from './db.js';

const scheduler = { data: loadGameData(), handlers };
const data = scheduler.data;
const HOUR = 3_600_000;
const SPEED = 10;

describe.skipIf(!TEST_DATABASE_URL)('the bridge finished, then Ritual Night at every village (postgres)', () => {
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
  const guest = async (displayName: string) => (await call('POST', '/v1/auth/guest', undefined, { displayName })).body as { token: string; account: { id: number } };
  const clans = Object.keys(data.clans.clans);
  const heroes = Object.keys(data.heroes.roster);

  it('every village is attacked in the night, and every owner is told', async () => {
    // A group of three, each with a village.
    const players = [await guest('Lada'), await guest('Dobro'), await guest('Zvezda')];
    const created = (await call('POST', '/v1/worlds', players[0]!.token, { name: 'Arch', maxPlayers: 3, speed: SPEED })).body;
    const worldId: number = created.id;
    // A fixed map: the world's seed, set before the run starts.
    await db.query('UPDATE worlds SET seed = $2 WHERE id = $1', [worldId, 11]);
    await call('PUT', `/v1/worlds/${worldId}/clan`, players[0]!.token, { clan: clans[0] });
    await call('POST', `/v1/worlds/${worldId}/start`, players[0]!.token);
    for (const [i, p] of players.slice(1).entries()) {
      const joined = await call('POST', '/v1/worlds/join', p.token, { inviteCode: created.inviteCode, clan: clans[i + 1], hero: heroes[i + 1] });
      expect(joined.status).toBe(200);
    }
    let view = (await call('GET', `/v1/worlds/${worldId}`, players[0]!.token)).body;
    const villages = view.villages as { id: number; name: string; ownerAccountId: number; q: number; r: number }[];
    expect(villages).toHaveLength(3);

    // The Ritual Arch, the last stage, rises now: the bridge is whole.
    const arch = data.bridge.stages.length - 1;
    await db.query('INSERT INTO bridges (world_id, state) VALUES ($1, $2) ON CONFLICT (world_id) DO UPDATE SET state = EXCLUDED.state', [
      worldId,
      JSON.stringify({ stage: arch, donated: data.bridge.stages[arch]!.cost, embers: data.bridge.stages[arch]!.embers, quests: {}, stageStartedAt: now.toISOString(), sanctityAtStart: 100, status: 'raising', raisedAt: now.toISOString() }),
    ]);
    await inTransaction(db, (c) => scheduleEvent(c, worldId, now, 'bridge_raised', {}));
    await tick(db, now, scheduler);
    view = (await call('GET', `/v1/worlds/${worldId}`, players[0]!.token)).body;
    expect(view.bridge.status).toBe('complete');
    expect(view.ritualWatch).toBe('called');
    // No horde of the usual run is still to come.
    expect(view.waves.filter((w: { status: string; ritual: boolean }) => w.status === 'scheduled' && !w.ritual)).toEqual([]);

    // The night, a game hour at a time, until the run ends (or three game days).
    const ends = now.getTime() + (72 * HOUR) / SPEED;
    let world = await inTransaction(db, (c) => getWorld(c, worldId));
    while (now.getTime() < ends && world.status === 'running') {
      now = new Date(now.getTime() + HOUR / SPEED);
      await tick(db, now, scheduler);
      world = await inTransaction(db, (c) => getWorld(c, worldId));
    }
    const { rows: waves } = await db.query<{ front: string; watch: string }>('SELECT front, watch FROM waves WHERE world_id = $1 AND ritual ORDER BY id', [worldId]);
    const { rows: battles } = await db.query<{ village_id: number | null }>('SELECT village_id FROM battles WHERE world_id = $1', [worldId]);
    const { rows: notes } = await db.query<{ account_id: number; kind: string; title: string; created_at: Date }>(
      "SELECT account_id, kind, title, created_at FROM notifications WHERE world_id = $1 AND kind IN ('wave_soon', 'wave_turns', 'under_attack') ORDER BY id", [worldId]);

    // Each watch came, a horde from every front at dusk.
    expect(world.ritualWatch).toBe('dawn');
    expect(waves.filter((w) => w.watch === 'dusk').map((w) => w.front).sort()).toEqual([...world.activeFronts].sort());
    expect(waves.filter((w) => w.watch === 'midnight')).toHaveLength(world.activeFronts.length);
    // Every village of the group was attacked, and its owner was warned of
    // the horde and told of the attack, by name.
    for (const village of villages) {
      expect(battles.some((b) => b.village_id === village.id), village.name).toBe(true);
      const theirs = notes.filter((n) => n.account_id === village.ownerAccountId);
      expect(theirs.some((n) => n.kind === 'wave_soon' && n.title === `A horde is coming to ${village.name}`), village.name).toBe(true);
      expect(theirs.some((n) => n.kind === 'under_attack' && n.title === `${village.name} is under attack`), village.name).toBe(true);
    }
    // Hordes turned on villages on their rampage: each owner told once, not
    // warned again in the same moment.
    const turns = notes.filter((n) => n.kind === 'wave_turns');
    expect(turns.length).toBeGreaterThan(0);
    for (const turn of turns) {
      const name = turn.title.replace('A horde turns on ', '');
      expect(notes.filter((n) => n.kind === 'wave_soon' && n.account_id === turn.account_id && n.title === `A horde is coming to ${name}` && n.created_at.getTime() === turn.created_at.getTime())).toEqual([]);
    }
  }, 120_000);
});
