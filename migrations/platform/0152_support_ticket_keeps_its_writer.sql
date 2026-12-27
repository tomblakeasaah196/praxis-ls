-- ============================================================================
-- PLATFORM DB — 0152 A support ticket keeps who wrote it, not only their address
-- ============================================================================
--
-- A ticket and the company's replies on it named their writer by sign-in address
-- alone. On 25/12/2026 somebody's address was changed; the next answer from Praxis
-- looked for the old one, found nobody, and told nobody (SUP-1).
--
-- The account does not change with the address, so both keep it from now on. It is
-- the writer's `app_user.user_id` in the company's own LIVE database: another
-- database, so there is no foreign key to it. The address stays beside it, for the
-- console to show and for whoever wrote before this.
--
-- NOTHING IS FILLED IN HERE. The platform cannot read a company's people from a
-- migration, and does not need to: for a row without an account the answer looks
-- the address up, today's first, then the one the company's activity log says the
-- person had before (support.service `writersOf`).

ALTER TABLE platform.support_ticket       ADD COLUMN IF NOT EXISTS raised_by_user_id uuid;
ALTER TABLE platform.support_ticket_reply ADD COLUMN IF NOT EXISTS author_user_id    uuid;

COMMENT ON COLUMN platform.support_ticket.raised_by_user_id IS
  'Who raised it: app_user.user_id in the company''s LIVE database (0152). Null on a ticket raised before.';
COMMENT ON COLUMN platform.support_ticket_reply.author_user_id IS
  'Who of the company wrote it: app_user.user_id in their LIVE database (0152). Null for Praxis''s answers and for a reply written before.';

-- DOWN
-- ALTER TABLE platform.support_ticket_reply DROP COLUMN IF EXISTS author_user_id;
-- ALTER TABLE platform.support_ticket       DROP COLUMN IF EXISTS raised_by_user_id;
