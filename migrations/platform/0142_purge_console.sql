-- ============================================================================
-- PLATFORM DB — 0142 Purge console (PRG-01 to PRG-04)
-- ============================================================================
--
-- God Mode leaves the tenant app (Q3). Permanent deletion of a tenant's LIVE
-- records is done by Praxis from the platform console, on the tenant CEO's
-- written yes (doc/CONFIGURE_REVIEW_ENGINEERING_GUIDE.md §3.5).
--
-- purge_request  one purge from the moment it is asked for. It holds the plan
--                exactly as it was shown (the impact tree) and its hash, so
--                what runs is what the CEO approved: a plan that changed since
--                is refused and has to be asked for again.
--                  awaiting_ceo  the CEO was emailed an Approve link
--                  approved      by the link, or by an attached document
--                  declined      the CEO said no on the link
--                  executed      it ran; `result` says what it removed
--                  cancelled     withdrawn by Praxis before it ran
--                  expired       the link ran out (72 hours) unanswered
--                  failed        it ran and the database refused; nothing was
--                                removed (one transaction)
-- purge_code     the 6-digit code emailed to the Praxis admin who runs the
--                purge, single use, 10 minutes, 5 tries. Only its hash is kept.
-- purge_log      the permanent copy of every purge, beside the tenant's own
--                purge_log, so restoring a tenant from a backup cannot remove
--                the record that a purge happened. Insert only.
--
-- Capabilities: purge.read (the requests and the log) and purge.run (preview,
-- ask, run). Root Admin only by default (Q24 answered 10/12/2026: a new
-- capability, held by Root Admin unless granted).

CREATE TABLE IF NOT EXISTS platform.purge_request (
  purge_id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ref                  text NOT NULL UNIQUE,
  tenant_id            uuid NOT NULL REFERENCES platform.tenant(tenant_id),
  env                  text NOT NULL DEFAULT 'live' CHECK (env = 'live'),
  kind                 text NOT NULL DEFAULT 'record' CHECK (kind IN ('record', 'person')),
  root_type            text NOT NULL,
  root_id              uuid NOT NULL,
  root_label           text NOT NULL,
  selection            jsonb NOT NULL DEFAULT '{}'::jsonb,  -- what was ticked and unticked
  plan                 jsonb NOT NULL,
  plan_hash            text NOT NULL,
  reason               text NOT NULL,
  status               text NOT NULL DEFAULT 'awaiting_ceo'
                         CHECK (status IN ('awaiting_ceo', 'approved', 'declined', 'executed', 'cancelled', 'expired', 'failed')),
  requested_by         uuid REFERENCES platform.platform_user(platform_user_id) ON DELETE SET NULL,
  requested_by_name    text NOT NULL,
  requested_by_email   text NOT NULL,
  ceo_user_id          uuid,
  ceo_name             text,
  ceo_email            text,
  approval_token_hash  text UNIQUE,
  approval_expires_at  timestamptz,
  approval_sent_at     timestamptz,
  approved_via         text CHECK (approved_via IN ('link', 'document')),
  approved_at          timestamptz,
  approved_ip          inet,
  approved_by_name     text,
  approval_doc_key     text,
  approval_doc_name    text,
  approval_doc_sha256  text,
  declined_at          timestamptz,
  decline_note         text,
  executed_at          timestamptz,
  executed_by          uuid REFERENCES platform.platform_user(platform_user_id) ON DELETE SET NULL,
  result               jsonb,
  failure              text,
  quarantine_prefix    text,
  quarantine_until     timestamptz,
  quarantine_cleared_at timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purge_request_tenant_idx ON platform.purge_request (tenant_id, created_at DESC);
CREATE INDEX IF NOT EXISTS purge_request_open_idx ON platform.purge_request (status) WHERE status IN ('awaiting_ceo', 'approved');
CREATE INDEX IF NOT EXISTS purge_request_quarantine_idx ON platform.purge_request (quarantine_until)
  WHERE quarantine_until IS NOT NULL AND quarantine_cleared_at IS NULL;

CREATE TABLE IF NOT EXISTS platform.purge_code (
  code_id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purge_id          uuid NOT NULL REFERENCES platform.purge_request(purge_id) ON DELETE CASCADE,
  platform_user_id  uuid NOT NULL REFERENCES platform.platform_user(platform_user_id) ON DELETE CASCADE,
  code_hash         text NOT NULL,
  expires_at        timestamptz NOT NULL,
  attempts          integer NOT NULL DEFAULT 0,
  used_at           timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purge_code_open_idx ON platform.purge_code (purge_id, platform_user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS platform.purge_log (
  log_id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  purge_id         uuid NOT NULL UNIQUE,
  ref              text NOT NULL,
  tenant_id        uuid NOT NULL,
  tenant_slug      text NOT NULL,
  env              text NOT NULL,
  kind             text NOT NULL,
  root_type        text NOT NULL,
  root_id          uuid NOT NULL,
  root_label       text NOT NULL,
  reason           text NOT NULL,
  actor_id         uuid,
  actor_name       text NOT NULL,
  actor_email      text NOT NULL,
  actor_ip         inet,
  approval         jsonb NOT NULL,
  counts           jsonb NOT NULL DEFAULT '{}'::jsonb,
  numbers          jsonb NOT NULL DEFAULT '[]'::jsonb,
  journal          jsonb NOT NULL DEFAULT '[]'::jsonb,
  files            jsonb NOT NULL DEFAULT '[]'::jsonb,
  unlinked         jsonb NOT NULL DEFAULT '[]'::jsonb,
  snapshot         jsonb NOT NULL,
  snapshot_sha256  text NOT NULL,
  created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS purge_log_tenant_idx ON platform.purge_log (tenant_id, created_at DESC);

CREATE OR REPLACE TRIGGER trg_purge_log_ro
  BEFORE UPDATE OR DELETE ON platform.purge_log
  FOR EACH ROW EXECUTE FUNCTION platform.forbid_mutation();

INSERT INTO platform.platform_role_permission (role_id, capability)
SELECT r.role_id, c.capability
FROM platform.platform_role r
CROSS JOIN (VALUES ('purge.read'), ('purge.run')) AS c(capability)
WHERE r.code = 'PLATFORM_ROOT_ADMIN'
ON CONFLICT DO NOTHING;

-- DOWN
-- DELETE FROM platform.platform_role_permission WHERE capability IN ('purge.read', 'purge.run');
-- DROP TABLE IF EXISTS platform.purge_code;
-- DROP TABLE IF EXISTS platform.purge_request;
-- platform.purge_log is append-only: drop its trigger first, and keep a copy.
-- DROP TABLE IF EXISTS platform.purge_log;
