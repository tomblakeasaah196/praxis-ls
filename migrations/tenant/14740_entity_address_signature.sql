-- ============================================================================
-- TENANT DB — 14740 Which addresses the email signature shows.
--
-- WHY. A company with two offices (Smart LS: Douala head office, Mannheim
-- European office) needs both on its signature, each under a label. The card
-- could only draw ONE address, the canonical row the letterhead uses.
--
-- The addresses stay where they are, on `entity_address`, so the signature
-- cannot drift from the entity's own record. What is new is a per-row marker
-- and the label the row carries on a signature, edited from Setup, Company
-- Mail, Signatures.
--
-- NOTHING CHANGES UNTIL SOMEONE TICKS A ROW. With no row marked, the card
-- shows the canonical address exactly as before, and a one-address tenant
-- never sees a label at all.
--
-- Not `is_public` (13963): that publishes a row on the website, and ticking an
-- address for the website must not quietly put it under everyone's email.
--
-- SCHEMA-DUAL, like every tenant migration: plain `ADD COLUMN IF NOT EXISTS`,
-- no constraint, because `entity_address` predates 13791 (see 13963's note).
--
-- Idempotent (safe to re-run), additive (nothing dropped).
-- ============================================================================

ALTER TABLE entity_address
  ADD COLUMN IF NOT EXISTS on_signature       boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS signature_label_en text,
  ADD COLUMN IF NOT EXISTS signature_label_fr text;

COMMENT ON COLUMN entity_address.on_signature IS
  'Shown on the email signature. When no row of the entity is marked, the signature shows the canonical address (REGISTERED, then primary) as before.';
COMMENT ON COLUMN entity_address.signature_label_en IS
  'What this address is called on a signature carrying more than one, in English (e.g. ''European Office''). Blank on the registered office reads ''Head Office''.';
COMMENT ON COLUMN entity_address.signature_label_fr IS
  'As signature_label_en, in French. Blank borrows the English label.';

-- DOWN
-- ALTER TABLE entity_address
--   DROP COLUMN IF EXISTS signature_label_fr,
--   DROP COLUMN IF EXISTS signature_label_en,
--   DROP COLUMN IF EXISTS on_signature;
