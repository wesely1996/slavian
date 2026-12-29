-- Research goals (research.json): each member's goal (a tech) and when it
-- was set, the share of their villages' production given to the research,
-- and the Svarog's Embers given to techs ahead of time (tech -> how many).
ALTER TABLE world_members ADD COLUMN research_goal text;
ALTER TABLE world_members ADD COLUMN research_goal_at timestamptz;
ALTER TABLE world_members ADD COLUMN research_share integer NOT NULL DEFAULT 0 CHECK (research_share BETWEEN 0 AND 100);
ALTER TABLE worlds ADD COLUMN research_embers jsonb NOT NULL DEFAULT '{}';
