-- Horde blessings come from each front's own powers, never the Slavic
-- gods (difficulty.json hordeBlessings): the blessings hordes drew before
-- become their front's own of the same kind (attack, defense, nerve, loot).
UPDATE waves SET blessings = ARRAY(
  SELECT CASE
    WHEN front = 'north' THEN CASE b WHEN 'perun' THEN 'viy' WHEN 'morana' THEN 'koschei' WHEN 'veles' THEN 'likho' ELSE b END
    WHEN front = 'east' THEN CASE b WHEN 'perun' THEN 'tengri' WHEN 'morana' THEN 'umay' WHEN 'chernobog' THEN 'erlik' WHEN 'veles' THEN 'boru' ELSE b END
    ELSE CASE b WHEN 'perun' THEN 'throne_wrath' WHEN 'morana' THEN 'relics' WHEN 'chernobog' THEN 'martyrs' WHEN 'veles' THEN 'tithe' ELSE b END
  END
  FROM unnest(blessings) WITH ORDINALITY AS t(b, n) ORDER BY n
)
WHERE cardinality(blessings) > 0;
