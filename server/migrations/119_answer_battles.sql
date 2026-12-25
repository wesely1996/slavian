-- A village's garrison may answer battles nearby (armies.json respond.range):
-- its fighters march out to a battle that starts within range, and come back
-- after it (or go on to another one nearby).
ALTER TABLE villages ADD COLUMN answer_battles boolean NOT NULL DEFAULT false;
