-- ============================================================================
-- TENANT DB: 15926 what proves a client accepted a quotation (QUO-8).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0345  quotation
-- 0340  document_vault
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- Record Acceptance opens an operations file and cannot be undone, and kept
-- nothing of how the client said yes. It now asks: by email, by a copy signed
-- by hand, or by their own purchase order, and keeps the proof.
--
--   acceptance_how           EMAIL, SIGNED_COPY or PURCHASE_ORDER. NULL when it
--                            was accepted online, or before this was asked.
--   acceptance_document_id   the proof: the scan, or the printed email.
--   acceptance_order_number  the number of the client's order.
--   acceptance_email         which email it was: subject, sender and day. Mail
--                            lives in the LIVE schema, so it is no foreign key.
--
-- No CHECK and no foreign key on this older table: 13791 would copy them and stop
-- a new company from being set up. The app allows only the three ways, and checks
-- that the proof exists, before it writes them.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- Columns are added, empty. No quotation is changed. Rerunnable.
--
-- DOWN (manual):
--   DROP INDEX IF EXISTS ix_quotation_acceptance_document;
--   ALTER TABLE quotation
--     DROP COLUMN IF EXISTS acceptance_how,
--     DROP COLUMN IF EXISTS acceptance_document_id,
--     DROP COLUMN IF EXISTS acceptance_order_number,
--     DROP COLUMN IF EXISTS acceptance_email;
-- ============================================================================

ALTER TABLE quotation
  ADD COLUMN IF NOT EXISTS acceptance_how text,
  ADD COLUMN IF NOT EXISTS acceptance_document_id uuid,
  ADD COLUMN IF NOT EXISTS acceptance_order_number text,
  ADD COLUMN IF NOT EXISTS acceptance_email jsonb;

CREATE INDEX IF NOT EXISTS ix_quotation_acceptance_document
  ON quotation (acceptance_document_id) WHERE acceptance_document_id IS NOT NULL;
