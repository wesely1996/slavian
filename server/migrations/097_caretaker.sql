-- The caretaker (data/orders.json caretaker): a player who hasn't opened the
-- world for a while has their villages run for them (scheduler/caretaker.ts).
ALTER TABLE world_members
  ADD COLUMN last_seen_at timestamptz,
  ADD COLUMN caretaker_since timestamptz,
  ADD COLUMN caretaker_log jsonb NOT NULL DEFAULT '{}'::jsonb;
