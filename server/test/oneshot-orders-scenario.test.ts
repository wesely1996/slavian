// One-shot orders in a solo session (orders.json): build when affordable
// waits for resources and queues the building once it can be paid for (or
// at once, if it can be already); a march sets out at its time with an army
// as if sent then, or tells the player why it couldn't; one called off
// never sets out. Refused: a second build order for the same plot, a march
// in the past or too far ahead, and one with no soldiers.
import { hex, neighbors } from '../src/sim/hex.js';
import { MINUTE, scenario, scheduler } from './scenario.js';

const START = { seed: 4242, at: '2026-06-01T08:00:00.000Z', name: 'Orders', displayName: 'You', speed: 50, difficulty: 'baron' };

scenario('oneshot-orders-scenario.json', START, async ({ started, now, play }) => {
  const home = started.villages[0] as { q: number; r: number };
  const terrain = new Map<string, string>((started.map.hexes as [number, number, string][]).map(([q, r, t]) => [`${q},${r}`, t]));
  const passable = (q: number, r: number) => {
    const t = terrain.get(`${q},${r}`);
    return t !== undefined && t !== 'holy_city' && scheduler.data.terrain.terrain[t as keyof typeof scheduler.data.terrain.terrain].moveCost !== null;
  };
  const near = neighbors(hex(home.q, home.r)).filter((n) => passable(n.q, n.r));
  const order = (body: object) => play({ method: 'POST', path: '/v1/villages/1/orders', body });
  const inMinutes = (m: number) => new Date(now().getTime() + m * MINUTE).toISOString();

  // Build when affordable: with empty stores it waits, then is queued.
  await play({ set: { amounts: { wood: 0, stone: 0, grain: 0, iron: 0 } } });
  await order({ kind: 'build', plot: 'c2', building: 'caravan_yard' });
  await order({ kind: 'build', plot: 'c2', building: 'caravan_yard' });
  await play({ method: 'GET', path: '/v1/worlds/-1' });
  await play({ advance: 30 * MINUTE });
  await play({ method: 'GET', path: '/v1/worlds/-1' });
  // Affordable already: queued at once, and done.
  await play({ set: { amounts: { wood: 2000, stone: 2000, grain: 2000, iron: 2000 } } });
  await order({ kind: 'build', plot: 'c3', building: 'barracks' });
  await play({ set: { garrison: { spearman: 8 } } });

  // A march: refused in the past, too far ahead, or with nobody.
  const hold = { target: { q: near[0]!.q, r: near[0]!.r }, orders: 'hold' };
  await order({ kind: 'march', at: inMinutes(-5), army: { ...hold, units: { spearman: 3 } } });
  await order({ kind: 'march', at: inMinutes(60 * 24 * 8), army: { ...hold, units: { spearman: 3 } } });
  await order({ kind: 'march', at: inMinutes(10), army: { ...hold, units: { spearman: 0 } } });
  // One that sets out, one that can't (too few at home), one called off.
  await order({ kind: 'march', at: inMinutes(10), army: { ...hold, units: { spearman: 3 } } });
  await order({ kind: 'march', at: inMinutes(12), army: { ...hold, units: { spearman: 50 } } });
  const off = (await order({ kind: 'march', at: inMinutes(14), army: { ...hold, units: { spearman: 2 } } })).body.order as { id: number };
  await play({ method: 'POST', path: `/v1/villages/1/orders/${off.id}/cancel`, body: {} });
  await play({ method: 'GET', path: '/v1/worlds/-1' });
  await play({ advance: 16 * MINUTE });
  await play({ method: 'GET', path: '/v1/worlds/-1' });
  await play({ method: 'GET', path: '/v1/worlds/-1/notifications' });
});
