// Shared by every test file (vitest.config.ts setupFiles).
import { vi } from 'vitest';

// The run's patron god is drawn by the world's seed, which is random: a
// test runs without one, so the numbers it checks are the data's.
// patrons.test.ts unmocks this to test the draw.
vi.mock('../src/sim/patrons.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/sim/patrons.js')>();
  return { ...actual, drawPatron: () => null };
});
