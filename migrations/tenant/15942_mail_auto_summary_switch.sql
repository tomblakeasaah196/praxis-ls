-- ============================================================================
-- TENANT DB: 15942 the company's switch for the automatic email summary.
--
-- Year-end review, MLB-06: a conversation of five emails or more, or a long
-- email, opens with a summary written by the AI. Some companies want it only
-- when somebody asks. The row is the switch in AI Settings (Control, AI Control),
-- next to the other AI switches; that screen can only change a row that exists.
--
-- ON by default, which is how it works today. Off, a summary is written only for
-- somebody who presses Summarise (src/modules/mail/assist/assist.service.js).
--
-- Safe to run twice: a company's own choice is never replaced.
-- ============================================================================

INSERT INTO ai_feature_flag (feature_key, display_name, description, is_enabled)
VALUES ('ai.mail_auto_summary', 'Automatic email summary',
        'Opens a long email conversation with a summary. Off, a summary is written only when somebody presses Summarise.', true)
ON CONFLICT (feature_key) DO NOTHING;

-- DOWN:
-- DELETE FROM ai_feature_flag WHERE feature_key = 'ai.mail_auto_summary';
