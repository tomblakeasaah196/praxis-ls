-- ============================================================================
-- PLATFORM: 91994 The `group_calls` feature catalogue row
-- (doc/SMART_COMMS_GROUP_CALLS_ENGINEERING_GUIDE.md, G2).
--
-- Calls of up to eight colleagues. The tenant half is migration 16530, which
-- writes `feature_state('group_calls', 'off')`; without a row here the console
-- would have nothing to switch, and a projection would never mention the key
-- (tests/security/feature-catalogue-coverage.test.js, and 9135 for the story).
--
-- OFF BY DEFAULT, unlike `calls` and `call_recording`: the server side ships
-- before the screens, and an organisation is switched on by hand once its
-- people have the version that has them.
--
-- `depends_on = {calls}`: no group call without calls. Calls off takes this
-- with it in the projection. Recording is not a dependency: a group call of an
-- organisation that records nothing is a group call that is not recorded.
--
-- In EVERY plan, for the reason 9135 gives: a plan that leaves a feature out
-- writes 'off' at each projection, whatever the console said before.
-- ============================================================================

INSERT INTO platform.feature_catalogue (feature_key, module_key, name, description, default_state, depends_on) VALUES
 ('group_calls', 'MOD-64', 'Group calls',
  'Voice calls of up to 8 colleagues, started from a group conversation or by adding someone to a one-to-one call. The sound goes through the call server, so it needs one.',
  'off', '{calls}')
ON CONFLICT (feature_key) DO UPDATE SET
  module_key    = EXCLUDED.module_key,
  name          = EXCLUDED.name,
  description   = EXCLUDED.description,
  default_state = EXCLUDED.default_state,
  depends_on    = EXCLUDED.depends_on;

INSERT INTO platform.plan_feature (plan_id, feature_key, included)
SELECT p.plan_id, 'group_calls', true
  FROM platform.plan p
ON CONFLICT (plan_id, feature_key) DO UPDATE SET included = EXCLUDED.included;

-- ============================================================================
-- VERIFY
--   SELECT feature_key, default_state, depends_on
--     FROM platform.feature_catalogue
--    WHERE feature_key = 'group_calls';   -- expect 1 row, state off, {calls}
--   SELECT p.code, pf.included
--     FROM platform.plan p
--     JOIN platform.plan_feature pf ON pf.plan_id = p.plan_id
--    WHERE pf.feature_key = 'group_calls'; -- expect all plans, included true
--
-- DOWN
--   DELETE FROM platform.plan_feature WHERE feature_key = 'group_calls';
--   DELETE FROM platform.feature_catalogue WHERE feature_key = 'group_calls';
--   -- The feature_state row of each tenant stays and is inert without this one.
-- ============================================================================
