-- ============================================================================
-- TENANT DB: 15941 answers to support tickets leave "Mail & Messages".
--
-- Year-end review, MLB-07: Praxis answered a ticket and the person who raised
-- it was told in the app and on the phone, but not by email, and they are the
-- one waiting. The answers were filed under "Mail & Messages", which cannot
-- email by default: mail would email about itself. They get their own category,
-- `support`, whose email is on until a person turns it off (src/shared/
-- notifications/categories.js, packages/shared/rules/notification-email-default.js).
--
-- 1. Whoever had answered for "Mail & Messages" had answered for the tickets as
--    well, so the answer is copied: somebody who had turned email off stays off.
-- 2. Whoever had silenced "Mail & Messages" in the app and never touched its
--    email heard nothing about a ticket. They still do not: without this they
--    would start to be emailed by the new default.
-- 3. What is already in the inbox is filed where the new answers will be, so the
--    category filter finds both.
--
-- Safe to run twice: the copy never replaces an answer given since.
-- ============================================================================

INSERT INTO notification_preference (user_id, channel, category, enabled)
SELECT user_id, channel, 'support', enabled FROM notification_preference WHERE category = 'comms'
ON CONFLICT (user_id, channel, category) DO NOTHING;

INSERT INTO notification_preference (user_id, channel, category, enabled)
SELECT user_id, 'EMAIL', 'support', false FROM notification_preference
 WHERE category = 'comms' AND channel = 'IN_APP' AND NOT enabled
ON CONFLICT (user_id, channel, category) DO NOTHING;

INSERT INTO notification_interrupt_preference (user_id, category, enabled)
SELECT user_id, 'support', enabled FROM notification_interrupt_preference WHERE category = 'comms'
ON CONFLICT (user_id, category) DO NOTHING;

UPDATE notification SET category = 'support'
 WHERE category = 'comms' AND event_type_key = 'support.replied';

-- DOWN:
-- UPDATE notification SET category = 'comms' WHERE category = 'support';
-- DELETE FROM notification_preference WHERE category = 'support';
-- DELETE FROM notification_interrupt_preference WHERE category = 'support';
