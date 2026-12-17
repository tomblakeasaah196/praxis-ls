-- ============================================================================
-- TENANT: 15610 a request carries its packages, volume and containers
-- (end-to-end test of 17/12/2026, rows E2E-17 and E2E-18).
--
-- ── DEPENDENCIES ─────────────────────────────────────────────────────────────
-- 0683   quote_request
-- 15510  quote_request.file_details (the service form's fields, kept as is)
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- A sea freight request had no containers (count, 20' or 40', DC or HC) and
-- no package count, so Suggest Charges could not fill per-container
-- quantities and eleven lines were typed by hand. The request now carries:
--
--   package_count   how many packages, as the staff request form asks
--   volume_cbm      the volume in m³
--   containers      the equipment asked for, one entry per container TYPE:
--                   [{ "container_type_ref_id": uuid, "qty": int }], the
--                   type a dictionary_ref of kind CONTAINER_TYPE, the same
--                   registry the file's container lines and the rate cards
--                   use. Suggest Charges reads it as it reads a file's
--                   containers (costing.repo.containerTypesOnRequest).
--
-- Request Costing pre-fills the file form's Package count and Volume from the
-- first two, so they are typed once.
--
-- ── THE 13791 RULE ───────────────────────────────────────────────────────────
-- quote_request already exists, so it gains PLAIN columns only: no CHECK and
-- no foreign key (tests/unit/migration-constraint-ordering.test.js). The shape
-- of `containers` is held by @praxis/shared quoteRequest (staffFields) and the
-- request service, the only writers.
--
-- Rerunnable: every statement is IF NOT EXISTS or a comment.
-- ============================================================================

ALTER TABLE quote_request ADD COLUMN IF NOT EXISTS package_count integer;
ALTER TABLE quote_request ADD COLUMN IF NOT EXISTS volume_cbm numeric(18,4);
ALTER TABLE quote_request ADD COLUMN IF NOT EXISTS containers jsonb NOT NULL DEFAULT '[]'::jsonb;

COMMENT ON COLUMN quote_request.package_count IS
  'How many packages the request is for (15610). Pre-fills the file form''s Package count on Request Costing. Held to a whole number of zero or more by @praxis/shared quoteRequest, not a CHECK (13791).';
COMMENT ON COLUMN quote_request.volume_cbm IS
  'The cargo volume in m³ (15610). Pre-fills the file form''s Volume on Request Costing; Suggest Charges reads it for per-m³ and chargeable-weight lines.';
COMMENT ON COLUMN quote_request.containers IS
  'The equipment asked for (15610): [{container_type_ref_id, qty}], one entry per CONTAINER_TYPE dictionary_ref. Suggest Charges fills per-container quantities from it, as from a file''s container lines. Validated by @praxis/shared quoteRequest, not a CHECK (13791).';

-- DOWN
-- ALTER TABLE quote_request DROP COLUMN IF EXISTS containers;
-- ALTER TABLE quote_request DROP COLUMN IF EXISTS volume_cbm;
-- ALTER TABLE quote_request DROP COLUMN IF EXISTS package_count;
