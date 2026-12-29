-- ============================================================================
-- PLATFORM: 0159 The Company Wall Switch
-- ============================================================================
--
-- One switch per organisation that keeps the people of one of its companies out
-- of the sight of the people of another (ACC-09, doc/COMPANY_WALL.md). Off for
-- everybody, in no plan: it is turned on for one organisation at a time, from
-- its page in the console, which first says who would be on each side.

INSERT INTO platform.feature_catalogue (feature_key, module_key, name, description, default_state)
VALUES ('company_wall', NULL, 'Keep Companies Apart',
        'The people of one company cannot see the people of another in the same organisation. Whoever holds the CEO role sees both.', 'off')
ON CONFLICT (feature_key) DO UPDATE
   SET name = EXCLUDED.name, description = EXCLUDED.description, default_state = 'off';

-- DOWN
-- DELETE FROM platform.feature_catalogue WHERE feature_key = 'company_wall';
