-- Each player's aggro with each front (horde.json aggro): front -> how much
-- of its hatred their own deeds stirred; its hordes go for them first.
ALTER TABLE world_members ADD COLUMN aggro jsonb NOT NULL DEFAULT '{}';
