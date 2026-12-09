// The seasons on the host's clock (sim/seasons.ts): started at 15:30 in
// Belgrade (UTC+2), the first day is short, so spring holds until midnight
// the day after (the long spring); then everyone hears it is over.
import { expect } from 'vitest';
import { MINUTE, scenario } from './scenario.js';

const HOUR = 60 * MINUTE;
const START = { seed: 4242, at: '2026-06-01T13:30:00.000Z', name: 'Long spring', displayName: 'You', speed: 1, difficulty: 'baron', utcOffsetMinutes: 120 };

scenario('seasons-midnight', START, async ({ play }) => {
  const world = (await play({ method: 'GET', path: '/v1/worlds/-1' })).body;
  expect(world.clockUtcOffset).toBe(120);
  // Midnight on the 1st passes: still spring.
  await play({ advance: 9 * HOUR });
  await play({ advance: 23 * HOUR });
  let notes = JSON.stringify((await play({ method: 'GET', path: '/v1/worlds/-1/notifications' })).body);
  expect(notes).not.toContain('has come');
  expect(notes).not.toContain('The long spring has ended');
  // Past midnight on the 2nd: summer, and the word that the long spring is over.
  await play({ advance: 1 * HOUR });
  notes = JSON.stringify((await play({ method: 'GET', path: '/v1/worlds/-1/notifications' })).body);
  expect(notes).toContain('The long spring has ended');
  expect(notes).not.toContain('Summer has come');
}, 60_000);
