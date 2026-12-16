-- ============================================================================
-- TENANT: 15430 lateness queries read day-first, with no dashes (DIS-01).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 12746  hr_query.source (MANUAL, CLOCK_IN, RECONCILE, WEEKLY)
-- hr_sanction
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- Tenant review of 09/12/2026: lateness queries and sanctions read
-- "Weekly lateness — 2026-11-23 → 2026-11-29", an em dash, an arrow and ISO
-- dates, in text the employee reads. The builders now write
-- "Weekly lateness, 23/11/2026 to 29/11/2026"
-- (src/modules/hr/attendance/attendance.text.js). This rewords the rows the
-- old builders wrote. The owner approved rewording the existing rows on
-- 16/12/2026.
--
-- ONLY WHAT A BUILDER WROTE. A query HR typed by hand (source MANUAL) is HR's
-- own wording and is left alone. A sanction's reason is typed by HR too, so
-- only a reason that starts with the weekly query's subject is touched.
-- Status, response, answer dates, amounts: untouched.
--
-- RERUNNABLE. Every pattern matches only the old wording, so a second run
-- changes nothing.
-- ============================================================================

UPDATE hr_query
   SET subject = regexp_replace(
         regexp_replace(
           regexp_replace(subject, '^Weekly lateness(:| —| -) ', 'Weekly lateness, '),
           ' (→|->) ', ' to ', 'g'),
         ' — ', ', ', 'g'),
       body = regexp_replace(
         regexp_replace(body, ' — each of ', '. Each of ', 'g'),
         ' — ', ', ', 'g')
 WHERE source IS DISTINCT FROM 'MANUAL'
   AND (subject ~ '( — |→|->|^Weekly lateness: )' OR body ~ ' — ');

UPDATE hr_query
   SET subject = regexp_replace(subject, '(\d{4})-(\d{2})-(\d{2})', '\3/\2/\1', 'g'),
       body    = regexp_replace(body,    '(\d{4})-(\d{2})-(\d{2})', '\3/\2/\1', 'g')
 WHERE source IS DISTINCT FROM 'MANUAL'
   AND (subject ~ '\d{4}-\d{2}-\d{2}' OR body ~ '\d{4}-\d{2}-\d{2}');

UPDATE hr_sanction
   SET reason = regexp_replace(
         regexp_replace(
           regexp_replace(
             regexp_replace(reason, '^Weekly lateness(:| —| -) ', 'Weekly lateness, '),
             ' (→|->) ', ' to ', 'g'),
           ' — ', ', ', 'g'),
         '(\d{4})-(\d{2})-(\d{2})', '\3/\2/\1', 'g')
 WHERE reason ~ '^Weekly lateness'
   AND reason ~ '( — |→|->|^Weekly lateness: |\d{4}-\d{2}-\d{2})';

-- DOWN
-- Rewording is one way: the new text says the same thing day-first, and the
-- old wording is the defect. To put the ISO dates back by hand:
-- UPDATE hr_query SET subject = regexp_replace(subject, '(\d{2})/(\d{2})/(\d{4})', '\3-\2-\1', 'g'),
--                     body    = regexp_replace(body,    '(\d{2})/(\d{2})/(\d{4})', '\3-\2-\1', 'g')
--  WHERE source IS DISTINCT FROM 'MANUAL';
