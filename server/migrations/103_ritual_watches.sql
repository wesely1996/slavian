-- Ritual Night in three watches (bridge.json ritualNight.watches,
-- scheduler/ritual.ts): when it was called (the group may choose its hour
-- within ritualNight.chooseHours of that), which watch it has reached
-- ('called' until dusk; NULL for a night called before the watches, fought
-- as one volley), and which watch each of its hordes belongs to.
ALTER TABLE worlds
  ADD COLUMN ritual_called_at timestamptz,
  ADD COLUMN ritual_watch text CHECK (ritual_watch IN ('called', 'dusk', 'midnight', 'dawn'));
ALTER TABLE waves ADD COLUMN watch text CHECK (watch IN ('dusk', 'midnight', 'dawn'));
