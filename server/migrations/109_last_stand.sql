-- Stances (data/battle.json): Hold the Line is gone. Fighting to the last
-- man is a choice of its own now, for an army and for a village's garrison,
-- beside its stance; those that held the line stand defensive to the last.
-- How far a side maneuvers is no longer chosen: it takes the best maneuver
-- it can.
ALTER TABLE armies ADD COLUMN last_stand boolean NOT NULL DEFAULT false;
ALTER TABLE villages ADD COLUMN last_stand boolean NOT NULL DEFAULT false;
UPDATE armies SET stance = 'defensive', last_stand = true WHERE stance = 'hold_the_line';
UPDATE villages SET stance = 'defensive', last_stand = true WHERE stance = 'hold_the_line';
UPDATE waves SET stance = 'defensive' WHERE stance = 'hold_the_line';
UPDATE battles SET attacker_stance = 'defensive' WHERE attacker_stance = 'hold_the_line';
ALTER TABLE armies DROP COLUMN maneuver;
ALTER TABLE villages DROP COLUMN maneuver;
