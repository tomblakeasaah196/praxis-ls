-- ============================================================================
-- TENANT DB: 15800 a conversation keeps its history, and can be certified.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0100   forbid_mutation()
-- 0340   comms_group, comms_message
-- 0430   comms_message.edited_at / deleted_at, comms_attachment
-- 13794  comms_media, comms_attachment.attachment_kind
-- 14170  client_message_attachment
-- 15240  comms_message.sender_portal_access_id
-- 15780  comms_message.auto, comms_attachment.task_id
-- pgcrypto (public) for digest(), as 0499 uses it
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- Owner request, 24/12/2026: print a conversation, between employees or with a
-- client, as a certified PDF that can be used as evidence. Two things were
-- missing for that to be true rather than decorative.
--
-- 1. Nothing kept what a message said before it was edited, and deleting one
--    wiped its words for good. So the system could say what the thread shows
--    today and nothing about whether it always said that. comms_history keeps
--    every message as it was sent, every edit, every deletion and every file,
--    insert only.
--
--    IT IS WRITTEN BY TRIGGERS, not by the services, because what it exists to
--    catch includes a change made around the services. A body rewritten by hand
--    in SQL leaves an ALTERED row, a message row removed leaves a REMOVED one,
--    and a certificate is refused for a period that holds either
--    (src/modules/smartcomm/smartcomm.certificate.service.js).
--
--    Each row carries the hash of the row before it in the same conversation,
--    so a row taken out by somebody who switched the triggers off breaks the
--    row after it. NO LOCK is taken to chain: a forward writes to several
--    conversations in one transaction, and a lock per conversation would let
--    two forwards deadlock and a message be lost for the sake of its history.
--    Two messages committed in the same instant may therefore name the same
--    row before them. The check allows that; it does not allow a row naming
--    one that is not there.
--
-- 2. There was no record of what had been certified. comms_certificate is one
--    row per PDF: the period, the fingerprints of the content and of the file,
--    the code its QR carries. Insert only as well.
--
-- ── WHAT IT CANNOT DO ──────────────────────────────────────────────────────
-- Messages sent before this file runs are recorded as they stand on the day it
-- runs (kind BASELINE). An edit or a deletion made before then left no trace
-- anywhere, so there is nothing to recover, and the PDF says so.
--
-- ── NO FOREIGN KEYS, ON PURPOSE ────────────────────────────────────────────
-- History has to outlive the row it is about, and a purge (15110) refuses when
-- an append-only row points into what it removes. Both tables name records by
-- id only. A purge therefore leaves the history in place, as it leaves its own
-- snapshot in purge_log.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- comms_media, an existing table, gains one PLAIN column. The two new tables
-- carry their own constraints.
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 0 rows (every message has a history):
--   SELECT m.message_id FROM comms_message m WHERE NOT EXISTS
--     (SELECT 1 FROM comms_history h WHERE h.message_id = m.message_id);
-- 0 rows (no broken link):
--   SELECT history_id FROM comms_history h
--    WHERE row_hash <> comms_history_hash(h.surface, h.conversation_key,
--            h.message_id, h.kind, h.body, h.happened_at, h.detail, h.prev_hash);
-- ============================================================================

-- ── The fingerprint of a chat photo, video or voice note, taken at upload ────
-- NULL on media stored before this file: the certificate says so.
ALTER TABLE comms_media ADD COLUMN IF NOT EXISTS content_hash text;
COMMENT ON COLUMN comms_media.content_hash IS
  'SHA-256 of the stored bytes, taken when the file was uploaded (15800). NULL on media uploaded before that.';

-- ── The locked history ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS comms_history (
  history_id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  surface           text NOT NULL CHECK (surface IN ('CHAT', 'CLIENT')),
  -- CHAT: the group id. CLIENT: '<client_id>:<dossier_id>', or '<client_id>:general'.
  conversation_key  text NOT NULL,
  message_id        uuid NOT NULL,
  kind              text NOT NULL CHECK (kind IN (
                      'BASELINE',      -- as it stood the day this table was created
                      'SENT', 'EDITED', 'DELETED',
                      'FILE_ADDED',
                      'ALTERED',       -- changed by something other than an edit or a deletion
                      'REMOVED',       -- the message row itself was deleted
                      'FILE_REMOVED')),
  body              text,
  happened_at       timestamptz NOT NULL,
  detail            jsonb NOT NULL DEFAULT '{}'::jsonb,
  prev_hash         text,
  row_hash          text NOT NULL,
  recorded_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_comms_history_conversation
  ON comms_history (surface, conversation_key, history_id DESC);
CREATE INDEX IF NOT EXISTS ix_comms_history_message
  ON comms_history (message_id, history_id);
CREATE INDEX IF NOT EXISTS ix_comms_history_hash
  ON comms_history (row_hash);

COMMENT ON TABLE comms_history IS
  'Every chat and client message as sent, edited and deleted, with its files (15800). Insert only, written by triggers, each row chained to the one before it in the same conversation.';

-- What a row's fingerprint covers. One definition, read by the trigger that
-- writes it and by the check a certificate runs. The time is written out in
-- UTC: `::text` would follow the session's time zone and hash the same instant
-- two ways.
CREATE OR REPLACE FUNCTION comms_history_hash(
  p_surface text, p_conversation text, p_message uuid, p_kind text,
  p_body text, p_at timestamptz, p_detail jsonb, p_prev text
) RETURNS text
LANGUAGE sql STABLE AS $$
  SELECT encode(digest(convert_to(jsonb_build_array(
           p_surface, p_conversation, p_message, p_kind, p_body,
           to_char(p_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
           p_detail, p_prev)::text, 'UTF8'), 'sha256'), 'hex')
$$;

CREATE OR REPLACE FUNCTION comms_history_chain() RETURNS trigger AS $$
BEGIN
  SELECT h.row_hash INTO NEW.prev_hash
    FROM comms_history h
   WHERE h.surface = NEW.surface AND h.conversation_key = NEW.conversation_key
   ORDER BY h.history_id DESC
   LIMIT 1;
  NEW.row_hash := comms_history_hash(NEW.surface, NEW.conversation_key, NEW.message_id,
    NEW.kind, NEW.body, NEW.happened_at, NEW.detail, NEW.prev_hash);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE TRIGGER trg_comms_history_chain BEFORE INSERT ON comms_history
  FOR EACH ROW EXECUTE FUNCTION comms_history_chain();
CREATE OR REPLACE TRIGGER trg_comms_history_ro BEFORE UPDATE OR DELETE ON comms_history
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- The one writer. The key is an identity, so the conflict target never has a
-- conflict: it is there because check-migration-idempotency asks every INSERT
-- for one. Anything else that goes wrong still raises, and the message with it.
CREATE OR REPLACE FUNCTION comms_history_add(
  p_surface text, p_conversation text, p_message uuid, p_kind text,
  p_body text, p_at timestamptz, p_detail jsonb
) RETURNS void
LANGUAGE sql VOLATILE AS $$
  INSERT INTO comms_history (surface, conversation_key, message_id, kind, body, happened_at, detail)
  VALUES (p_surface, p_conversation, p_message, p_kind, p_body, p_at, p_detail)
  ON CONFLICT (history_id) DO NOTHING
$$;

CREATE OR REPLACE FUNCTION client_conversation_key(p_client uuid, p_dossier uuid) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT p_client::text || ':' || COALESCE(p_dossier::text, 'general')
$$;

-- ── What the history says about one message: who and in answer to what ──────
-- `auto` is a message the app wrote in that person's name (15780), as text so
-- it compares whole: a certificate says which words nobody typed.
CREATE OR REPLACE FUNCTION comms_message_facts(m comms_message) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'sender', m.sender_user_id, 'sender_portal', m.sender_portal_access_id,
    'reply_to', m.reply_to_message_id, 'media_vault', m.media_vault_id, 'auto', m.auto::text)
$$;

CREATE OR REPLACE FUNCTION client_message_facts(m client_message) RETURNS jsonb
LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'direction', m.direction, 'author', m.author_user_id, 'portal_user', m.portal_user_id,
    'author_email', m.author_email, 'milestone', m.milestone_instance_id, 'ref', m.ref_entity,
    'lat', m.location_lat, 'lng', m.location_lng, 'place', m.location_label)
$$;

-- ── Staff chat ──────────────────────────────────────────────────────────────
-- Each trigger keeps the search path this file ran with (`SET search_path FROM
-- CURRENT`: live or sandbox). A write that names the schema itself, from psql
-- or a script, would otherwise fail to find the functions, and the message
-- would fail with it.
CREATE OR REPLACE FUNCTION comms_message_history() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM comms_history_add('CHAT', NEW.group_id::text, NEW.message_id, 'SENT', NEW.body, NEW.created_at, comms_message_facts(NEW));
    RETURN NULL;
  END IF;
  IF TG_OP = 'DELETE' THEN
    PERFORM comms_history_add('CHAT', OLD.group_id::text, OLD.message_id, 'REMOVED', OLD.body, clock_timestamp(),
            comms_message_facts(OLD) || jsonb_build_object('sent_at', OLD.created_at));
    RETURN NULL;
  END IF;

  -- Who said it, when, and where never change. Anything that does is not an
  -- edit, and neither is a body rewritten without the time of an edit.
  IF NEW.group_id IS DISTINCT FROM OLD.group_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR comms_message_facts(NEW) - 'auto' IS DISTINCT FROM comms_message_facts(OLD) - 'auto'
     -- Editing a message the app wrote makes the words the person's own: the
     -- one way it stops being automatic.
     OR (NEW.auto IS DISTINCT FROM OLD.auto
         AND NOT (NEW.auto IS NULL AND NEW.edited_at IS DISTINCT FROM OLD.edited_at))
     OR (OLD.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at)
     OR (NEW.body IS DISTINCT FROM OLD.body
         AND NEW.edited_at IS NOT DISTINCT FROM OLD.edited_at
         AND NEW.deleted_at IS NOT DISTINCT FROM OLD.deleted_at) THEN
    PERFORM comms_history_add('CHAT', NEW.group_id::text, NEW.message_id, 'ALTERED', NEW.body, clock_timestamp(),
            comms_message_facts(NEW) || jsonb_build_object(
              'sent_at', NEW.created_at, 'was_sent_at', OLD.created_at, 'was', comms_message_facts(OLD)));
  ELSIF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL THEN
    -- The words it held go with the row, so this keeps them.
    PERFORM comms_history_add('CHAT', NEW.group_id::text, NEW.message_id, 'DELETED', OLD.body, NEW.deleted_at, comms_message_facts(NEW));
  ELSIF NEW.edited_at IS DISTINCT FROM OLD.edited_at THEN
    PERFORM comms_history_add('CHAT', NEW.group_id::text, NEW.message_id, 'EDITED', NEW.body,
            COALESCE(NEW.edited_at, clock_timestamp()), comms_message_facts(NEW));
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path FROM CURRENT;

CREATE OR REPLACE TRIGGER trg_comms_message_history AFTER INSERT OR UPDATE OR DELETE ON comms_message
  FOR EACH ROW EXECUTE FUNCTION comms_message_history();

CREATE OR REPLACE FUNCTION comms_attachment_facts(a comms_attachment) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'attachment_id', a.attachment_id, 'type', a.attachment_kind,
    'vault_id', a.vault_id, 'media_id', a.media_id, 'call_id', a.call_id, 'task_id', a.task_id,
    'record', a.erp_kind, 'record_id', a.erp_id, 'label', a.erp_label,
    'name', a.filename, 'mime', a.content_type, 'bytes', a.size_bytes,
    'sha256', COALESCE(
      (SELECT v.content_hash FROM document_vault v WHERE v.doc_id = a.vault_id),
      (SELECT x.content_hash FROM comms_media x WHERE x.media_id = a.media_id)))
$$;

CREATE OR REPLACE FUNCTION comms_attachment_history() RETURNS trigger AS $$
DECLARE a comms_attachment; grp uuid;
BEGIN
  a := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT m.group_id INTO grp FROM comms_message m WHERE m.message_id = a.message_id;
  -- The message went first (a cascade): its own REMOVED row covers its files.
  IF grp IS NULL THEN RETURN NULL; END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM comms_history_add('CHAT', grp::text, a.message_id, 'FILE_REMOVED', NULL, clock_timestamp(), comms_attachment_facts(OLD));
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM comms_history_add('CHAT', grp::text, NEW.message_id, 'FILE_ADDED', NULL, NEW.created_at, comms_attachment_facts(NEW));
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path FROM CURRENT;

CREATE OR REPLACE TRIGGER trg_comms_attachment_history AFTER INSERT OR UPDATE OR DELETE ON comms_attachment
  FOR EACH ROW EXECUTE FUNCTION comms_attachment_history();

-- ── Client chat ─────────────────────────────────────────────────────────────
-- Nothing in the product edits or deletes a client message, so every change
-- to one here is ALTERED or REMOVED. A purge clears the file a message was
-- about (dossier_id to NULL), which moves it to General: that is ALTERED too.
CREATE OR REPLACE FUNCTION client_message_history() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    PERFORM comms_history_add('CLIENT', client_conversation_key(NEW.client_id, NEW.dossier_id), NEW.message_id, 'SENT',
            NEW.body, NEW.created_at, client_message_facts(NEW));
  ELSIF TG_OP = 'DELETE' THEN
    PERFORM comms_history_add('CLIENT', client_conversation_key(OLD.client_id, OLD.dossier_id), OLD.message_id, 'REMOVED',
            OLD.body, clock_timestamp(), client_message_facts(OLD) || jsonb_build_object('sent_at', OLD.created_at));
  ELSIF NEW.client_id IS DISTINCT FROM OLD.client_id
     OR NEW.dossier_id IS DISTINCT FROM OLD.dossier_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.body IS DISTINCT FROM OLD.body
     OR client_message_facts(NEW) IS DISTINCT FROM client_message_facts(OLD) THEN
    PERFORM comms_history_add('CLIENT', client_conversation_key(NEW.client_id, NEW.dossier_id), NEW.message_id, 'ALTERED',
            NEW.body, clock_timestamp(), client_message_facts(NEW) || jsonb_build_object(
              'sent_at', NEW.created_at, 'was_sent_at', OLD.created_at, 'was_body', OLD.body,
              'was', client_message_facts(OLD), 'was_in', client_conversation_key(OLD.client_id, OLD.dossier_id)));
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path FROM CURRENT;

CREATE OR REPLACE TRIGGER trg_client_message_history AFTER INSERT OR UPDATE OR DELETE ON client_message
  FOR EACH ROW EXECUTE FUNCTION client_message_history();

CREATE OR REPLACE FUNCTION client_attachment_facts(a client_message_attachment) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object(
    'attachment_id', a.attachment_id, 'type', a.kind, 'vault_id', a.doc_id,
    'name', a.file_name, 'mime', a.mime_type, 'bytes', a.byte_size, 'duration_ms', a.duration_ms,
    'sha256', (SELECT v.content_hash FROM document_vault v WHERE v.doc_id = a.doc_id))
$$;

CREATE OR REPLACE FUNCTION client_attachment_history() RETURNS trigger AS $$
DECLARE a client_message_attachment; key text;
BEGIN
  a := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  SELECT client_conversation_key(m.client_id, m.dossier_id) INTO key
    FROM client_message m WHERE m.message_id = a.message_id;
  IF key IS NULL THEN RETURN NULL; END IF;
  IF TG_OP <> 'INSERT' THEN
    PERFORM comms_history_add('CLIENT', key, a.message_id, 'FILE_REMOVED', NULL, clock_timestamp(), client_attachment_facts(OLD));
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM comms_history_add('CLIENT', key, NEW.message_id, 'FILE_ADDED', NULL, NEW.created_at, client_attachment_facts(NEW));
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql SET search_path FROM CURRENT;

CREATE OR REPLACE TRIGGER trg_client_attachment_history AFTER INSERT OR UPDATE OR DELETE ON client_message_attachment
  FOR EACH ROW EXECUTE FUNCTION client_attachment_history();

-- ── What is already there, as it stands today ───────────────────────────────
-- In time order, so the chain reads as the conversation does. Only messages
-- with no history yet, so a second run adds nothing.
DO $$
DECLARE m comms_message; c client_message;
BEGIN
  FOR m IN
    SELECT x.* FROM comms_message x
     WHERE NOT EXISTS (SELECT 1 FROM comms_history h WHERE h.message_id = x.message_id)
     ORDER BY x.group_id, x.created_at, x.message_id
  LOOP
    PERFORM comms_history_add('CHAT', m.group_id::text, m.message_id, 'BASELINE', m.body, m.created_at,
      comms_message_facts(m) || jsonb_build_object(
        'edited_at', m.edited_at, 'deleted_at', m.deleted_at,
        'files', COALESCE((SELECT jsonb_agg(comms_attachment_facts(a) ORDER BY a.created_at, a.attachment_id)
                             FROM comms_attachment a WHERE a.message_id = m.message_id), '[]'::jsonb)));
  END LOOP;

  FOR c IN
    SELECT x.* FROM client_message x
     WHERE NOT EXISTS (SELECT 1 FROM comms_history h WHERE h.message_id = x.message_id)
     ORDER BY x.client_id, x.dossier_id, x.created_at, x.message_id
  LOOP
    PERFORM comms_history_add('CLIENT', client_conversation_key(c.client_id, c.dossier_id), c.message_id, 'BASELINE',
      c.body, c.created_at,
      client_message_facts(c) || jsonb_build_object(
        'files', COALESCE((SELECT jsonb_agg(client_attachment_facts(a) ORDER BY a.position, a.attachment_id)
                             FROM client_message_attachment a WHERE a.message_id = c.message_id), '[]'::jsonb)));
  END LOOP;
END
$$;

-- ── What has been certified ─────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS comms_certificate (
  certificate_id    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  number            text NOT NULL UNIQUE,
  surface           text NOT NULL CHECK (surface IN ('CHAT', 'CLIENT')),
  conversation_key  text NOT NULL,
  conversation_name text NOT NULL,
  entity_id         uuid,                    -- whose letterhead it was printed on
  language          text NOT NULL CHECK (language IN ('en', 'fr')),
  from_message_id   uuid NOT NULL,
  to_message_id     uuid NOT NULL,
  period_from       timestamptz NOT NULL,
  period_to         timestamptz NOT NULL,
  time_zone         text NOT NULL,           -- the PDF's times; the public page shows the same ones
  message_count     integer NOT NULL CHECK (message_count > 0),
  counts            jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- Names only, for the public page. Never a message, an address or a number.
  participants      jsonb NOT NULL DEFAULT '[]'::jsonb,
  content_hash      text NOT NULL,           -- of the messages, files and marks certified
  file_hash         text NOT NULL,           -- of the PDF, byte for byte
  history_hash      text,                    -- the last history row it was checked against
  doc_id            uuid NOT NULL,           -- the copy kept in the vault
  verify_code       text NOT NULL UNIQUE,
  requested_by      uuid,                    -- private: the PDF and the public page name nobody
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_comms_certificate_conversation
  ON comms_certificate (surface, conversation_key, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_comms_certificate_doc ON comms_certificate (doc_id);
CREATE INDEX IF NOT EXISTS ix_comms_certificate_requested_by ON comms_certificate (requested_by, created_at DESC);

CREATE OR REPLACE TRIGGER trg_comms_certificate_ro BEFORE UPDATE OR DELETE ON comms_certificate
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

COMMENT ON TABLE comms_certificate IS
  'One row per conversation certified by the system (15800): the period, the fingerprints and the code its QR carries. Insert only.';

-- DOWN
-- DROP TRIGGER IF EXISTS trg_client_attachment_history ON client_message_attachment;
-- DROP TRIGGER IF EXISTS trg_client_message_history ON client_message;
-- DROP TRIGGER IF EXISTS trg_comms_attachment_history ON comms_attachment;
-- DROP TRIGGER IF EXISTS trg_comms_message_history ON comms_message;
-- DROP FUNCTION IF EXISTS client_attachment_history();
-- DROP FUNCTION IF EXISTS client_attachment_facts(client_message_attachment);
-- DROP FUNCTION IF EXISTS client_message_history();
-- DROP FUNCTION IF EXISTS comms_attachment_history();
-- DROP FUNCTION IF EXISTS comms_attachment_facts(comms_attachment);
-- DROP FUNCTION IF EXISTS comms_message_history();
-- DROP FUNCTION IF EXISTS client_message_facts(client_message);
-- DROP FUNCTION IF EXISTS comms_message_facts(comms_message);
-- DROP TABLE IF EXISTS comms_certificate;
-- DROP TABLE IF EXISTS comms_history;
-- DROP FUNCTION IF EXISTS comms_history_chain();
-- DROP FUNCTION IF EXISTS comms_history_add(text, text, uuid, text, text, timestamptz, jsonb);
-- DROP FUNCTION IF EXISTS client_conversation_key(uuid, uuid);
-- DROP FUNCTION IF EXISTS comms_history_hash(text, text, uuid, text, text, timestamptz, jsonb, text);
-- ALTER TABLE comms_media DROP COLUMN IF EXISTS content_hash;
