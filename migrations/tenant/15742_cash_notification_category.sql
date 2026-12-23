-- ============================================================================
-- TENANT DB: 15742 money news leaves "Approvals" (owner, 23/12/2026).
--
-- "Approvals" now emails by default (packages/shared/rules/
-- notification-email-default.js): somebody is waiting on the reader. It also
-- held the news of the costing and cash workflow ("a cash request was paid"),
-- which goes to everybody with access to the module and waits on nobody. Those
-- move to their own category, `cash`, whose email stays off until a person
-- turns it on (src/shared/notifications/categories.js).
--
-- 1. Whoever had answered for "Approvals" had answered for both, so the answer
--    is copied. Somebody who silenced it is not woken by the new category, and
--    somebody who asked for the email keeps getting it. Nobody else has a row,
--    and a missing row means the default.
-- 2. What is already in the inbox is filed where the new alerts will be, so the
--    category filter finds both.
--
-- Safe to run twice: the copy never replaces an answer given since.
-- ============================================================================

INSERT INTO notification_preference (user_id, channel, category, enabled)
SELECT user_id, channel, 'cash', enabled FROM notification_preference WHERE category = 'approvals'
ON CONFLICT (user_id, channel, category) DO NOTHING;

INSERT INTO notification_interrupt_preference (user_id, category, enabled)
SELECT user_id, 'cash', enabled FROM notification_interrupt_preference WHERE category = 'approvals'
ON CONFLICT (user_id, category) DO NOTHING;

UPDATE notification SET category = 'cash'
 WHERE category = 'approvals'
   AND (event_type_key = 'costing.approved'
        OR split_part(event_type_key, '.', 1) IN ('cash_request', 'disbursal', 'reconciliation'));

-- DOWN:
-- UPDATE notification SET category = 'approvals' WHERE category = 'cash';
-- DELETE FROM notification_preference WHERE category = 'cash';
-- DELETE FROM notification_interrupt_preference WHERE category = 'cash';
