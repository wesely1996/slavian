-- Generals as lesser heroes: a combat skill tree (a point a level after the
-- first) and gear from the hero's pack.
ALTER TABLE generals ADD COLUMN skills jsonb NOT NULL DEFAULT '{}';
ALTER TABLE generals ADD COLUMN skill_points integer NOT NULL DEFAULT 0;
ALTER TABLE generals ADD COLUMN gear jsonb NOT NULL DEFAULT '{}';
UPDATE generals SET skill_points = GREATEST(level - 1, 0);
