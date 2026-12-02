-- The later getting-started chains (data/onboarding.json chains): runs
-- already under way when they came have them done and claimed, so nobody is
-- asked to do what they did long ago.
UPDATE world_members m
SET onboarding = m.onboarding || steps.done,
    onboarding_claimed = m.onboarding_claimed || steps.done || jsonb_build_object('finale:defence', to_jsonb(now()), 'finale:growth', to_jsonb(now()))
FROM worlds w,
  (SELECT jsonb_object_agg(id, to_jsonb(now())) AS done
   FROM unnest(ARRAY['walls', 'scout_horde', 'defend', 'hold', 'fortify', 'second_village', 'unlock', 'raid', 'bridge', 'forge']) AS id) AS steps
WHERE w.id = m.world_id AND w.status = 'running';
