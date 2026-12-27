-- The fort's Granary is `granary` (it was `storage`), and forts build from a
-- queue (forts.json queueSlots) instead of one level at a time: the level
-- rising becomes the queue's first.
UPDATE forts
SET plots = (plots - 'storage') || jsonb_build_object('granary', jsonb_set(plots->'storage', '{kind}', '"granary"'))
WHERE plots ? 'storage';

ALTER TABLE forts ADD COLUMN queue jsonb NOT NULL DEFAULT '[]';
UPDATE forts
SET queue = jsonb_build_array(
  CASE WHEN work->>'plot' = 'storage' THEN jsonb_set(jsonb_set(work, '{plot}', '"granary"'), '{kind}', '"granary"') ELSE work END
)
WHERE work IS NOT NULL;
ALTER TABLE forts DROP COLUMN work;
