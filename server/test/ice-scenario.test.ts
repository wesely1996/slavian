// Frozen lakes in a solo session (seasons.json ice): a ring of lake right
// round the village. In winter an army not told to cross the ice finds no
// road out; told to, it walks over (a big one and a small one: each lake
// hex a chance to drown, all of them). In spring the ring is water again.
// The Holy City is ringed by a lake too: a horde setting out in winter
// crosses one ring or the other, in parties, risk and all.
import { hex, hexDistance, ring } from '../src/sim/hex.js';
import { MINUTE, scenario, scheduler } from './scenario.js';

const START = { seed: 9191, at: '2026-06-01T08:00:00.000Z', name: 'Ice', displayName: 'You', speed: 50, difficulty: 'baron' };

scenario('ice-scenario.json', START, async ({ started, now, play }) => {
  const world = '/v1/worlds/-1';
  const data = scheduler.data;
  const home = started.villages[0] as { q: number; r: number };
  const at = hex(home.q, home.r);
  const terrain = new Map<string, string>((started.map.hexes as [number, number, string][]).map(([q, r, t]) => [`${q},${r}`, t]));
  const day = (24 * 60 * MINUTE) / START.speed;
  const hour = (60 * MINUTE) / START.speed;
  // The rings round the village and the Holy City are lakes.
  const lake = [...ring(at, 1), ...ring(hex(0, 0), 1)].filter((c) => terrain.has(`${c.q},${c.r}`) && hexDistance(c, at) > 0);
  await play({ set: { terrain: lake.map((c) => ({ q: c.q, r: c.r, terrain: 'lake' as const })) } });
  // A plain hex four out to march to.
  const target = ring(at, 4).find((c) => {
    const t = terrain.get(`${c.q},${c.r}`);
    return t !== undefined && data.terrain.terrain[t as keyof typeof data.terrain.terrain].moveCost !== null && hexDistance(c, hex(0, 0)) > 1;
  })!;
  const send = (count: number, crossIce?: boolean) =>
    play({ method: 'POST', path: '/v1/villages/1/armies', body: { orders: 'hold', target: { q: target.q, r: target.r }, units: { spearman: count }, ...(crossIce === undefined ? {} : { crossIce }) } });

  await play({ method: 'POST', path: '/v1/villages/1/build', body: { plot: 'c2', building: 'barracks' } });
  await play({ set: { amounts: { wood: 9000, stone: 9000, grain: 9000, iron: 9000 } } });
  await play({ advance: 20 * MINUTE });
  await play({ set: { garrison: { spearman: 60 } } });

  // Winter, with most of it left.
  await play({ set: { startedAt: new Date(now().getTime() - 3 * day - hour).toISOString() } });
  await play({ method: 'GET', path: world });
  await send(5);
  await send(40, true);
  await send(4, true);
  for (let i = 0; i < 4; i++) {
    await play({ advance: 4 * MINUTE });
    await play({ method: 'GET', path: world });
  }
  await play({ method: 'GET', path: `${world}/notifications` });

  // Spring: open water, no way out over it.
  await play({ set: { startedAt: new Date(now().getTime() - 4 * day - hour).toISOString() } });
  await send(4, true);

  // A horde setting out in winter.
  const first = new Date((started.waves as { spawnAt: string }[])[0]!.spawnAt).getTime();
  await play({ set: { startedAt: new Date(first - 3 * day - 2 * hour).toISOString() } });
  await play({ advance: Math.max(MINUTE, first - now().getTime() + MINUTE) });
  const marching = (await play({ method: 'GET', path: world })).body;
  const wave = marching.waves.find((w: { status: string }) => w.status === 'marching');
  if (wave?.arrivesAt) {
    const left = new Date(wave.arrivesAt).getTime() - now().getTime();
    await play({ advance: Math.max(MINUTE, left / 2) });
    await play({ method: 'GET', path: world });
    await play({ advance: Math.max(MINUTE, left / 2) + MINUTE });
  }
  await play({ method: 'GET', path: world });
  await play({ method: 'GET', path: `${world}/notifications` });
}, 60_000);
