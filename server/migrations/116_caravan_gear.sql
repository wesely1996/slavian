-- Hero gear by caravan: the items a caravan carries (out to another
-- player's hero or the Holy City's armory, or back from the armory), and
-- the armory itself, gear any player of the world may fetch.
ALTER TABLE caravans ADD COLUMN gear jsonb NOT NULL DEFAULT '[]';
ALTER TABLE vaults ADD COLUMN armory jsonb NOT NULL DEFAULT '[]';
