-- Unlocks (research.json, sim/unlocks.ts): building levels past 6 and
-- third-tier troops wait for research, the elite troops for an enemy
-- stronghold sacked (when the group's elites were unlocked). Runs already
-- under way when this came keep everything unlocked.
ALTER TABLE worlds
  ADD COLUMN elites_unlocked_at timestamptz,
  ADD COLUMN legacy_unlocks boolean NOT NULL DEFAULT false;
UPDATE worlds SET legacy_unlocks = true WHERE status = 'running';
