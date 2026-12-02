-- The run's patron (events.json blessings.patrons, sim/patrons.ts): the god
-- drawn when the run starts, whose blessing every member's villages take for
-- the whole run (runs under way get one when the server next starts).
ALTER TABLE worlds ADD COLUMN patron text;
