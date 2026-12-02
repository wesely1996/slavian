// The caretaker in a solo session (orders.json caretaker): opening the world
// keeps the player seen; away 48 real hours, a caretaker takes over and runs
// the village every 2 game hours (storage, walls, an outpost, fields, the
// Elder's Hall); opening the world again tells them why it stepped in and
// what it did, and they are in charge again.
import { scenario } from './scenario.js';

const HOUR = 3_600_000;
const START = { seed: 4242, at: '2026-06-01T08:00:00.000Z', name: 'Away', displayName: 'You', speed: 1, difficulty: 'baron' };

scenario('caretaker-scenario.json', START, async ({ play }) => {
  await play({ method: 'GET', path: '/v1/worlds/-1' });
  // Back within two days: no caretaker.
  await play({ advance: 40 * HOUR });
  await play({ method: 'GET', path: '/v1/worlds/-1' });
  // Then away for longer: it takes over after 48 hours and runs the village.
  await play({ advance: 49 * HOUR });
  await play({ method: 'GET', path: '/v1/worlds/-1/notifications' });
  await play({ advance: 6 * HOUR });
  // Back: told what it did; in charge again.
  await play({ method: 'GET', path: '/v1/worlds/-1' });
  await play({ method: 'GET', path: '/v1/worlds/-1/notifications' });
  await play({ advance: 4 * HOUR });
  await play({ method: 'GET', path: '/v1/worlds/-1' });
}, 120_000);
