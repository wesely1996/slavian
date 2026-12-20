-- Who gave what to the group's goals (accountId -> resources): what each
-- brought into the Holy City's vault, paid toward a shipyard or mountain
-- city, and sent to the research being gathered.
ALTER TABLE vaults ADD COLUMN donors jsonb NOT NULL DEFAULT '{}';
ALTER TABLE shipyards ADD COLUMN donors jsonb NOT NULL DEFAULT '{}';
ALTER TABLE research ADD COLUMN donors jsonb NOT NULL DEFAULT '{}';
