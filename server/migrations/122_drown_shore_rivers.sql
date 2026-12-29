-- Rivers never run along a lake's shore (mapgen.ts layRivers), but old maps
-- had some, and a lake made beside a river left it along the new shore
-- (with any bridge over it leading onto water). Those river edges run into
-- the lake: they and their bridges go. Terrain is stored packed in runs,
-- "r:q0:t,t,t" joined by ';' (db/worlds.ts encodeTerrain).
WITH runs AS (
  SELECT t.world_id, split_part(run, ':', 1)::int AS r, split_part(run, ':', 2)::int AS q0, split_part(run, ':', 3) AS cells
  FROM world_terrain t, regexp_split_to_table(t.cells, ';') AS run
  WHERE run <> ''
), water AS (
  SELECT runs.world_id, runs.q0 + (c.ord::int - 1) AS q, runs.r
  FROM runs, regexp_split_to_table(runs.cells, ',') WITH ORDINALITY AS c(terrain, ord)
  WHERE c.terrain IN ('lake', 'ocean')
)
DELETE FROM river_edges e
USING water w
WHERE e.world_id = w.world_id AND ((e.aq = w.q AND e.ar = w.r) OR (e.bq = w.q AND e.br = w.r));
