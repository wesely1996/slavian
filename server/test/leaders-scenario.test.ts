// Generals as lesser heroes, and leaders sent to armies, in a solo session:
// a general learns combat skills with the points its levels bring and wears
// gear from the hero's pack (given back when taken off or when it goes); a
// realm skill of the hero's counts in every village; a general and the hero,
// each from their village, set out for an army standing on friendly ground
// and take command when they reach it; an army beyond it can't be sent one.
import { expect } from 'vitest';
import type { TerrainId } from '../src/data/index.js';
import { hex, hexDistance } from '../src/sim/hex.js';
import { MINUTE, scenario, scheduler } from './scenario.js';

const START = { seed: 6262, at: '2026-06-01T08:00:00.000Z', name: 'Leaders', displayName: 'You', speed: 50, difficulty: 'baron' };

type View = Record<string, any>;

scenario('leaders-scenario', START, async ({ started, now, play }) => {
  const data = scheduler.data;
  const world = '/v1/worlds/-1';
  const view = async (): Promise<View> => (await play({ method: 'GET', path: world })).body;
  const home = started.villages[0] as View;
  const at = hex(home.q, home.r);
  const passable = new Set<TerrainId>(['plains', 'forest', 'hills']);
  const hexes = started.map.hexes as [number, number, TerrainId][];
  const holds = (started.villages as View[]).filter((v) => v.ownerAccountId !== null).map((v) => hex(v.q, v.r));
  const nearest = (q: number, r: number) => Math.min(...holds.map((h) => hexDistance(hex(q, r), h)));
  const nearby = hexes.find(([q, r, t]) => passable.has(t) && hexDistance(hex(q, r), at) === 3)!;
  const range = data.heroes.assignRange;
  const far = hexes.find(([q, r, t]) => passable.has(t) && nearest(q, r) > range && nearest(q, r) <= range + 3)!;

  await play({
    set: {
      plots: { c1: { building: 'heroes_hall', level: 1 } },
      amounts: { wood: 20000, stone: 20000, grain: 20000, iron: 20000 },
      garrison: { spearman: 40 },
    },
  });
  await play({ method: 'POST', path: '/v1/villages/1/generals', body: { name: 'Ratibor' } });
  await play({ advance: (data.heroes.generals.recruitHours * 3_600_000) / 50 + MINUTE });
  let general = (await view()).generals[0];
  expect(general).toMatchObject({ status: 'home', level: 1, skillPoints: 0, skills: {}, gear: {} });

  // Skills: one point a level after the first.
  expect((await play({ method: 'POST', path: '/v1/generals/1/skills', body: { skill: 'drillmaster' } })).status).toBe(400);
  await play({ set: { generals: { level: 3, skillPoints: 2 }, hero: { pack: ['bear_cloak'] } } });
  expect((await play({ method: 'POST', path: '/v1/generals/1/skills', body: { skill: 'battle_fury' } })).status).toBe(400);
  general = (await play({ method: 'POST', path: '/v1/generals/1/skills', body: { skill: 'drillmaster' } })).body.general;
  expect(general).toMatchObject({ skills: { drillmaster: 1 }, skillPoints: 1 });
  expect(general.bonuses['attack.all']).toBeCloseTo(3 * data.heroes.generals.effectsPerLevel['attack.all']! + 0.04);

  // Gear from the hero's pack, and back.
  general = (await play({ method: 'POST', path: '/v1/generals/1/equip', body: { item: 'bear_cloak' } })).body.general;
  expect(general.gear).toEqual({ armor: 'bear_cloak' });
  expect(general.bonuses['defense.all']).toBeCloseTo(3 * data.heroes.generals.effectsPerLevel['defense.all']! + data.heroes.items.bear_cloak!.effects['defense.all']!);
  let v = await view();
  expect(v.heroes[0].inventory).toEqual([]);
  expect((await play({ method: 'POST', path: '/v1/generals/1/equip', body: { item: 'bear_cloak' } })).status).toBe(400);
  general = (await play({ method: 'POST', path: '/v1/generals/1/unequip', body: { slot: 'armor' } })).body.general;
  expect(general.gear).toEqual({});
  expect((await view()).heroes[0].inventory).toEqual(['bear_cloak']);
  await play({ method: 'POST', path: '/v1/generals/1/equip', body: { item: 'bear_cloak' } });

  // A realm skill of the hero's counts in every village of the player's.
  await play({ set: { hero: { skillPoints: 1 } } });
  expect((await play({ method: 'POST', path: `${world}/hero/skills`, body: { skill: 'pathfinder' } })).status).toBe(200);
  v = await view();
  expect(v.heroes[0].realmBonuses).toEqual({ scoutSpeed: 0.1 });
  expect(v.villages[0].bonuses.scoutSpeed).toBeCloseTo(0.1);

  // An army holds a hex near the village; another one beyond friendly ground.
  const near = (await play({ method: 'POST', path: '/v1/villages/1/armies', body: { orders: 'hold', target: { q: nearby[0], r: nearby[1] }, units: { spearman: 10 } } })).body.army;
  const away = (await play({ method: 'POST', path: '/v1/villages/1/armies', body: { orders: 'hold', target: { q: far[0], r: far[1] }, units: { spearman: 10 } } })).body.army;
  const arrive = Math.max(new Date(near.arrivesAt).getTime(), new Date(away.arrivesAt).getTime());
  await play({ advance: arrive - now().getTime() + MINUTE });
  v = await view();
  expect(v.armies.find((a: View) => a.id === near.id).status).toBe('stationed');
  expect(v.armies.find((a: View) => a.id === away.id).status).toBe('stationed');

  // Beyond friendly ground: no leader is sent.
  const refused = await play({ method: 'POST', path: `/v1/armies/${away.id}/general`, body: { generalId: 1 } });
  expect(refused.status).toBe(400);
  expect(refused.body.message).toMatch(/friendly ground/);
  expect((await play({ method: 'POST', path: `/v1/armies/${away.id}/hero`, body: { join: true } })).status).toBe(400);

  // On friendly ground: both set out, and take command on arrival.
  expect((await play({ method: 'POST', path: `/v1/armies/${near.id}/general`, body: { generalId: 1 } })).status).toBe(200);
  expect((await play({ method: 'POST', path: `/v1/armies/${near.id}/hero`, body: { join: true } })).status).toBe(200);
  v = await view();
  expect(v.generals[0]).toMatchObject({ status: 'traveling', armyId: near.id });
  expect(v.heroes[0]).toMatchObject({ status: 'traveling', armyId: near.id });
  const due = Math.max(new Date(v.generals[0].until).getTime(), new Date(v.heroes[0].arrivesAt).getTime());
  await play({ advance: due - now().getTime() + MINUTE });
  v = await view();
  expect(v.generals[0]).toMatchObject({ status: 'with_army', armyId: near.id });
  expect(v.heroes[0]).toMatchObject({ status: 'with_army', armyId: near.id });
  expect(v.armies.find((a: View) => a.id === near.id)).toMatchObject({ generalId: 1, heroAccountId: v.heroes[0].accountId });

  // The general can't be dismissed while it leads; called away, it rides
  // home, and dismissed, its gear goes back to the pack.
  expect((await play({ method: 'POST', path: '/v1/generals/1/dismiss', body: {} })).status).toBe(400);
  await play({ method: 'POST', path: `/v1/armies/${near.id}/general`, body: { generalId: null } });
  expect((await play({ method: 'POST', path: '/v1/generals/1/dismiss', body: {} })).status).toBe(200);
  v = await view();
  expect(v.generals).toEqual([]);
  expect(v.heroes[0].inventory).toEqual(['bear_cloak']);
});
