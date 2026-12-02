-- The Black Moon (bridge.json blackMoon, scheduler/blackMoon.ts): when the
-- run's deadline comes and Ritual Night begins, finished bridge or not
-- (set when the run starts; runs under way get theirs when the server
-- next starts). And how a run was won: 'full' with the Ritual Arch
-- standing, 'lesser' without it.
ALTER TABLE worlds
  ADD COLUMN black_moon_at timestamptz,
  ADD COLUMN victory text CHECK (victory IN ('full', 'lesser'));
UPDATE worlds SET victory = 'full' WHERE status = 'won';
