-- Compliance flags you can act on (Vault › Compliance Flags redesign, 09/12/2026).
--
-- The flags screen listed `party.doc_missing · client:f7ce…` with a Resolve
-- button. Resolve stamped `resolved_at`, and the party compliance engine raised
-- the same flag again at the next sync, so it hid a flag until it came back and
-- recorded no reason. This adds what the screen needs to offer real actions:
--
-- 1. compliance_flag.document_type_id: which document a party document flag is
--    about, so the card can offer Upload and Request for exactly that type and
--    a waiver can name it. Backfilled for the open "Missing <name>" flags, the
--    only wording that names its type unambiguously; the rest are rewritten by
--    the engine at the next sync.
--
-- 2. compliance_waiver: a flag closed BY A PERSON, with the reason. The engine
--    and the batch checker both skip a waived (rule, record, document type), so
--    a waived flag stays closed. Revoking it (revoked_at) brings the flag back.
--
-- 3. compliance_doc_request: "Request" on a card. Which documents were asked
--    for, from which connected mailbox, to whom, and the Message-ID of every
--    email sent for it (the first and each chase), which is how a reply is
--    recognised when the mailbox syncs.
--
-- 4. compliance_doc_received: an attachment on a reply to one of those emails.
--    A SUGGESTION only. Nothing is filed until a person approves it on the
--    card, which files it as a verified party document.

ALTER TABLE compliance_flag
  ADD COLUMN IF NOT EXISTS document_type_id uuid;

COMMENT ON COLUMN compliance_flag.document_type_id IS
  'The party_document_type a party document flag is about (15100). Plain column (13791 rule): the compliance engine writes it from the type it evaluated.';

UPDATE compliance_flag f
   SET document_type_id = t.document_type_id
  FROM party_document_type t
 WHERE f.document_type_id IS NULL
   AND f.resolved_at IS NULL
   AND f.rule_key = 'party.doc_missing'
   AND f.message = 'Missing ' || t.name;

CREATE TABLE IF NOT EXISTS compliance_waiver (
  waiver_id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_ref       text NOT NULL,
  rule_key         text NOT NULL,
  document_type_id uuid REFERENCES party_document_type(document_type_id) ON DELETE CASCADE,
  reason           text NOT NULL CHECK (length(btrim(reason)) > 0),
  waived_by        uuid REFERENCES app_user(user_id),
  waived_at        timestamptz NOT NULL DEFAULT now(),
  revoked_by       uuid REFERENCES app_user(user_id),
  revoked_at       timestamptz
);
-- One live waiver per (record, rule, document type). A NULL type is spelled as
-- the nil uuid so the index treats "no type" as one value, not as distinct NULLs.
CREATE UNIQUE INDEX IF NOT EXISTS ux_compliance_waiver_live
  ON compliance_waiver (entity_ref, rule_key, COALESCE(document_type_id, '00000000-0000-0000-0000-000000000000'::uuid))
  WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS compliance_doc_request (
  request_id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_ref          text NOT NULL,
  party_kind          text NOT NULL CHECK (party_kind IN ('client','supplier')),
  party_id            uuid NOT NULL,
  document_type_ids   uuid[] NOT NULL DEFAULT '{}',
  email_connection_id uuid REFERENCES email_connection(email_connection_id) ON DELETE SET NULL,
  from_address        citext,
  to_addresses        text[] NOT NULL DEFAULT '{}',
  cc_addresses        text[] NOT NULL DEFAULT '{}',
  subject             text,
  language            char(2),
  note                text,
  message_ids         text[] NOT NULL DEFAULT '{}',
  client_request_ids  uuid[] NOT NULL DEFAULT '{}',
  status              text NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ANSWERED','CLOSED')),
  chase_count         int NOT NULL DEFAULT 0,
  last_sent_at        timestamptz NOT NULL DEFAULT now(),
  last_reply_at       timestamptz,
  requested_by        uuid REFERENCES app_user(user_id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  closed_at           timestamptz
);
CREATE INDEX IF NOT EXISTS ix_compliance_doc_request_party ON compliance_doc_request (entity_ref) WHERE status <> 'CLOSED';
CREATE INDEX IF NOT EXISTS ix_compliance_doc_request_msgids ON compliance_doc_request USING gin (message_ids);

CREATE TABLE IF NOT EXISTS compliance_doc_received (
  received_id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id                 uuid NOT NULL REFERENCES compliance_doc_request(request_id) ON DELETE CASCADE,
  email_attachment_id        uuid UNIQUE,
  email_message_id           uuid,
  vault_id                   uuid REFERENCES document_vault(doc_id),
  filename                   text,
  from_address               citext,
  suggested_document_type_id uuid REFERENCES party_document_type(document_type_id) ON DELETE SET NULL,
  status                     text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','APPROVED','SENT_BACK')),
  document_type_id           uuid REFERENCES party_document_type(document_type_id) ON DELETE SET NULL,
  filed_document_id          uuid,
  note                       text,
  decided_by                 uuid REFERENCES app_user(user_id),
  decided_at                 timestamptz,
  created_at                 timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_compliance_doc_received_open ON compliance_doc_received (request_id) WHERE status = 'PENDING';

-- DOWN
-- DROP TABLE IF EXISTS compliance_doc_received;
-- DROP TABLE IF EXISTS compliance_doc_request;
-- DROP TABLE IF EXISTS compliance_waiver;
-- ALTER TABLE compliance_flag DROP COLUMN IF EXISTS document_type_id;
