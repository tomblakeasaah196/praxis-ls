-- ============================================================================
-- TENANT DB — 14830 The contracts engine.
--
-- A contract was one markdown blob (`body_md`) written once and printed raw.
-- It is now three things, kept apart so each can change on its own:
--
--   WORDING   the clauses, with `{field}` tokens, copied onto the contract when
--             it is created (`clauses`, `acceptance`). Seeded from the standard
--             library in code, or from the tenant's own copy of it
--             (`hr_contract_template`, edited on the Contracts Configure page).
--   VALUES    what fills the tokens. While a contract is a DRAFT they are read
--             live from the employee file, the entity and the tenant defaults,
--             with anything typed on the contract itself layered on top
--             (`fields`). At ISSUE every value is frozen into `fields`
--             (`fields_frozen_at`), so a contract both parties signed never
--             changes when an address is corrected next year.
--   TEXT      `body_md`, the merged result, kept for search, the AI and the
--             signature payload. Derived, never edited directly any more.
--
-- Plus three new kinds (INTERNSHIP, CONSULTANCY, AMENDMENT), a probation that
-- can be counted in days (the contract this was seeded from said "90 days"),
-- and the link from an amendment to the contract it amends.
--
-- No CHECK and no REFERENCES on hr_contract: it predates 13791, so its new
-- columns are plain (see tests/unit/migration-constraint-ordering.test.js).
-- The kind list and the language are enforced by hr_contract.validator.js, and
-- amends_contract_id is resolved by the service, which refuses an id that is
-- not a contract of the same employee.
--
-- Idempotent: every statement is guarded.
-- ============================================================================

-- ── 1. The kinds ───────────────────────────────────────────────────────────
-- 0360's CHECK named four kinds. The list now lives in the validator (and in
-- library/index.js), the same move 14310 made for quote_request's channels:
-- a CHECK cannot be widened on this table without breaking a fresh tenant.
ALTER TABLE hr_contract DROP CONSTRAINT IF EXISTS hr_contract_kind_check;

-- ── 2. Wording and values ──────────────────────────────────────────────────
-- `clauses` is null for a contract drafted before this migration: the engine
-- then reads its `body_md` as clauses (library/index.js fromLegacy), so every
-- existing contract renders in the new layout without being retyped.
ALTER TABLE hr_contract ADD COLUMN IF NOT EXISTS clauses jsonb;
ALTER TABLE hr_contract ADD COLUMN IF NOT EXISTS acceptance text;
ALTER TABLE hr_contract ADD COLUMN IF NOT EXISTS fields jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE hr_contract ADD COLUMN IF NOT EXISTS fields_frozen_at timestamptz;
-- Which version of the wording it was drafted from: the library's, or the
-- tenant template's at the time.
ALTER TABLE hr_contract ADD COLUMN IF NOT EXISTS template_version integer;
ALTER TABLE hr_contract ADD COLUMN IF NOT EXISTS template_source text;

-- ── 3. Terms the engine needed and the table lacked ───────────────────────
-- Probation in days. `probation_months` stays, and exactly one of the two is
-- set (the service clears the other); probation_ends_on is computed from
-- whichever it is.
ALTER TABLE hr_contract ADD COLUMN IF NOT EXISTS probation_days smallint;
-- The contract an AMENDMENT amends. No foreign key (see the header); the
-- service checks it.
ALTER TABLE hr_contract ADD COLUMN IF NOT EXISTS amends_contract_id uuid;
CREATE INDEX IF NOT EXISTS ix_hr_contract_amends
  ON hr_contract (amends_contract_id) WHERE amends_contract_id IS NOT NULL;

-- ── 4. The tenant's own wording ────────────────────────────────────────────
-- One row per kind and language a tenant has changed. Absent means "use the
-- standard"; Restore Standard deletes the row. `clauses` is the whole ordered
-- list, statutory clauses included, so the order a tenant chose is kept.
CREATE TABLE IF NOT EXISTS hr_contract_template (
  template_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind        text NOT NULL,
  language    char(2) NOT NULL CHECK (language IN ('en', 'fr')),
  clauses     jsonb NOT NULL DEFAULT '[]'::jsonb,
  acceptance  text,
  version     integer NOT NULL DEFAULT 1,
  updated_by  uuid REFERENCES app_user(user_id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT hr_contract_template_kind_language UNIQUE (kind, language)
);

-- ── 5. The words the seals print ───────────────────────────────────────────
-- The company signs a contract it agreed to; the employee signs a contract
-- they have read and accept. Both are the standard French formulas, "Lu et
-- approuvé" being the one a Cameroonian employee writes by hand on paper.
INSERT INTO signature_reason (reason_code, label_en, label_fr, sort_order, kind) VALUES
  ('AGREED', 'Agreed and signed', 'Convenu et signé', 28, 'SIGN'),
  ('READ_APPROVED', 'Read and approved', 'Lu et approuvé', 29, 'SIGN')
ON CONFLICT (reason_code) DO UPDATE SET
  label_en = EXCLUDED.label_en, label_fr = EXCLUDED.label_fr,
  sort_order = EXCLUDED.sort_order;

-- ── 6. A contract carries the company seal ─────────────────────────────────
-- The same rule 14820 set for the payslip: the employer's signature on a
-- contract is a corporate act, so the company seal goes on with it and a
-- signatory who has not been given the seal is told so. Written only when the
-- tenant has not already decided for EMPLOYMENT_CONTRACT.
INSERT INTO setting (section, key, value)
VALUES ('signature_policy', 'stamp_defaults', '{}'::jsonb)
ON CONFLICT (section, key) DO NOTHING;

UPDATE setting
   SET value = value || jsonb_build_object('EMPLOYMENT_CONTRACT',
         jsonb_build_object('require_seal', true, 'name_stamp', false, 'company_seal', true))
 WHERE section = 'signature_policy' AND key = 'stamp_defaults'
   AND NOT (value ? 'EMPLOYMENT_CONTRACT');

-- ============================================================================
-- VERIFY
--   SELECT column_name FROM information_schema.columns
--    WHERE table_name = 'hr_contract'
--      AND column_name IN ('clauses','fields','fields_frozen_at','probation_days','amends_contract_id');
--     -- expect 5 rows
--   SELECT reason_code FROM signature_reason WHERE reason_code IN ('AGREED','READ_APPROVED');
--     -- expect 2 rows
--
-- DOWN
--   -- UPDATE setting SET value = value - 'EMPLOYMENT_CONTRACT'
--   --  WHERE section = 'signature_policy' AND key = 'stamp_defaults';
--   -- DELETE FROM signature_reason WHERE reason_code IN ('AGREED', 'READ_APPROVED');
--   -- DROP TABLE IF EXISTS hr_contract_template;
--   -- DROP INDEX IF EXISTS ix_hr_contract_amends;
--   -- ALTER TABLE hr_contract DROP COLUMN IF EXISTS amends_contract_id;
--   -- ALTER TABLE hr_contract DROP COLUMN IF EXISTS probation_days;
--   -- ALTER TABLE hr_contract DROP COLUMN IF EXISTS template_source;
--   -- ALTER TABLE hr_contract DROP COLUMN IF EXISTS template_version;
--   -- ALTER TABLE hr_contract DROP COLUMN IF EXISTS fields_frozen_at;
--   -- ALTER TABLE hr_contract DROP COLUMN IF EXISTS fields;
--   -- ALTER TABLE hr_contract DROP COLUMN IF EXISTS acceptance;
--   -- ALTER TABLE hr_contract DROP COLUMN IF EXISTS clauses;
--   -- The kind CHECK is not put back: rows of the new kinds would violate it.
-- ============================================================================
