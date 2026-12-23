-- ============================================================================
-- TENANT DB 15758: opening a file starts its first milestone, and closing it
-- answers for all of them (owner, 23/12/2026).
--
-- ── WHY ─────────────────────────────────────────────────────────────────────
-- A file could be opened, started and completed in three clicks with no
-- milestone moved and no document on it. The status and the milestones were two
-- records of the same job that never looked at each other.
--
-- ── WHAT CHANGES ────────────────────────────────────────────────────────────
--   1. A closed file says when, by whom and why, and what was still open:
--      `closed_at`, `closed_by`, `closed_by_name`, `closing_reason`,
--      `closed_with`. The name is kept beside the id because a person who closed
--      a file on LIVE may not exist in TEST, and may leave the company.
--   2. A milestone completed without the document it asks for keeps the reason:
--      `milestone_instance.evidence_missing_reason`. It shows on the milestone
--      and again when the file is closed.
--   3. What a milestone asks for is a DOCUMENT TYPE a person can choose. 9091
--      wrote a vocabulary of its own (DECLARATION, AWB, INVOICE...), so nothing
--      uploaded ever answered it. The stages now name the type itself, and the
--      types nobody could choose (release order, bond, permit...) exist.
--   4. The last milestone of a chain that no invoice closes is completed by
--      closing the file (`dossier.completed`): "File closed" can only be true
--      after the file is.
--   5. Files already open have their first milestone started, as a new one does,
--      and one whose milestones had moved is in progress, or it could never be
--      completed.
--   6. The alert that a file was closed, with the tasks and events on it.
--
-- ── THE 13791 RULE ──────────────────────────────────────────────────────────
-- Both tables exist, so they gain PLAIN columns only: no foreign key on
-- `closed_by`. The service writes it through `resolveActorId`.
--
-- Rerunnable: every DDL is guarded, every UPDATE only moves a row still on the
-- old value. A stage a tenant changed itself is left alone.
-- ============================================================================

-- ── 1. The closing record ───────────────────────────────────────────────────
ALTER TABLE dossier ADD COLUMN IF NOT EXISTS closed_at timestamptz;
ALTER TABLE dossier ADD COLUMN IF NOT EXISTS closed_by uuid;
ALTER TABLE dossier ADD COLUMN IF NOT EXISTS closed_by_name text;
ALTER TABLE dossier ADD COLUMN IF NOT EXISTS closing_reason text;
ALTER TABLE dossier ADD COLUMN IF NOT EXISTS closed_with jsonb;

COMMENT ON COLUMN dossier.closed_by IS
  'Who completed or cancelled the file (15758). No foreign key (13791); written through resolveActorId.';
COMMENT ON COLUMN dossier.closing_reason IS
  'Why the file was closed with something still open, or cancelled (15758). Required by operations_file.service in both cases.';
COMMENT ON COLUMN dossier.closed_with IS
  'What was still open when the file was closed (15758): milestones, documents, papers, and how many tasks and events were closed with it. No amounts.';

-- ── 2. The document a milestone was completed without ───────────────────────
ALTER TABLE milestone_instance ADD COLUMN IF NOT EXISTS evidence_missing_reason text;
COMMENT ON COLUMN milestone_instance.evidence_missing_reason IS
  'Why this milestone was completed without the document it asks for (15758). Cleared when the document is added.';

-- ── 3. Document types a milestone may ask for ───────────────────────────────
INSERT INTO dictionary_ref (kind, code, name_fr, name_en, extra, sort_order, is_system) VALUES
  ('DOCUMENT_TYPE','BOOKING_CONFIRMATION','Confirmation de réservation','Booking confirmation','{}'::jsonb,190,true),
  ('DOCUMENT_TYPE','RELEASE_ORDER','Bon à enlever (BAE)','Release order (BAE)','{}'::jsonb,200,true),
  ('DOCUMENT_TYPE','ASSESSMENT','Bulletin de liquidation','Duty assessment','{}'::jsonb,210,true),
  ('DOCUMENT_TYPE','BOND','Caution en douane','Customs bond','{}'::jsonb,220,true),
  ('DOCUMENT_TYPE','PERMIT','Permis ou autorisation','Permit or authorisation','{}'::jsonb,230,true),
  ('DOCUMENT_TYPE','INSURANCE','Certificat d''assurance','Insurance certificate','{}'::jsonb,240,true),
  ('DOCUMENT_TYPE','INSPECTION_REPORT','Rapport d''inspection','Inspection report','{}'::jsonb,250,true),
  ('DOCUMENT_TYPE','GRN','Bon de réception','Goods received note','{}'::jsonb,260,true),
  ('DOCUMENT_TYPE','COUNT_SHEET','Feuille de comptage','Count sheet','{}'::jsonb,270,true),
  ('DOCUMENT_TYPE','CONTRACT','Contrat','Contract','{}'::jsonb,280,true),
  ('DOCUMENT_TYPE','SCOPE_DOCUMENT','Périmètre de la prestation','Scope of work','{}'::jsonb,290,true),
  ('DOCUMENT_TYPE','METHOD_STATEMENT','Mode opératoire','Method statement','{}'::jsonb,300,true),
  ('DOCUMENT_TYPE','ACCEPTANCE_CERTIFICATE','Procès-verbal de réception','Acceptance certificate','{}'::jsonb,310,true),
  ('DOCUMENT_TYPE','FILING_RECEIPT','Récépissé de dépôt','Filing receipt','{}'::jsonb,320,true),
  ('DOCUMENT_TYPE','REPORT','Rapport','Report','{}'::jsonb,330,true)
ON CONFLICT (kind, code) DO NOTHING;

-- The three codes 9091 used that no document could ever carry. Chains and the
-- milestones already on files both move, a completed one included: what it asks
-- for is the same paper under the name people file it by.
UPDATE milestone_template_stage
   SET required_evidence_doc_type = CASE
         WHEN code = 'COMPLIANCE_FILING' THEN 'FILING_RECEIPT'
         WHEN required_evidence_doc_type = 'DECLARATION' AND code LIKE 'EXPORT\_%' THEN 'EXPORT_DECLARATION'
         WHEN required_evidence_doc_type = 'DECLARATION' THEN 'CUSTOMS_DECLARATION'
         WHEN required_evidence_doc_type = 'AWB' THEN 'MAWB'
         ELSE 'COMMERCIAL_INVOICE'
       END
 WHERE required_evidence_doc_type IN ('DECLARATION', 'AWB', 'INVOICE');

UPDATE milestone_instance
   SET required_evidence_doc_type = CASE
         WHEN code = 'COMPLIANCE_FILING' THEN 'FILING_RECEIPT'
         WHEN required_evidence_doc_type = 'DECLARATION' AND code LIKE 'EXPORT\_%' THEN 'EXPORT_DECLARATION'
         WHEN required_evidence_doc_type = 'DECLARATION' THEN 'CUSTOMS_DECLARATION'
         WHEN required_evidence_doc_type = 'AWB' THEN 'MAWB'
         ELSE 'COMMERCIAL_INVOICE'
       END
 WHERE required_evidence_doc_type IN ('DECLARATION', 'AWB', 'INVOICE');

-- ── 4. The milestone that closing the file completes ────────────────────────
UPDATE milestone_template_stage
   SET auto_advance_on_event = 'dossier.completed'
 WHERE code = 'FILE_CLOSED'
   AND auto_advance_on_event IS NULL;

UPDATE milestone_instance
   SET auto_advance_on_event = 'dossier.completed'
 WHERE code = 'FILE_CLOSED'
   AND auto_advance_on_event IS NULL
   AND status <> 'DONE';

-- ── 5. The files already open ───────────────────────────────────────────────
UPDATE milestone_instance mi
   SET status = 'IN_PROGRESS',
       actual_start = COALESCE(mi.actual_start, d.created_at)
  FROM dossier d
 WHERE d.dossier_id = mi.dossier_id
   AND d.status IN ('OPEN', 'IN_PROGRESS')
   AND mi.status = 'PENDING'
   AND mi.stage_seq = (SELECT MIN(f.stage_seq) FROM milestone_instance f WHERE f.dossier_id = mi.dossier_id)
   AND NOT EXISTS (SELECT 1 FROM milestone_instance o WHERE o.dossier_id = mi.dossier_id AND o.status <> 'PENDING');

-- Work had begun: the first milestone completed, or a later one started.
UPDATE dossier d
   SET status = 'IN_PROGRESS'
 WHERE d.status = 'OPEN'
   AND EXISTS (
         SELECT 1 FROM milestone_instance mi
          WHERE mi.dossier_id = d.dossier_id
            AND (mi.status = 'DONE'
                 OR (mi.status = 'IN_PROGRESS'
                     AND mi.stage_seq > (SELECT MIN(f.stage_seq) FROM milestone_instance f WHERE f.dossier_id = d.dossier_id))));

-- ── 6. The alert ────────────────────────────────────────────────────────────
INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable) VALUES
 ('dossier.closed', 'MOD-29', 'Operations file closed',
  'A file was completed or cancelled. The people whose tasks and events were closed with it are told.', false, false)
ON CONFLICT (key) DO NOTHING;

-- DOWN
-- The document types stay: documents may already be filed under them. So do the
-- first milestones started and the files in progress: work has followed.
--
-- DELETE FROM event_type WHERE key = 'dossier.closed';
-- UPDATE milestone_instance SET auto_advance_on_event = NULL WHERE code = 'FILE_CLOSED' AND auto_advance_on_event = 'dossier.completed';
-- UPDATE milestone_template_stage SET auto_advance_on_event = NULL WHERE code = 'FILE_CLOSED' AND auto_advance_on_event = 'dossier.completed';
-- UPDATE milestone_instance SET required_evidence_doc_type = 'DECLARATION' WHERE required_evidence_doc_type IN ('CUSTOMS_DECLARATION', 'EXPORT_DECLARATION', 'FILING_RECEIPT');
-- UPDATE milestone_template_stage SET required_evidence_doc_type = 'DECLARATION' WHERE required_evidence_doc_type IN ('CUSTOMS_DECLARATION', 'EXPORT_DECLARATION', 'FILING_RECEIPT');
-- UPDATE milestone_instance SET required_evidence_doc_type = 'AWB' WHERE required_evidence_doc_type = 'MAWB';
-- UPDATE milestone_template_stage SET required_evidence_doc_type = 'AWB' WHERE required_evidence_doc_type = 'MAWB';
-- UPDATE milestone_instance SET required_evidence_doc_type = 'INVOICE' WHERE required_evidence_doc_type = 'COMMERCIAL_INVOICE';
-- UPDATE milestone_template_stage SET required_evidence_doc_type = 'INVOICE' WHERE required_evidence_doc_type = 'COMMERCIAL_INVOICE';
-- DESTRUCTIVE: loses why a file was closed with work left on it, and why a milestone has no document.
-- ALTER TABLE milestone_instance DROP COLUMN IF EXISTS evidence_missing_reason;
-- ALTER TABLE dossier DROP COLUMN IF EXISTS closed_with, DROP COLUMN IF EXISTS closing_reason, DROP COLUMN IF EXISTS closed_by_name, DROP COLUMN IF EXISTS closed_by, DROP COLUMN IF EXISTS closed_at;
