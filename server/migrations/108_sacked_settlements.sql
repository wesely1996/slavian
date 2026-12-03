-- Sieges on a raid's road (raids.json siege, scheduler/raids.ts raid_wall):
-- an enemy settlement whose garrison a raid beat behind its walls is sacked,
-- without a garrison or sallies until then.
ALTER TABLE enemy_settlements ADD COLUMN sacked_until timestamptz;
-- And when a raid slew the hero or general stationed there (enemy-lands.json
-- champions; NULL: alive, or none).
ALTER TABLE enemy_settlements ADD COLUMN champion_slain_at timestamptz;
