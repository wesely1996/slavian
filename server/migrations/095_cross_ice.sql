-- Frozen lakes (data/seasons.json ice): an army told to cross the ice walks
-- over frozen lakes in winter (sim/ice.ts).
ALTER TABLE armies ADD COLUMN cross_ice boolean NOT NULL DEFAULT false;
