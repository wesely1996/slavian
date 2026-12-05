-- Queues (smithing.json queueMax, research.json queueMax). The Blacksmith's
-- improvements waiting behind the one being forged, each paid when queued:
-- [{ unit, line, level, villageId, cost }].
ALTER TABLE world_members ADD COLUMN smith_queue jsonb NOT NULL DEFAULT '[]';

-- The group's techs waiting behind the one under way, in order, each paid
-- in full when queued (resources from the village, embers from the queuer).
CREATE TABLE research_queue (
  id bigserial PRIMARY KEY,
  world_id bigint NOT NULL REFERENCES worlds(id) ON DELETE CASCADE,
  account_id bigint NOT NULL,
  village_id bigint,
  tech text NOT NULL,
  cost jsonb NOT NULL,
  embers integer NOT NULL DEFAULT 0,
  queued_at timestamptz NOT NULL
);
CREATE INDEX research_queue_world ON research_queue (world_id, id);
