// Horde pressure in a solo session (waves.json pressure): the run jumps
// ahead past the second phase, so the next horde sets out with the one
// before it, from another front; bridge stages turn the clock back to one
// at a time; further on, four set out together.
import { MINUTE, scenario, scheduler } from './scenario.js';

const START = { seed: 8181, at: '2026-06-01T08:00:00.000Z', name: 'Pressure', displayName: 'You', speed: 50, difficulty: 'baron' };

scenario('pressure-scenario.json', START, async ({ now, play }) => {
  const world = '/v1/worlds/-1';
  const data = scheduler.data;
  const dayMs = (24 * 60 * MINUTE) / START.speed;
  const graceMs = (data.waves.graceHours * 60 * MINUTE) / START.speed;
  const [, second, , fourth] = data.waves.pressure.phases;
  // As if the first horde had come `days` ago.
  const runFor = (days: number) => play({ set: { startedAt: new Date(now().getTime() - graceMs - days * dayMs).toISOString() } });
  const nextSpawn = async () => {
    const view = (await play({ method: 'GET', path: world })).body;
    const scheduled = view.waves.filter((w: { status: string }) => w.status === 'scheduled');
    return Math.min(...scheduled.map((w: { spawnAt: string }) => new Date(w.spawnAt).getTime()));
  };
  const throughNext = async () => {
    await play({ advance: Math.max(MINUTE, (await nextSpawn()) - now().getTime() + MINUTE) });
    await play({ method: 'GET', path: world });
  };

  await play({ method: 'GET', path: world });
  // Two at a time.
  await runFor(second!.fromDay + 1);
  await throughNext();
  await throughNext();
  await throughNext();
  // Three bridge stages standing: one at a time again.
  await play({ set: { bridge: { stage: 3, donated: { wood: 0, stone: 0, grain: 0, iron: 0 }, embers: 0, quests: {}, stageStartedAt: now().toISOString(), sanctityAtStart: 100, status: 'open', raisedAt: null } } });
  await throughNext();
  await throughNext();
  // Four at a time, far on.
  await runFor(fourth!.fromDay + 3 * data.waves.pressure.pushDaysPerStage + 1);
  await throughNext();
  await throughNext();
  await throughNext();
}, 60_000);
