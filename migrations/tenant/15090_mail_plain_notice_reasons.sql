-- Notice reasons in plain words (Smart Comms audit M10, 09/12/2026).
--
-- A conversation filed under Notices shows WHY under its subject: "Filed as a
-- notice: <reason>". The reasons seeded in 10734 were written for the person who
-- wrote the classifier ("Marked Auto-Submitted by the sending system (RFC 3834).",
-- "Empty Return-Path — a bounce or a system notification."), with header names,
-- an RFC number and an em dash in copy a tenant reads. This rewords the seeded
-- rules and every conversation that already carries one of the old sentences,
-- because `email_thread.stream_reason` is a copy taken when the mail arrived.
--
-- Also the two sentences `thread.service.setStream` wrote when a person moved a
-- conversation ("Moved to the system stream by a person."): the screen calls the
-- two places Inbox and Notices.
--
-- Only the exact old sentences are touched, so a rule a tenant wrote or edited
-- keeps its own words. Safe to run twice: the second run matches nothing.

WITH reword(old_reason, new_reason) AS (
  VALUES
    ('Marked Auto-Submitted by the sending system (RFC 3834).',
     'The sending system marked it as automated.'),
    ('Sent with Precedence: bulk, which senders use to mark automated mail.',
     'The sender marked it as bulk mail.'),
    ('Carries a List-Unsubscribe header, so it is a mailing rather than a message.',
     'It has an unsubscribe link, so it is a mailing rather than a message.'),
    ('Asks that auto-responses be suppressed, which only automated mail does.',
     'It asks not to be answered automatically, which only automated mail does.'),
    ('A delivery-status report rather than correspondence.',
     'A delivery report rather than a message from a person.'),
    ('Empty Return-Path — a bounce or a system notification.',
     'It has no return address: a bounce or a system notice.')
)
UPDATE email_stream_rule r
   SET reason = w.new_reason
  FROM reword w
 WHERE r.is_system = true
   AND r.reason = w.old_reason;

WITH reword(old_reason, new_reason) AS (
  VALUES
    ('Marked Auto-Submitted by the sending system (RFC 3834).',
     'The sending system marked it as automated.'),
    ('Sent with Precedence: bulk, which senders use to mark automated mail.',
     'The sender marked it as bulk mail.'),
    ('Carries a List-Unsubscribe header, so it is a mailing rather than a message.',
     'It has an unsubscribe link, so it is a mailing rather than a message.'),
    ('Asks that auto-responses be suppressed, which only automated mail does.',
     'It asks not to be answered automatically, which only automated mail does.'),
    ('A delivery-status report rather than correspondence.',
     'A delivery report rather than a message from a person.'),
    ('Empty Return-Path — a bounce or a system notification.',
     'It has no return address: a bounce or a system notice.'),
    ('Moved to the main inbox by a person.', 'Moved to Inbox by a person.'),
    ('Moved to the system stream by a person.', 'Moved to Notices by a person.')
)
UPDATE email_thread t
   SET stream_reason = w.new_reason
  FROM reword w
 WHERE t.stream_reason = w.old_reason;

-- DOWN
-- The old sentences are only wording; to restore them, run the two UPDATEs above with old_reason and
-- new_reason swapped in the VALUES list.
