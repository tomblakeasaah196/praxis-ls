-- ============================================================================
-- TENANT DB — 15220 Deliverability leaves the tenant (SET-04).
--
-- Owner decision of 10/12/2026: "Move Deliverability to the Praxis admin
-- console as a monitor for all tenants", and "Praxis only; the tenant no longer
-- receives any deliverability alert or notification". The tenant screen, its
-- /mail/deliverability API and its AI tools went in the same change, and the
-- service no longer emits `deliverability.regressed` or notifies the CEOs. A
-- PASS to FAIL transition is now a notice in Praxis's morning summary, and the
-- console's Email Deliverability page reads this tenant's rows.
--
-- WHAT GOES
--
--   event_type 'deliverability.regressed'   10768's row. Nothing raises it any
--                                           more, and the workflow designer and
--                                           the notification settings offer
--                                           every event_type row, so a tenant
--                                           could bind a workflow to an event
--                                           that never fires. A workflow bound
--                                           to it cascades (0120); event_log and
--                                           notification rows carry the key
--                                           without a foreign key and stay as
--                                           history.
--   feature_state 'mail.deliverability'     10730's row. The flag gated the
--                                           tenant routes and nothing else; the
--                                           platform catalogue row goes in
--                                           platform seed 9195.
--
-- WHAT IS SWITCHED OFF, NOT DELETED
--
--   ai_action_catalogue rows for the three deliverability reads. Their manifest
--   is gone, so the assistant would be offered tools nobody can run.
--   ai_action_run references the catalogue without a cascade, so the rows are
--   disabled (ai_enabled = false) rather than deleted, and any past run keeps
--   its key.
--
-- WHAT STAYS
--
--   domain_health_check and every row in it (10767). It is the data the console
--   reads, and the daily job keeps writing it.
--
-- A tenant migration, not a seed: 10730 and 10768 are migrations, so on a fresh
-- database they have already run when this does.
-- ============================================================================

-- DESTRUCTIVE: nothing raises deliverability.regressed any more (SET-04); event_log and notification rows keep the key as history
DELETE FROM event_type WHERE key = 'deliverability.regressed';

-- DESTRUCTIVE: the flag gated only the tenant deliverability routes, which are removed (SET-04)
DELETE FROM feature_state WHERE feature_key = 'mail.deliverability';

UPDATE ai_action_catalogue
   SET ai_enabled = false
 WHERE action_key IN ('deliverability_dashboard', 'deliverability_history', 'check_delivery_route')
   AND ai_enabled;

-- DOWN
-- IRREVERSIBLE: the tenant deliverability surface was removed by decision
-- (SET-04). To restore the rows after restoring that code, re-run 10768's
-- deliverability.regressed row and 10730's mail.deliverability row, and let the
-- AI action sync re-enable the manifest's reads.
