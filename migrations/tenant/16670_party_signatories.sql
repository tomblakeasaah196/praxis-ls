-- ============================================================================
-- TENANT DB: 16670 who may sign for a client or a lead.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0100   app_user
-- 0300   client_master
-- 0350   lead
-- 0345   quotation
-- 10781  signature_request
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- Anybody holding a link could type any name and sign. Every paper that needs a
-- signature is now signed only by somebody the company was told may sign it
-- (owner decision, 31/12/2026, SIG-23): a quotation, a transit order, a
-- delivery note, and any paper sent through Send for Signature.
--
--   party_signatory    one row per person who may sign for a client or a lead.
--                      `papers` says which kinds; empty means every paper. A
--                      storekeeper may be listed for delivery notes only.
--   signature_request.requires_signatory
--   quotation.requires_signatory
--                      this paper was sent under the rule. A paper sent before
--                      it is signed as it was: both columns start at false.
--
-- ── RULES ──────────────────────────────────────────────────────────────────
-- A signatory belongs to a client or to a lead, never to both: when a lead
-- becomes a client its rows move to the client. No unique constraint: merging
-- two clients moves the rows of one onto the other and must never fail. The
-- service keeps one row per person and address.
--
-- The existing tables gain PLAIN columns only (13791).
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- None is touched.
--
-- DOWN
-- ALTER TABLE quotation DROP COLUMN IF EXISTS requires_signatory;
-- ALTER TABLE signature_request DROP COLUMN IF EXISTS requires_signatory;
-- DROP TABLE IF EXISTS party_signatory;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 2 rows:
-- SELECT table_name, column_name FROM information_schema.columns
--  WHERE table_schema = current_schema() AND column_name = 'requires_signatory';
-- 1 row:
-- SELECT to_regclass('party_signatory');
-- ============================================================================

CREATE TABLE IF NOT EXISTS party_signatory (
  signatory_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  client_id    uuid REFERENCES client_master(client_id) ON DELETE CASCADE,
  lead_id      uuid REFERENCES lead(lead_id) ON DELETE CASCADE,
  full_name    text NOT NULL,
  role         text,
  email        text NOT NULL,
  phone        text,
  papers       text[] NOT NULL DEFAULT '{}',
  is_active    boolean NOT NULL DEFAULT true,
  added_by     uuid REFERENCES app_user(user_id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT party_signatory_of_one CHECK (num_nonnulls(client_id, lead_id) = 1),
  CONSTRAINT party_signatory_papers CHECK (papers <@ ARRAY['QUOTATION', 'TRANSIT_ORDER', 'DELIVERY_NOTE', 'OTHER']::text[])
);

CREATE INDEX IF NOT EXISTS ix_party_signatory_client ON party_signatory (client_id) WHERE client_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS ix_party_signatory_lead ON party_signatory (lead_id) WHERE lead_id IS NOT NULL;

COMMENT ON TABLE party_signatory IS
  'Who may sign for a client or a lead (16670), and which papers. The code to sign goes to this address and to no other.';
COMMENT ON COLUMN party_signatory.papers IS
  'The kinds of paper this person may sign: QUOTATION, TRANSIT_ORDER, DELIVERY_NOTE, OTHER (any other paper sent for signature). Empty: every paper.';

ALTER TABLE signature_request ADD COLUMN IF NOT EXISTS requires_signatory boolean NOT NULL DEFAULT false;
ALTER TABLE quotation ADD COLUMN IF NOT EXISTS requires_signatory boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN signature_request.requires_signatory IS
  'The other side signs with a listed signatory only (16670). false on a request made before the rule, and where there is no client or lead to list one for.';
COMMENT ON COLUMN quotation.requires_signatory IS
  'It was sent under the rule that only a listed signatory accepts it (16670). false on one sent before.';
