-- Front maps (enemy-lands.json frontMap): a world may be made with them, its
-- enemy lands a map made afresh for each expedition instead of the rings
-- beyond the edge. What the run remembers of each front between
-- expeditions is its front state (sim/frontMap.ts FrontState).
ALTER TABLE worlds
  ADD COLUMN front_maps boolean NOT NULL DEFAULT false,
  ADD COLUMN front_states jsonb NOT NULL DEFAULT '{}'::jsonb;
