-- How a run is remembered (bridge.json oaths and grades, sim/grades.ts):
-- the oaths sworn for it and those kept, its grade (0 lost .. 3), the
-- chronicle of its moments, the lowest the Holy City's Sanctity fell, and
-- each member's tally of what they did.
ALTER TABLE worlds
  ADD COLUMN oaths text[] NOT NULL DEFAULT '{}',
  ADD COLUMN oaths_kept text[],
  ADD COLUMN grade smallint CHECK (grade BETWEEN 0 AND 3),
  ADD COLUMN chronicle jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN lowest_sanctity integer;
ALTER TABLE world_members ADD COLUMN tally jsonb NOT NULL DEFAULT '{}';
-- Runs already over: a lost run is a defeat, a won one held the city.
UPDATE worlds SET grade = 0 WHERE status = 'lost';
UPDATE worlds SET grade = 1 WHERE status = 'won';
