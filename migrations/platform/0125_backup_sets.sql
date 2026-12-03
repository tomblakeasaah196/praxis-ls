-- ============================================================================
-- PLATFORM DB — 0125 Backup sets, the places they are copied to, and tests
-- ============================================================================
--
-- doc/OPS_PLATFORM_PLAN.md, PR 1. On 3 Dec 2026 the backups were found on the
-- same disk as the data, unencrypted, without the platform database or the
-- server settings. From here a backup is a SET: every tenant database, the
-- platform database, the server settings and the new documents, made every
-- 6 hours, encrypted, and copied to four places (this server, the ops server,
-- Cloudflare R2 and Google Drive).
--
-- `backup_run` stays: it is the per-tenant record that freshness and the
-- restore paths read, and the set writes one PG_DUMP row per tenant into it.
-- These tables add what it cannot say: which set a dump belongs to, where each
-- set has reached, and whether the latest one was proven to restore.
--
--   backup_set             one row per set (the ladder tier is fixed here)
--   backup_document_chunk  new or changed documents, copied once
--   backup_document        which documents have been copied, and in which chunk
--   backup_copy            one row per set or chunk per place
--   backup_place           the last word from each place (ops server, Drive)
--   backup_test            the weekly restore test on the ops server
--
-- Additive only: new tables, and one settings row seeded when absent.
-- ============================================================================

CREATE TABLE IF NOT EXISTS platform.backup_set (
  set_id          text PRIMARY KEY,                       -- 20261203T0100Z
  tier            text NOT NULL CHECK (tier IN ('6h','daily','monthly')),
  status          text NOT NULL DEFAULT 'RUNNING'
                    CHECK (status IN ('RUNNING','OK','PARTIAL','FAILED')),
  started_at      timestamptz NOT NULL DEFAULT now(),
  finished_at     timestamptz,
  bytes           bigint,
  -- [{ path, bytes, sha256 }] of the encrypted files, as written.
  files           jsonb NOT NULL DEFAULT '[]'::jsonb,
  databases_ok    integer NOT NULL DEFAULT 0,
  databases_failed integer NOT NULL DEFAULT 0,
  -- The public half of the key the set was encrypted to, so a restore knows
  -- which key it needs without anyone having to guess.
  key_recipient   text,
  warnings        jsonb NOT NULL DEFAULT '[]'::jsonb,
  error           text,
  -- Changed documents this set had no room for in its chunk; the next set
  -- takes them. 0 means every document on disk is in a chunk.
  documents_pending integer,
  removed_local_at timestamptz
);

CREATE INDEX IF NOT EXISTS backup_set_started_idx ON platform.backup_set (started_at DESC);

CREATE TABLE IF NOT EXISTS platform.backup_document_chunk (
  chunk_id        text PRIMARY KEY,                       -- docs-20261203T0100Z
  set_id          text NOT NULL REFERENCES platform.backup_set(set_id) ON DELETE CASCADE,
  path            text NOT NULL,                          -- documents/<chunk>.tar.age
  files           integer NOT NULL,
  source_bytes    bigint NOT NULL,
  bytes           bigint NOT NULL,
  sha256          text NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  removed_local_at timestamptz
);

CREATE TABLE IF NOT EXISTS platform.backup_document (
  storage_path    text PRIMARY KEY,
  bytes           bigint NOT NULL,
  mtime_ms        bigint NOT NULL,
  chunk_id        text NOT NULL REFERENCES platform.backup_document_chunk(chunk_id),
  copied_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS backup_document_chunk_idx ON platform.backup_document (chunk_id);

CREATE TABLE IF NOT EXISTS platform.backup_copy (
  item_id         text NOT NULL,                          -- a set_id or a chunk_id
  place           text NOT NULL CHECK (place IN ('main','ops','cloud','drive')),
  status          text NOT NULL CHECK (status IN ('OK','FAILED','REMOVED')),
  bytes           bigint,
  error           text,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, place)
);

CREATE INDEX IF NOT EXISTS backup_copy_place_idx ON platform.backup_copy (place, status, updated_at DESC);

CREATE TABLE IF NOT EXISTS platform.backup_place (
  place           text PRIMARY KEY CHECK (place IN ('main','ops','cloud','drive')),
  configured      boolean NOT NULL DEFAULT false,
  last_report_at  timestamptz,
  sets_held       integer,
  bytes_held      bigint,
  free_bytes      bigint,
  error           text,
  detail          jsonb NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS platform.backup_test (
  test_id         bigserial PRIMARY KEY,
  place           text NOT NULL DEFAULT 'ops',
  set_id          text NOT NULL,
  ok              boolean NOT NULL,
  started_at      timestamptz NOT NULL,
  finished_at     timestamptz NOT NULL,
  databases       integer NOT NULL DEFAULT 0,
  tables          integer NOT NULL DEFAULT 0,
  rows_checked    bigint NOT NULL DEFAULT 0,
  -- [{ database, table, expected, actual }] — empty when every count matched.
  mismatches      jsonb NOT NULL DEFAULT '[]'::jsonb,
  error           text,
  detail          jsonb NOT NULL DEFAULT '{}'::jsonb,
  recorded_at     timestamptz NOT NULL DEFAULT now(),
  -- A report sent twice records the test once.
  UNIQUE (place, set_id, started_at)
);

CREATE INDEX IF NOT EXISTS backup_test_recent_idx ON platform.backup_test (finished_at DESC);

-- Decision 7: alerts go to three addresses. Seeded only when nobody has set
-- the alert email yet, so an address an operator typed is never overwritten.
-- The console (Integrations → Ops alerts) edits this list.
INSERT INTO platform.platform_setting (section, key, value)
VALUES ('alerts', 'email',
        jsonb_build_object('to', 'praxisjbs@gmail.com, tomblakeasaah@gmail.com, intelligence@jbspraxis.com'))
ON CONFLICT (section, key) DO NOTHING;

-- DOWN
-- DROP TABLE IF EXISTS platform.backup_test;
-- DROP TABLE IF EXISTS platform.backup_place;
-- DROP TABLE IF EXISTS platform.backup_copy;
-- DROP TABLE IF EXISTS platform.backup_document;
-- DROP TABLE IF EXISTS platform.backup_document_chunk;
-- DROP TABLE IF EXISTS platform.backup_set;
-- (the seeded alerts.email row is left: an operator may have edited it since)
