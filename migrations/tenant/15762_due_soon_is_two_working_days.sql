-- ============================================================================
-- TENANT: 15762 Due Soon is two working days; At Risk is about the work before.
--
-- A milestone was At Risk within 24 working hours of its date and Due Soon within
-- 48, so a file opened a minute ago already had up to six of its fourteen
-- milestones in orange with nothing late (owner, 23/12/2026). It is now At Risk
-- when a milestone before it is late, and Due Soon within 19 working hours, which
-- is two working days: milestone.schedule.js, DEFAULT_POLICY.
--
-- Saving anything on the scheduling policy stored all of its values, chosen or
-- not. So a stored 48 is the old default, and is dropped for the new one to
-- apply; any other number somebody typed is kept. `riskHours` means nothing now.
-- Open files say it from the next check, at 06:00 or 18:00, or at their next move.
-- ============================================================================
UPDATE setting s
   SET value = c.value, version = s.version + 1, updated_at = now()
  FROM (
    SELECT p.setting_id,
           (p.value - 'riskHours' - CASE WHEN p.value->>'dueHours' = '48' THEN 'dueHours' ELSE '' END)
           || CASE WHEN jsonb_typeof(p.value->'by_service') = 'object' THEN jsonb_build_object('by_service', COALESCE((
                SELECT jsonb_object_agg(o.service, CASE WHEN jsonb_typeof(o.policy) = 'object'
                         THEN o.policy - 'riskHours' - CASE WHEN o.policy->>'dueHours' = '48' THEN 'dueHours' ELSE '' END
                         ELSE o.policy END)
                  FROM jsonb_each(p.value->'by_service') AS o(service, policy)), '{}'::jsonb))
              ELSE '{}'::jsonb END AS value
      FROM setting p
     WHERE p.section = 'operations' AND p.key = 'milestone_policy' AND jsonb_typeof(p.value) = 'object'
  ) c
 WHERE s.setting_id = c.setting_id AND s.value IS DISTINCT FROM c.value;

-- DOWN
-- (nothing to undo: what is dropped is a default that was stored, never a choice)
