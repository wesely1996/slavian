-- Notoriety in PvP worlds (data/armies.json pvp.notoriety): how notorious a
-- player is for attacking other players; it fades with time.
ALTER TABLE world_members ADD COLUMN notoriety integer NOT NULL DEFAULT 0;
