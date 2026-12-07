-- ============================================================================
-- PLATFORM DB — 0135 The Help Center's video library (doc/HELP_CENTER.md §7, §9)
-- ============================================================================
--
-- A help video's WORDS (chapters, cues, the screens it films) are a manifest
-- committed in doc/manual/videos/<slug>.json and shipped with the release. Its
-- FILES (the MP4, two WebVTT caption files, a poster) are uploaded once by
-- Praxis staff in the platform console and streamed to every tenant's readers
-- from private storage. These tables hold the files' side only, once for every
-- tenant: the videos are the same for all of them (decision 13).
--
-- help_video           one row per slug that has ever had a file: whether
--                      readers see it (published) and which revision they get.
-- help_video_revision  one complete, checked set of four files. A new upload of
--                      a slug is a new revision; the row before it is removed
--                      with its files once the new one is current, so a link
--                      to the slug never changes (§7.1, "replaced in place").
--                      `duration_ms` is the length the MP4 was checked against:
--                      a release that changes the manifest's length leaves it
--                      behind, and the slug reads Needs New File, hidden from
--                      readers until a matching file is uploaded.
-- help_upload          one file on its way up in 5 MB pieces (the storage
--                      driver's multipart upload). Finished, it is folded into
--                      its revision; unfinished after a day, it is aborted and
--                      removed by the worker.
--
-- Capabilities: help.read (the console's list and preview) and help.write
-- (upload, publish, unpublish, remove), granted to Root Admin and Support
-- (JBS Praxis, 07/12/2026: Support answers the tenants who watch them).

CREATE TABLE IF NOT EXISTS platform.help_video (
  slug          text PRIMARY KEY CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND char_length(slug) <= 80),
  state         text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft', 'published')),
  revision_id   uuid,
  uploaded_by   uuid REFERENCES platform.platform_user(platform_user_id) ON DELETE SET NULL,
  uploaded_at   timestamptz,
  published_by  uuid REFERENCES platform.platform_user(platform_user_id) ON DELETE SET NULL,
  published_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS platform.help_video_revision (
  revision_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug               text NOT NULL REFERENCES platform.help_video(slug) ON DELETE CASCADE,
  -- Set once all four files are in and checked; a revision without it is still being uploaded.
  complete_at        timestamptz,
  duration_ms        integer CHECK (duration_ms IS NULL OR duration_ms > 0),
  video_key          text,
  video_bytes        bigint,
  captions_en_key    text,
  captions_en_bytes  bigint,
  captions_fr_key    text,
  captions_fr_bytes  bigint,
  poster_key         text,
  poster_bytes       bigint,
  poster_type        text,
  created_by         uuid REFERENCES platform.platform_user(platform_user_id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS help_video_revision_slug_idx ON platform.help_video_revision (slug, created_at DESC);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint c
      JOIN pg_class t ON t.oid = c.conrelid
      JOIN pg_namespace n ON n.oid = t.relnamespace
     WHERE c.conname = 'help_video_revision_fk' AND n.nspname = 'platform'
  ) THEN
    ALTER TABLE platform.help_video
      ADD CONSTRAINT help_video_revision_fk FOREIGN KEY (revision_id)
      REFERENCES platform.help_video_revision(revision_id) ON DELETE SET NULL;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS platform.help_upload (
  upload_id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  revision_id   uuid NOT NULL REFERENCES platform.help_video_revision(revision_id) ON DELETE CASCADE,
  slug          text NOT NULL,
  kind          text NOT NULL CHECK (kind IN ('video', 'captions_en', 'captions_fr', 'poster')),
  storage_key   text NOT NULL,
  multipart_id  text NOT NULL,
  total_bytes   bigint NOT NULL CHECK (total_bytes > 0),
  piece_bytes   integer NOT NULL CHECK (piece_bytes > 0),
  piece_count   integer NOT NULL CHECK (piece_count > 0),
  -- {"1": "<etag>", "2": "<etag>"}: a piece sent twice keeps its last answer.
  pieces        jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_by    uuid REFERENCES platform.platform_user(platform_user_id) ON DELETE SET NULL,
  started_at    timestamptz NOT NULL DEFAULT now(),
  finished_at   timestamptz,
  UNIQUE (revision_id, kind)
);
CREATE INDEX IF NOT EXISTS help_upload_open_idx ON platform.help_upload (started_at) WHERE finished_at IS NULL;

INSERT INTO platform.platform_role_permission (role_id, capability)
SELECT r.role_id, c.capability
FROM platform.platform_role r
CROSS JOIN (VALUES ('help.read'), ('help.write')) AS c(capability)
WHERE r.code IN ('PLATFORM_ROOT_ADMIN', 'PLATFORM_SUPPORT')
ON CONFLICT DO NOTHING;

-- DOWN
-- The files stay in storage under help-videos/; remove that prefix by hand if wanted.
-- DELETE FROM platform.platform_role_permission WHERE capability IN ('help.read', 'help.write');
-- ALTER TABLE platform.help_video DROP CONSTRAINT IF EXISTS help_video_revision_fk;
-- DROP TABLE IF EXISTS platform.help_upload;
-- DROP TABLE IF EXISTS platform.help_video_revision;
-- DROP TABLE IF EXISTS platform.help_video;
