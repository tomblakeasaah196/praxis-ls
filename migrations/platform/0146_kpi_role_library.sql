-- ============================================================================
-- PLATFORM DB: 0146 the shared KPI role library (MOD-13 Appraisals).
--
-- Owner, 17 Dec 2026: one KPI template per ROLE. Praxis ships templates for
-- common roles (in code: src/modules/hr/appraisal/appraisal.role-library.js).
-- A role that is not among them is drafted ONCE by Praxis AI from the role
-- name alone, stored here, and every company with a role of that name reuses
-- it with no new AI cost.
--
-- WHAT IS STORED: the role name and the KPI lines the model proposed, nothing
-- else. The prompt is given the role name only, never a company's name,
-- people, figures or description, so a row here holds nothing that belongs to
-- the company whose round first asked for it. A company's own edits live in its
-- own kpi_template and never come back here.
--
-- `role_key` is the role name folded for matching (lower case, no accents,
-- single spaces): "Operations  officer" and "Operations Officer" are one role.
--
-- Idempotent: safe to re-run.
-- ============================================================================

CREATE TABLE IF NOT EXISTS platform.kpi_role_library (
  role_key     text PRIMARY KEY,
  role_name    text NOT NULL,
  lines        jsonb NOT NULL,
  origin       text NOT NULL DEFAULT 'ai',
  ai_provider  text,
  created_at   timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE platform.kpi_role_library IS
  'KPI lines per role name, drafted once by Praxis AI from the role name alone and shared by every tenant (0146). Holds no tenant data.';

-- ============================================================================
-- VERIFY
--   SELECT role_name, origin, jsonb_array_length(lines) FROM platform.kpi_role_library ORDER BY 1;
--
-- DOWN
--   DROP TABLE IF EXISTS platform.kpi_role_library;
--   Dropping it only means the next round drafts those roles again.
-- ============================================================================
