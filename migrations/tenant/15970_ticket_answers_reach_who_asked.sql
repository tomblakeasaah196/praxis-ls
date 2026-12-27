-- ============================================================================
-- TENANT DB: 15970 an answer to a support ticket reaches the person who asked.
--
-- Meeting of 26/12/2026 (SUP-1): Praxis answered a ticket and the person who
-- opened it got no bell, no push and no email. 15941 had given ticket answers
-- their own kind, `support`, and copied each person's answers for "Mail & Messages"
-- to it. Two of those copies silence a ticket that nobody chose to silence:
--
--   1. EMAIL. Until 23/12/2026 saving the Preferences page stored every box of it,
--      so a person who had once ticked any box has "no email" stored for Mail &
--      Messages: the default of that kind, not their choice. Copied, it kept the
--      ticket's email off.
--   2. THE BELL. Whoever silenced Mail & Messages, which can ring all day, got no
--      bell and no push for the one answer they were waiting for.
--
-- The copied refusals go, so the kind starts at its own defaults: bell, push and
-- email. Whoever does not want them turns off Support Tickets in Preferences.
--
-- Only the copies: 15941 wrote them all in one instant, the first of this kind in
-- the table, and an answer given since carries its own later time. Copies that say
-- yes stay, so the instant can still be read if this runs again.
--
-- DESTRUCTIVE: forgets the "no" that 15941 copied from Mail & Messages. The answers
-- themselves, for Mail & Messages, are not touched.
-- ============================================================================

DELETE FROM notification_preference p
 WHERE p.category = 'support'
   AND NOT p.enabled
   AND p.updated_at = (SELECT min(f.updated_at) FROM notification_preference f WHERE f.category = 'support')
   AND EXISTS (SELECT 1 FROM notification_preference c WHERE c.user_id = p.user_id AND c.category = 'comms' AND NOT c.enabled);

-- DOWN: copy the refusals again, as 15941 did.
-- INSERT INTO notification_preference (user_id, channel, category, enabled)
-- SELECT user_id, channel, 'support', false FROM notification_preference WHERE category = 'comms' AND NOT enabled
-- ON CONFLICT (user_id, channel, category) DO NOTHING;
-- INSERT INTO notification_preference (user_id, channel, category, enabled)
-- SELECT user_id, 'EMAIL', 'support', false FROM notification_preference WHERE category = 'comms' AND channel = 'IN_APP' AND NOT enabled
-- ON CONFLICT (user_id, channel, category) DO NOTHING;
