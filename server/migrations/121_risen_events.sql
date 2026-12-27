-- The daily events that rise at most once a run (events.json oncePerRun:
-- the mountain city, the forest fortress, the great mountain mine), as each
-- rises. A world that had a mountain city already has had its one.
ALTER TABLE worlds ADD COLUMN risen_events text[] NOT NULL DEFAULT '{}';
UPDATE worlds w SET risen_events = ARRAY['mountain_city']
WHERE EXISTS (SELECT 1 FROM shipyards s WHERE s.world_id = w.id AND s.kind = 'mountain_city')
   OR EXISTS (SELECT 1 FROM world_terrain t WHERE t.world_id = w.id AND t.cells LIKE '%mountain_city%');

-- The forest fortress and the great mountain mine are built on the
-- shipyards' table, as the mountain city is.
ALTER TABLE shipyards DROP CONSTRAINT IF EXISTS shipyards_kind_check;
ALTER TABLE shipyards ADD CONSTRAINT shipyards_kind_check CHECK (kind IN ('boat', 'mountain_city', 'forest_fortress', 'mountain_mine'));
