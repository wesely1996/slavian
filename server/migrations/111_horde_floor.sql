-- The horde floor (difficulty.json hordeFloor): the military power of the
-- strongest horde lifted to the floor so far; no later horde comes weaker.
ALTER TABLE worlds ADD COLUMN horde_floor double precision NOT NULL DEFAULT 0;

-- The dark gods' blessings a horde carries (difficulty.json hordeBlessings,
-- by the title's `blessings`).
ALTER TABLE waves ADD COLUMN blessings text[] NOT NULL DEFAULT '{}';
