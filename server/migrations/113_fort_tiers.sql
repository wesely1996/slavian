-- Fort tiers (forts.json tiers): the Keep has four levels, a Camp, a Fort,
-- a Fortress and a Castle; supply points are no more.

-- Supply routes to supply points, the raids planned on them, then the
-- points themselves (caravans on the way to one bring their grain home).
DELETE FROM standing_orders
 WHERE spec->>'kind' = 'supply' AND (spec->>'fortId')::bigint IN (SELECT id FROM forts WHERE kind = 'supply');
UPDATE scheduled_events SET status = 'done', processed_at = now(), error = 'supply points removed'
 WHERE type = 'supply_raid' AND status = 'pending';
DELETE FROM forts WHERE kind = 'supply';

-- A Keep of the old ten levels becomes the tier whose wall rings it had
-- opened (at levels 1, 4 and 7): levels 1-3 a Fort, 4-6 a Fortress, 7-10 a
-- Castle. A Keep rising stops (its walls are there already).
UPDATE forts
   SET plots = jsonb_set(plots, '{keep,level}', to_jsonb(LEAST(4, 2 + ((plots->'keep'->>'level')::int - 1) / 3)))
 WHERE plots ? 'keep';
UPDATE forts SET work = NULL WHERE work->>'plot' = 'keep';
