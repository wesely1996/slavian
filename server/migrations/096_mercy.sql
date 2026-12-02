-- Mokosh's mercy (data/events.json blessings.mercy): a player who joins a
-- run under way, or loses every village, is blessed for a while (sim/mercy.ts).
ALTER TABLE world_members ADD COLUMN mercy_until timestamptz, ADD COLUMN mercy_power double precision;
