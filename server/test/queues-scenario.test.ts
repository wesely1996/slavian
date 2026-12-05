// The research and forging queues in a solo session (research.json and
// smithing.json queueMax): a tech queued with the scholars free begins at
// once, those queued behind it are paid when queued and wait; a queued tech
// a later one needs can't be taken off; "Begin" can't jump the queue; each
// begins in turn. The Blacksmith queues improvements while busy (a later
// level of a line counts the queued one), refunds one taken off, and starts
// the next when the work in hand is done.
import { expect } from 'vitest';
import { MINUTE, scenario, scheduler } from './scenario.js';
import { smithMs } from '../src/sim/smithing.js';

const START = { seed: 5151, at: '2026-06-01T08:00:00.000Z', name: 'Queues', displayName: 'You', speed: 50, difficulty: 'baron' };

type View = Record<string, any>;

scenario('queues-scenario', START, async ({ play }) => {
  const world = '/v1/worlds/-1';
  const view = async (): Promise<View> => (await play({ method: 'GET', path: world })).body;
  const me = async () => (await view()).members[0];
  const queue = (tech: string) => play({ method: 'POST', path: '/v1/villages/1/research/queue', body: { tech } });
  await play({
    set: {
      plots: { c2: { building: 'blacksmith', level: 1 }, c3: { building: 'academy', level: 3 } },
      amounts: { wood: 20000, stone: 20000, grain: 20000, iron: 20000 },
      researchPoints: 10000,
    },
  });

  // The scholars are free: the first queued tech begins at once.
  expect((await queue('spear_drill')).status).toBe(200);
  let v = await view();
  expect(v.research.filter((r: View) => r.status === 'researching').map((r: View) => r.tech)).toEqual(['spear_drill']);
  expect(v.researchQueue).toEqual([]);
  // Shield Wall needs Spear Drill, under way: it may wait behind it.
  expect((await queue('shield_wall')).status).toBe(200);
  expect((await queue('felling_axes')).status).toBe(200);
  expect((await queue('stone_splitting')).status).toBe(200);
  expect((await queue('felling_axes')).status).toBe(400);
  v = await view();
  expect(v.researchQueue.map((q: View) => q.tech)).toEqual(['shield_wall', 'felling_axes', 'stone_splitting']);
  // Stone Splitting needs Felling Axes: that stays until it goes.
  const [, axes, splitting] = v.researchQueue as View[];
  expect((await play({ method: 'POST', path: `${world}/research-queue/cancel`, body: { entry: axes!.id } })).status).toBe(400);
  const cancelled = await play({ method: 'POST', path: `${world}/research-queue/cancel`, body: { entry: splitting!.id } });
  expect(cancelled.status).toBe(200);
  expect(cancelled.body.researchQueue.map((q: View) => q.tech)).toEqual(['shield_wall', 'felling_axes']);
  // "Begin" doesn't jump the queue.
  expect((await play({ method: 'POST', path: '/v1/villages/1/research', body: { tech: 'pathfinders' } })).status).toBe(400);
  // Spear Drill done, Shield Wall begins; then Felling Axes.
  const secs = (tech: string) => (scheduler.data.research.techs[tech]!.seconds * 1000) / 50;
  await play({ advance: secs('spear_drill') + MINUTE / 10 });
  v = await view();
  expect(v.research.find((r: View) => r.tech === 'spear_drill').status).toBe('done');
  expect(v.research.find((r: View) => r.tech === 'shield_wall')?.status).toBe('researching');
  expect(v.researchQueue.map((q: View) => q.tech)).toEqual(['felling_axes']);
  await play({ advance: secs('shield_wall') });
  v = await view();
  expect(v.research.find((r: View) => r.tech === 'shield_wall').status).toBe('done');
  expect(v.research.find((r: View) => r.tech === 'felling_axes')?.status).toBe('researching');
  expect(v.researchQueue).toEqual([]);

  // The Blacksmith: one forging, the rest queued.
  const smith = (unit: string, line: string) => play({ method: 'POST', path: '/v1/villages/1/smith', body: { unit, line } });
  const first = await smith('spearman', 'attack');
  expect(first.status).toBe(200);
  expect(first.body.smithWork).toMatchObject({ unit: 'spearman', line: 'attack', level: 1 });
  const second = await smith('archer', 'defense');
  expect(second.status).toBe(200);
  expect(second.body.smithWork).toBeNull();
  expect(second.body.smithQueued).toMatchObject({ unit: 'archer', line: 'defense', level: 1 });
  // Level 2 of the line being forged needs a Blacksmith of level 5.
  expect((await smith('spearman', 'attack')).status).toBe(400);
  expect((await smith('spearman', 'defense')).status).toBe(200);
  expect((await me()).smithQueue.map((q: View) => `${q.unit}.${q.line}`)).toEqual(['archer.defense', 'spearman.defense']);
  // Taken off: refunded.
  const off = await play({ method: 'POST', path: `${world}/smith-queue/cancel`, body: { index: 0 } });
  expect(off.status).toBe(200);
  expect(off.body.smithQueue.map((q: View) => q.unit)).toEqual(['spearman']);
  expect(off.body.refund.iron).toBeGreaterThan(0);
  // The work in hand done, the next begins.
  await play({ advance: new Date(first.body.smithWork.completesAt).getTime() - new Date(first.body.serverTime).getTime() });
  const m = await me();
  expect(m.smithing.spearman.attack).toBe(1);
  expect(m.smithWork).toMatchObject({ unit: 'spearman', line: 'defense', level: 1 });
  expect(m.smithQueue).toEqual([]);

  // Every other Blacksmith of the player's forges alongside: quicker.
  const alone = smithMs(scheduler.data, 'spearman', 'attack', 1, 1);
  expect(smithMs(scheduler.data, 'spearman', 'attack', 1, 1, {}, false, 2)).toBe(Math.round(alone * scheduler.data.smithing.otherSmithy ** 2));
});
