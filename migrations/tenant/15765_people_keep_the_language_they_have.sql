-- ============================================================================
-- TENANT: 15765 Whoever already uses Praxis keeps the language they have.
--
-- From here on the app opens in the company's Default Language (Corporate
-- Entities) for somebody who never pressed EN or FR; until now it opened in
-- English for everybody (owner, 24/12/2026: "anyone already using Praxis keeps
-- the language they have now"). So each person who has signed in and never
-- picked is marked with the language the app was in for them.
--
-- The mark is not a choice. It has a key of its own, because 'code' is what the
-- emails follow (shared/notifications/mail/language.js), and those were already
-- in the company's language for the same people. Pressing EN or FR writes 'code',
-- which wins over both.
--
-- Once only: a second run finds the first one's marks and adds nothing, or it
-- would put into English whoever started in the company's language since. (A
-- company nobody had signed in to yet has no marks to find. The migrator's
-- ledger is what keeps the file from running there twice.)
-- ============================================================================
INSERT INTO user_preference (user_id, section, key, value)
SELECT u.user_id, 'language', 'before', '"en"'::jsonb
  FROM app_user u
 WHERE u.last_login_at IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM user_preference p
                    WHERE p.user_id = u.user_id AND p.section = 'language' AND p.key = 'code')
   AND NOT EXISTS (SELECT 1 FROM user_preference p
                    WHERE p.section = 'language' AND p.key = 'before')
ON CONFLICT (user_id, section, key) DO NOTHING;

-- DOWN
-- DELETE FROM user_preference WHERE section = 'language' AND key = 'before';
