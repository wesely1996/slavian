-- The world's clock (sim/seasons.ts): its host's, minutes ahead of UTC,
-- from when the world was made. The seasons turn at its midnight, after a
-- long first spring. Null: a world from before the clock, its seasons
-- turning a day from the run's start.
ALTER TABLE worlds ADD COLUMN clock_utc_offset integer;
