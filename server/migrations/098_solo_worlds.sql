-- Solo worlds play on the server too: a world for one player, started at
-- once, that nobody can join. A player keeps at most 3 solo and 3 group
-- worlds under way (commands/worlds.ts).
ALTER TABLE worlds ADD COLUMN solo boolean NOT NULL DEFAULT false;
