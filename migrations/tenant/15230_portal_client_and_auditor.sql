-- ============================================================================
-- TENANT DB — 15230 Two portals: Client and Auditor (SET-19, 10/12/2026).
--
-- The owner's decision: "Lets keep the Portal access. limit to client and
-- auditor." The Investor portal goes, and the auditor portal shows the full
-- Audit Log, read-only. The auditor data room (10704) goes with it: an
-- auditor's questions to staff will travel in Smart Comms instead.
--
--   portal_access (INVESTOR)  any investor grant. LIVE held none on 10/12/2026.
--   portal_access CHECK       0340's CHECK still allowed INVESTOR. It is
--                             DROPPED, not replaced: no constraint may be added
--                             to an existing table above 13791 (see
--                             tests/unit/migration-constraint-ordering.test.js).
--                             The rule is now portal.service PORTALS
--                             (CLIENT, AUDITOR) and portal.validator.
--   auditor_data_room(_doc)   the data room's requests and the documents staff
--                             attached. The documents themselves stay in the
--                             vault: only the links go.
--   feature_state             the tenant half of the `portal.investor` switch.
--                             The platform half is platform seed 9196.
-- ============================================================================

-- DESTRUCTIVE: the Investor portal was removed by owner decision (SET-19); no LIVE grant existed
DELETE FROM portal_access WHERE portal = 'INVESTOR';

ALTER TABLE portal_access DROP CONSTRAINT IF EXISTS portal_access_portal_check;

-- DESTRUCTIVE: the auditor data room was removed by owner decision (SET-19); its documents stay in the vault
DROP TABLE IF EXISTS auditor_data_room_doc;

-- DESTRUCTIVE: the auditor data room was removed by owner decision (SET-19)
DROP TABLE IF EXISTS auditor_data_room;

-- DESTRUCTIVE: the portal.investor switch is gone with the Investor portal (SET-19)
DELETE FROM feature_state WHERE feature_key = 'portal.investor';

-- DOWN
-- IRREVERSIBLE: the Investor portal and the auditor data room were removed by
-- owner decision (SET-19). To restore the tables, re-run 10704; the CHECK
-- would come back only through a new table, by the 13791 rule above.
