-- The Holy City's works (horde.json holyCity.works, scheduler/cityWorks.ts):
-- each work's level, and the one being built ({work, level, until}).
ALTER TABLE worlds ADD COLUMN city_works jsonb NOT NULL DEFAULT '{}';
