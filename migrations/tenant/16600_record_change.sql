-- ============================================================================
-- TENANT DB: 16600 The Day a Person Last Changed a Record
-- ============================================================================
-- Depends on: immutable_ledger (0130), document_vault, milestone_instance,
--             payment_allocation, payroll_run_item, client_request,
--             party_change_request, service_type_field_set, dictionary_item.
--
-- WHY. A register shows "Updated 16 Jan 2027" under each record and sorts by it,
-- and a 360 says who changed the record last (owner, 30/12/2026). No column
-- could tell. `updated_at` is moved by a trigger at every write, those of a
-- nightly job and of a page that saves something as it opens included. The audit
-- trail knows, but it keeps every act of ten years, and a list of clients cannot
-- search it for each row.
--
-- One row per record: which one, when, and who. `audit()` writes it with the line
-- of the trail itself (src/shared/records/change.js, which has the rules for what
-- counts as a change). Two people changing one record at the same moment leave
-- two rows, because neither waits for the other: whoever reads takes the latest.
--
-- `entity_ref` is the record's name in the audit trail (`client:<id>`), and
-- `changed_by` a plain uuid with no foreign key: in the test copy it is somebody
-- of the live side, and it is empty when the change came from outside, from a
-- client who answered from a link. Their name is read from person_seen, never
-- from here, so the company wall decides who reads it.
--
-- The second half reads the trail kept so far, once, by the same rules, so a
-- record last changed in October says October on the first day.
-- ============================================================================

CREATE TABLE IF NOT EXISTS record_change (
  record_change_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_ref       text NOT NULL,
  changed_at       timestamptz NOT NULL DEFAULT now(),
  changed_by       uuid
);

-- Not on the day as well: moving the day alone then touches no index.
CREATE INDEX IF NOT EXISTS ix_record_change_ref ON record_change (entity_ref);

COMMENT ON TABLE record_change IS
  'When a person last changed each record, written by audit(). At times two rows for one record: the latest counts.';
COMMENT ON COLUMN record_change.changed_by IS
  'app_user of the live side, no FK. NULL: somebody without an account here. Read their name from person_seen.';

-- ------------------------------------------------------------ the past trail --
-- The lines a person is behind, whose act changed something.
WITH line AS (
  SELECT l.ledger_id, l.created_at, l.actor_user_id, l.action, l.before_json, l.after_json,
         split_part(l.entity_ref, ':', 1) AS name,
         -- What follows an id names a part of the record or a round of it, and the
         -- record is meant. A code is a code: the dictionary's begin with a #.
         COALESCE(lower(substring(substr(l.entity_ref, strpos(l.entity_ref, ':') + 1) FROM '^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}')), substr(l.entity_ref, strpos(l.entity_ref, ':') + 1)) AS id
    FROM immutable_ledger l
   WHERE l.entity_ref LIKE '%_:_%'
     AND (l.actor_user_id IS NOT NULL
          -- A client, a candidate or an employee who answered from a link.
          OR l.action IN ('quotation.accepted', 'quotation.declined_by_client', 'client.application_submitted',
                          'candidate.document_received', 'employee.document_received', 'hr_query.responded',
                          'delivery_note.delivered', 'transit_order.signed', 'document_signature.signed',
                          'document_signature.declined')
          OR (l.action = 'quote_request.attachment_added' AND l.after_json ->> 'source' = 'client_portal')
          OR (l.action = 'vacancy.applicant_added' AND l.entity_ref LIKE 'job_applicant:%')
          OR (l.action = 'document_vault.created' AND EXISTS (
                SELECT 1 FROM document_vault d
                 WHERE 'document_vault:' || d.doc_id = l.entity_ref AND d.entity_ref ~ '^(client_request|payment_proof):')))
     AND l.action NOT IN (
           'dossier.report', 'document_signature.printed', 'document_signature.scanned',
           'auth.login_succeeded', 'auth.logged_out', 'auth.password_reset_requested', 'auth.2fa_recovery_code_used',
           'app_user.quick_pin.locked_out', 'document_signature.signing_paused', 'document_signature.disowned.lockout',
           'costing.nudged', 'costing_request.reminded', 'task.pinged', 'compliance.documents_chased',
           'compliance_flag.raised', 'document_signature.stale_detected', 'document_signature.reconcile_review',
           'tax_obligation.generated', 'tax_obligation.superseded', 'advance.aged_unjustified', 'regie.unaged',
           'dictionary_item.posting_suggested', 'dictionary_item.posting_review_started',
           'meeting.dictation_failed', 'quotation.mail_failed', 'contact_enquiry.response_failed')
     AND l.action !~ '(^|[._])(read|revealed|rendered|exported|export|downloaded)$'
),
-- What each line is about: the record it names, and the records that one sits in.
about AS (
  SELECT line.*, line.name AS of_name, line.id AS of_id FROM line
  UNION ALL
  SELECT line.*, up.of_name, up.of_id
    FROM line
    JOIN (VALUES
           ('client_contact', 'client', 'client_id'), ('client_address', 'client', 'client_id'),
           ('client_bank_account', 'client', 'client_id'), ('client_document', 'client', 'client_id'),
           ('client_beneficial_owner', 'client', 'client_id'), ('portal_access', 'client', 'client_id'),
           ('supplier_contact', 'supplier', 'supplier_id'), ('supplier_address', 'supplier', 'supplier_id'),
           ('supplier_bank_account', 'supplier', 'supplier_id'), ('supplier_document', 'supplier', 'supplier_id'),
           ('supplier_beneficial_owner', 'supplier', 'supplier_id'),
           ('party_registration', 'client', 'client_id'), ('party_registration', 'supplier', 'supplier_id'),
           ('entity_person', 'corporate_entity', 'entity_id'), ('entity_contact', 'corporate_entity', 'entity_id'),
           ('entity_address', 'corporate_entity', 'entity_id'), ('entity_registration', 'corporate_entity', 'entity_id'),
           ('entity_establishment', 'corporate_entity', 'entity_id'), ('entity_document', 'corporate_entity', 'entity_id'),
           ('entity_tax_registration', 'corporate_entity', 'entity_id'),
           ('employee_document', 'employee', 'employee_id'),
           ('treasury_account_document', 'treasury_account', 'treasury_account_id'),
           ('cost_entry', 'dossier', 'dossier_id'), ('tax_code', 'tax_jurisdiction', 'jurisdiction_id'),
           ('vehicle_compliance', 'vehicle', 'vehicle_id'),
           ('payment_receipt', 'invoice', 'invoice_id'), ('advance', 'invoice', 'invoice_id'),
           ('advance', 'deposit_invoice', 'deposit_invoice_id')
         ) AS inside(name, of_name, of_column) ON inside.name = line.name
   CROSS JOIN LATERAL (
     SELECT inside.of_name, v.of_id
       FROM (VALUES (line.after_json ->> inside.of_column), (line.before_json ->> inside.of_column)) AS v(of_id)
      WHERE v.of_id IS NOT NULL
   ) up
  UNION ALL
  -- Those whose line does not say which record they sit in: their own row does.
  SELECT line.*, 'dossier', m.dossier_id::text
    FROM line JOIN milestone_instance m ON line.name IN ('milestone_instance', 'milestone') AND m.milestone_instance_id::text = line.id
  UNION ALL
  SELECT line.*, 'invoice', a.invoice_id::text
    FROM line JOIN payment_allocation a ON line.action IN ('receipt.posted', 'receipt.reversed') AND line.name = 'payment_receipt' AND a.receipt_id::text = line.id
  UNION ALL
  SELECT line.*, 'payroll_run', i.payroll_run_id::text
    FROM line JOIN payroll_run_item i ON line.name = 'payslip' AND i.payroll_run_item_id::text = line.id
  UNION ALL
  SELECT line.*, v.of_name, v.of_id
    FROM line JOIN client_request q ON line.name = 'client_request' AND q.client_request_id::text = line.id
   CROSS JOIN LATERAL (VALUES ('client', q.client_id::text), ('dossier', q.dossier_id::text)) AS v(of_name, of_id)
  UNION ALL
  SELECT line.*, lower(p.party_kind), p.party_id::text
    FROM line JOIN party_change_request p ON line.name = 'party_change' AND line.action LIKE '%.change_approved' AND p.change_request_id::text = line.id
  UNION ALL
  SELECT line.*, 'service_type', s.service_type_id::text
    FROM line JOIN service_type_field_set s ON line.name = 'service_type_field_set' AND s.service_type_field_set_id::text = line.id
  UNION ALL
  SELECT line.*, 'dict', i.code::text
    FROM line JOIN dictionary_item i ON line.name = 'expense_rate'
     AND i.dictionary_item_id::text = COALESCE(line.after_json ->> 'dictionary_item_id', line.before_json ->> 'dictionary_item_id')
  UNION ALL
  SELECT line.*, 'currency', c.code
    FROM line CROSS JOIN LATERAL regexp_split_to_table(line.id, '-') AS c(code) WHERE line.name = 'fx' AND c.code <> 'XAF'
  UNION ALL
  -- A file somebody put on a record and on the operations file it is for, or
  -- filed under a client or a supplier alone. One a client sent is on the client.
  SELECT line.*, v.of_name, v.of_id
    FROM line JOIN document_vault d ON line.name = 'document_vault' AND d.doc_id::text = line.id
   CROSS JOIN LATERAL (VALUES
           (split_part(d.entity_ref, ':', 1), COALESCE(lower(substring(substr(d.entity_ref, strpos(d.entity_ref, ':') + 1) FROM '^[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}')), substr(d.entity_ref, strpos(d.entity_ref, ':') + 1))),
           ('dossier', d.dossier_id::text),
           ('client', CASE WHEN COALESCE(d.entity_ref, d.dossier_id::text) IS NULL OR d.entity_ref ~ '^(client_request|payment_proof):' THEN d.client_id::text END),
           ('supplier', CASE WHEN COALESCE(d.entity_ref, d.dossier_id::text) IS NULL THEN d.supplier_id::text END)
         ) AS v(of_name, of_id)
),
-- The one name each kind of record has here, as KINDS and ALSO_CALLED in
-- src/shared/records. A name that is not in it has no register and no page.
kind(name, kind) AS (VALUES
  ('client', 'client'), ('client_onboarding', 'client'),
  ('client_application', 'client_application'), ('account_opening', 'client_application'),
  ('supplier', 'supplier'), ('corporate_entity', 'corporate_entity'), ('company_seal', 'corporate_entity'),
  ('employee', 'employee'), ('treasury_account', 'treasury_account'), ('treasury_category', 'treasury_category'),
  ('account', 'account'), ('currency', 'currency'), ('dict', 'dict'), ('expense_rate', 'expense_rate'),
  ('tax_jurisdiction', 'tax_jurisdiction'), ('service_type', 'service_type'), ('rate_provider', 'rate_provider'),
  ('lead', 'lead'), ('meeting', 'meeting'), ('quote_request', 'quote_request'), ('contact_enquiry', 'contact_enquiry'),
  ('success_story', 'success_story'), ('quotation', 'quotation'), ('pro_forma', 'quotation'),
  ('extra_charge_simulation', 'extra_charge_simulation'),
  ('dossier', 'dossier'), ('extra_charges', 'dossier'), ('delivery_summary', 'dossier'),
  ('transit_order', 'transit_order'), ('delivery_note', 'delivery_note'), ('q_ticket', 'q_ticket'),
  ('costing', 'costing'), ('costing_request', 'costing_request'), ('dossier_reconciliation', 'dossier_reconciliation'),
  ('reconciliation_statement', 'dossier_reconciliation'),
  ('cash_request', 'cash_request'), ('regie_advance', 'regie_advance'),
  ('invoice', 'invoice'), ('final_invoice', 'invoice'), ('credit_note', 'invoice'), ('invoice_package', 'invoice'),
  ('deposit_invoice', 'deposit_invoice'), ('advance', 'advance'), ('proforma_advance', 'advance'),
  ('payment_receipt', 'payment_receipt'), ('asset', 'asset'), ('journal_entry', 'journal_entry'),
  ('debt_engagement', 'debt_engagement'), ('tax_declaration', 'tax_declaration'), ('treasury_transfer', 'treasury_transfer'),
  ('purchase_request', 'purchase_request'), ('purchase_order', 'purchase_order'),
  ('goods_received_note', 'goods_received_note'), ('goods_received', 'goods_received_note'), ('supplier_invoice', 'supplier_invoice'),
  ('inbound', 'inbound'), ('grn', 'inbound'), ('warehouse_location', 'warehouse_location'), ('inventory', 'inventory'),
  ('outbound', 'outbound'), ('equipment', 'equipment'), ('cycle_count', 'cycle_count'), ('cycle_count_sheet', 'cycle_count'),
  ('vehicle', 'vehicle'), ('vehicle_compliance', 'vehicle_compliance'), ('work_order', 'work_order'),
  ('fleet_dispatch', 'fleet_dispatch'), ('trip_sheet', 'fleet_dispatch'), ('fuel_log', 'fuel_log'),
  ('driver_license', 'driver_license'), ('incident', 'incident'),
  ('vacancy', 'vacancy'), ('applicant', 'applicant'), ('job_applicant', 'applicant'),
  ('hr_contract', 'hr_contract'), ('employment_contract', 'hr_contract'), ('appraisal_review', 'appraisal_review'),
  ('leave_allowance', 'leave_allowance'), ('sop_document', 'sop_document'), ('onboarding_checklist', 'onboarding_checklist'),
  ('payroll_run', 'payroll_run'), ('payroll', 'payroll_run'), ('salary_advance', 'salary_advance'),
  ('salary_advance_request', 'salary_advance_request'), ('salary_advance_agreement', 'salary_advance_request'),
  ('training', 'training'), ('succession_plan', 'succession_plan'),
  ('talent_pool', 'talent_pool'), ('hr_query', 'hr_query'), ('hr_sanction', 'hr_sanction'),
  ('document_vault', 'document_vault'), ('insight_article', 'insight_article'),
  ('app_user', 'app_user'), ('user_capability', 'app_user')
),
latest AS (
  SELECT DISTINCT ON (kind.kind || ':' || about.of_id)
         kind.kind || ':' || about.of_id AS entity_ref, about.created_at, about.actor_user_id
    FROM about JOIN kind ON kind.name = about.of_name
   WHERE about.of_id <> ''
   ORDER BY kind.kind || ':' || about.of_id, about.created_at DESC, about.ledger_id DESC
)
INSERT INTO record_change (entity_ref, changed_at, changed_by)
SELECT latest.entity_ref, latest.created_at, latest.actor_user_id
  FROM latest
 WHERE NOT EXISTS (SELECT 1 FROM record_change rc WHERE rc.entity_ref = latest.entity_ref)
ON CONFLICT DO NOTHING;

-- ============================================================================
-- VERIFY
--   SELECT count(*) FROM record_change;
--   -- one row for each record somebody changed; run again, it adds nothing
--   SELECT entity_ref, count(*) FROM record_change GROUP BY 1 HAVING count(*) > 1;
--   -- none straight after the migration
--
-- DOWN
--   DROP TABLE IF EXISTS record_change;
-- ============================================================================
