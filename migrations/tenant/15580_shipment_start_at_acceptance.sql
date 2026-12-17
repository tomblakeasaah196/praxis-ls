-- ============================================================================
-- TENANT: 15580 the client's shipment answers at acceptance (end-to-end test
-- of 17/12/2026, row E2E-37; owner answer 12).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0683   quote_request
-- 0310   dossier (the operations file)
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- When a client accepts a quotation on its link, the page now asks three
-- optional questions that start the file: when the cargo is ready, who to
-- call at pickup, who to call at delivery (a name and a phone each). The
-- client may skip them; the file opens either way.
--
--   quote_request.shipment_start   the answers as the client gave them,
--                                  { cargo_ready_date, pickup_contact_name,
--                                  pickup_contact_phone, delivery_contact_name,
--                                  delivery_contact_phone, answered_at }. Held
--                                  here because the answers can arrive a
--                                  moment BEFORE the file opens (the win runs
--                                  from the outbox): the win copies them onto
--                                  the file, and answers that come after it
--                                  are written to the file at once.
--   dossier.cargo_ready_date       the day the client says the cargo is ready
--   dossier.pickup_contact_*       who to call where the cargo is collected
--   dossier.delivery_contact_*     who to call where it is delivered
--   quote_request.requester_language  the website's language as the visitor
--                                  read it, for their acknowledgement (E2E-16)
--   mail_send_point                site.quote.ack and quotation.accepted, the
--                                  two client emails of E2E-16
--
-- ── THE 13791 RULE ───────────────────────────────────────────────────────────
-- Both tables already exist, so they gain PLAIN columns only: no CHECK and no
-- foreign key (tests/unit/migration-constraint-ordering.test.js). The shapes
-- are held by @praxis/shared shipmentStart and the one writer,
-- quote_request.shipment-start.js.
--
-- Rerunnable: every statement is IF NOT EXISTS or a comment. Not destructive.
-- ============================================================================

ALTER TABLE quote_request ADD COLUMN IF NOT EXISTS shipment_start jsonb;
-- The language the website was read in (EN or FR), for the acknowledgement
-- the visitor is sent (E2E-16). Held by the intake, not a CHECK (13791).
ALTER TABLE quote_request ADD COLUMN IF NOT EXISTS requester_language text;

ALTER TABLE dossier ADD COLUMN IF NOT EXISTS cargo_ready_date date;
ALTER TABLE dossier ADD COLUMN IF NOT EXISTS pickup_contact_name text;
ALTER TABLE dossier ADD COLUMN IF NOT EXISTS pickup_contact_phone text;
ALTER TABLE dossier ADD COLUMN IF NOT EXISTS delivery_contact_name text;
ALTER TABLE dossier ADD COLUMN IF NOT EXISTS delivery_contact_phone text;

COMMENT ON COLUMN quote_request.shipment_start IS
  'The client''s optional answers when accepting on the quotation link (15580, E2E-37): cargo ready date, pickup and delivery contacts. Copied onto the file when it opens. Shape held by @praxis/shared shipmentStart, not a CHECK (13791).';
COMMENT ON COLUMN dossier.cargo_ready_date IS
  'The day the client says the cargo is ready (15580), from their answers at acceptance or typed by Operations.';
COMMENT ON COLUMN dossier.pickup_contact_name IS 'Who to call where the cargo is collected (15580).';
COMMENT ON COLUMN dossier.pickup_contact_phone IS 'Their phone (15580).';
COMMENT ON COLUMN dossier.delivery_contact_name IS 'Who to call where the cargo is delivered (15580).';
COMMENT ON COLUMN dossier.delivery_contact_phone IS 'Their phone (15580).';

-- The two client emails of E2E-16, routable per entity in Settings > Email
-- like every other send point.
INSERT INTO mail_send_point
  (send_point_key, module_key, group_key, label_en, label_fr, description_en, description_fr, legacy_purpose, default_catalogue_key, is_wired, sort_order)
VALUES
  ('site.quote.ack', 'MOD-20', 'SALES', 'Website request acknowledgement', 'Accusé de réception de demande',
   'The note a website visitor receives with the reference of their quotation request.',
   'Le message que reçoit un visiteur du site avec la référence de sa demande de cotation.',
   'NOTIFICATIONS', 'SALES', true, 76),
  ('quotation.accepted', 'MOD-27', 'SALES', 'Quotation acceptance confirmation', 'Confirmation d''acceptation de devis',
   'The signed quotation and the next steps, sent to the client who accepted it.',
   'Le devis signé et la suite, envoyés au client qui l''a accepté.',
   'DOCUMENTS', 'SALES', true, 152)
ON CONFLICT (send_point_key) DO NOTHING;

-- DOWN
-- DELETE FROM mail_send_point WHERE send_point_key IN ('site.quote.ack', 'quotation.accepted');
-- ALTER TABLE dossier DROP COLUMN IF EXISTS delivery_contact_phone;
-- ALTER TABLE dossier DROP COLUMN IF EXISTS delivery_contact_name;
-- ALTER TABLE dossier DROP COLUMN IF EXISTS pickup_contact_phone;
-- ALTER TABLE dossier DROP COLUMN IF EXISTS pickup_contact_name;
-- ALTER TABLE dossier DROP COLUMN IF EXISTS cargo_ready_date;
-- ALTER TABLE quote_request DROP COLUMN IF EXISTS requester_language;
-- ALTER TABLE quote_request DROP COLUMN IF EXISTS shipment_start;
