-- ============================================================================
-- TENANT DB — 15110 Approval chains rebuilt (tracker WF-01 to WF-09, APR-02,
-- APR-03, APR-05). Owner decisions of 09/12 and 10/12/2026.
--
-- SCHEMA
--   workflow_step.approver_kind   ROLE (the step's role decides) or LINE_MANAGER
--                                 (the requester's own manager decides, WF-01).
--   workflow_step.retired_at      a removed step that past approvals used. It
--                                 cannot be deleted (approval_task points at it)
--                                 and it must stop counting, so it is retired:
--                                 the engine and the screen read live steps only.
--   workflow.retired_at           the same for a whole chain (TEST copy, below).
--   UNIQUE (workflow_id, step_seq) becomes a partial unique index over LIVE steps,
--                                 so a chain is saved as a whole ordered list and
--                                 renumbered in one go (WF-02, WF-03, WF-04).
--   event_type.approval_needed    true: the event follows its chain. false: the
--                                 owner decided it needs no approval (WF-09).
--                                 NULL: not decided yet; the screen classifies it.
--   workflow_version              every saved state of a chain, for History (WF-08).
--   approval_task.status          gains CANCELLED: the record behind it was
--                                 withdrawn, so the task stops waiting (APR-05).
--
-- No new CHECK on an existing table (13791 rule, see
-- tests/unit/migration-constraint-ordering.test.js): approver_kind is a plain
-- column held to ROLE | LINE_MANAGER by workflow.validator.js, and the old
-- approval_task status CHECK is dropped rather than replaced, since the engine
-- is the only writer of a task's status and writes only its own set.
--   approval_task.ceo_override    the CEO decided something they raised (APR-01).
--   event_type payroll.submitted  the payroll chain's own event (APR-02). The old
--                                 binding, payroll.status_changed, fires on EVERY
--                                 status move, so an active chain on it reopened a
--                                 second approval the moment the first approved.
--
-- DATA, LIVE PASS (each approved by the owner on 10/12/2026)
--   1. Payroll: the inactive sample on payroll.status_changed moves to
--      payroll.submitted and becomes an active chain, CEO / Executive only.
--   2. Every event whose module WAITS for the decision gets an active chain when
--      it has none: one step, CEO / Executive, editable on screen. Every other
--      approvable event with no active chain is marked as needing no approval.
--   3. The Cash request chain (disbursal.requested), set to CEO only on
--      10/12/2026, becomes Line manager, then CEO (Q11). Only when it is still
--      exactly that single CEO step, so a chain somebody has since edited is
--      left alone.
--   4. Sick leave needs no document; Maternity keeps one (Q12).
--   5. A Pending leave approval whose request is no longer waiting (withdrawn,
--      decided) is closed as CANCELLED. On LIVE that is the demo leave withdrawn
--      on 10/12/2026.
--   6. Every chain gets its first History version; a chain changed here gets a
--      second one saying why.
--   Seeded names ending in "— approval (default)" or "(sample)" are renamed to
--   plain words: chain names are copy a tenant reads, and carry no dash.
--
-- DATA, SANDBOX PASS
--   TEST's chains are replaced by copies of LIVE's (WF-07), with the same ids,
--   through copy_live_approval_chains(). The application calls the same function
--   after a TEST wipe and when a chain is saved in LIVE, so TEST keeps running
--   the chains LIVE runs. TEST tasks on the chains it replaces are closed.
--
-- Rerunnable: every DDL is guarded, and every data step checks the state it
-- changes before changing it.
-- ============================================================================

ALTER TABLE workflow_step ADD COLUMN IF NOT EXISTS approver_kind text NOT NULL DEFAULT 'ROLE';
ALTER TABLE workflow_step ADD COLUMN IF NOT EXISTS retired_at timestamptz;
ALTER TABLE workflow      ADD COLUMN IF NOT EXISTS retired_at timestamptz;
ALTER TABLE event_type    ADD COLUMN IF NOT EXISTS approval_needed boolean;
ALTER TABLE approval_task ADD COLUMN IF NOT EXISTS ceo_override boolean NOT NULL DEFAULT false;

DO $$
DECLARE
  r RECORD;
BEGIN
  -- The table-level UNIQUE (workflow_id, step_seq) from 0120, by discovery: its
  -- generated name predates several renames.
  FOR r IN
    SELECT c.conname FROM pg_constraint c
     WHERE c.conrelid = 'workflow_step'::regclass AND c.contype = 'u'
       AND (SELECT array_agg(a.attname::text ORDER BY a.attname)
              FROM unnest(c.conkey) k JOIN pg_attribute a
                ON a.attrelid = c.conrelid AND a.attnum = k) = ARRAY['step_seq', 'workflow_id']
  LOOP
    EXECUTE format('ALTER TABLE workflow_step DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;

  -- approval_task.status: the old CHECK would refuse CANCELLED. It goes, and
  -- the engine's own set (executor.js) is the rule from here (13791 rule).
  FOR r IN
    SELECT c.conname FROM pg_constraint c
     WHERE c.conrelid = 'approval_task'::regclass AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) ILIKE '%status%'
       AND pg_get_constraintdef(c.oid) NOT ILIKE '%CANCELLED%'
  LOOP
    EXECUTE format('ALTER TABLE approval_task DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS ux_workflow_step_live_seq
  ON workflow_step (workflow_id, step_seq) WHERE retired_at IS NULL;

CREATE TABLE IF NOT EXISTS workflow_version (
  workflow_version_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id         uuid NOT NULL REFERENCES workflow(workflow_id) ON DELETE CASCADE,
  version_no          integer NOT NULL,
  -- { name, is_active, steps: [{ step_seq, step_kind, approver_kind, role_id,
  --   scope_id, capability_code, min_amount_xaf, max_amount_xaf }] }
  snapshot            jsonb NOT NULL,
  change_note         text,
  -- Identity data lives in LIVE while this row may be written in TEST, so the
  -- person is kept by id and by name, with no foreign key (same reason as 0489).
  changed_by          uuid,
  changed_by_name     text,
  created_at          timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workflow_id, version_no)
);
CREATE INDEX IF NOT EXISTS ix_workflow_version_wf ON workflow_version (workflow_id, version_no DESC);
CREATE INDEX IF NOT EXISTS ix_approval_task_assigned_user ON approval_task (assigned_user_id) WHERE status = 'PENDING';

-- The payroll chain's own event, in both schemas (the TEST copy maps by key).
INSERT INTO event_type (key, module_key, name, description, is_security_critical, is_approvable)
VALUES ('payroll.submitted', 'MOD-17', 'Payroll run submitted for approval',
        'A computed payroll run was submitted. Its chain decides whether the run is approved.', false, true)
ON CONFLICT (key) DO NOTHING;

-- ── The TEST copy of LIVE's chains ─────────────────────────────────────────
-- Fully qualified on purpose: it always reads live.* and writes sandbox.*,
-- whatever the caller's search_path. p_workflow limits it to one chain (a save
-- in LIVE); NULL copies every chain and retires TEST's own.
CREATE OR REPLACE FUNCTION copy_live_approval_chains(p_workflow uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
AS $fn$
DECLARE
  w        RECORD;
  v_event  uuid;
  v_copied integer := 0;
BEGIN
  FOR w IN
    SELECT lw.*, let.key AS event_key
      FROM live.workflow lw
      JOIN live.event_type let ON let.event_type_id = lw.event_type_id
     WHERE lw.retired_at IS NULL
       AND (p_workflow IS NULL OR lw.workflow_id = p_workflow)
  LOOP
    SELECT event_type_id INTO v_event FROM sandbox.event_type WHERE key = w.event_key;
    IF v_event IS NULL THEN CONTINUE; END IF;

    INSERT INTO sandbox.workflow (workflow_id, event_type_id, name, is_active, created_at, updated_at, retired_at)
    VALUES (w.workflow_id, v_event, w.name, w.is_active, w.created_at, now(), NULL)
    ON CONFLICT (workflow_id) DO UPDATE
      SET event_type_id = EXCLUDED.event_type_id, name = EXCLUDED.name,
          is_active = EXCLUDED.is_active, retired_at = NULL;

    -- TEST steps LIVE no longer has: retired when a TEST task used them, else gone.
    UPDATE sandbox.workflow_step s SET retired_at = now()
     WHERE s.workflow_id = w.workflow_id AND s.retired_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM live.workflow_step l
                        WHERE l.workflow_step_id = s.workflow_step_id AND l.retired_at IS NULL)
       AND EXISTS (SELECT 1 FROM sandbox.approval_task t WHERE t.workflow_step_id = s.workflow_step_id);
    -- DESTRUCTIVE: TEST-only chain steps that no TEST approval ever used; LIVE is the source.
    DELETE FROM sandbox.workflow_step s
     WHERE s.workflow_id = w.workflow_id
       AND NOT EXISTS (SELECT 1 FROM live.workflow_step l
                        WHERE l.workflow_step_id = s.workflow_step_id AND l.retired_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM sandbox.approval_task t WHERE t.workflow_step_id = s.workflow_step_id);

    -- Move the survivors out of the way of the partial unique index, then write
    -- LIVE's order over them.
    UPDATE sandbox.workflow_step SET step_seq = -step_seq - 1000
     WHERE workflow_id = w.workflow_id AND retired_at IS NULL;
    INSERT INTO sandbox.workflow_step
           (workflow_step_id, workflow_id, step_seq, step_kind, role_id, capability_code, scope_id,
            min_amount_xaf, max_amount_xaf, approver_kind, retired_at)
    SELECT l.workflow_step_id, l.workflow_id, l.step_seq, l.step_kind, l.role_id, l.capability_code, l.scope_id,
           l.min_amount_xaf, l.max_amount_xaf, l.approver_kind, NULL
      FROM live.workflow_step l
     WHERE l.workflow_id = w.workflow_id AND l.retired_at IS NULL
    ON CONFLICT (workflow_step_id) DO UPDATE
      SET step_seq = EXCLUDED.step_seq, step_kind = EXCLUDED.step_kind, role_id = EXCLUDED.role_id,
          capability_code = EXCLUDED.capability_code, scope_id = EXCLUDED.scope_id,
          min_amount_xaf = EXCLUDED.min_amount_xaf, max_amount_xaf = EXCLUDED.max_amount_xaf,
          approver_kind = EXCLUDED.approver_kind, retired_at = NULL;

    INSERT INTO sandbox.workflow_version
           (workflow_version_id, workflow_id, version_no, snapshot, change_note, changed_by, changed_by_name, created_at)
    SELECT v.workflow_version_id, v.workflow_id, v.version_no, v.snapshot, v.change_note, v.changed_by, v.changed_by_name, v.created_at
      FROM live.workflow_version v
     WHERE v.workflow_id = w.workflow_id
    ON CONFLICT DO NOTHING;

    UPDATE sandbox.event_type s SET approval_needed = l.approval_needed
      FROM live.event_type l WHERE l.key = s.key AND s.event_type_id = v_event;

    v_copied := v_copied + 1;
  END LOOP;

  IF p_workflow IS NULL THEN
    -- TEST's own chains, which LIVE does not have.
    UPDATE sandbox.approval_task t
       SET status = 'CANCELLED', acted_at = now(),
           note = 'Closed when TEST took the approval chains LIVE runs.'
     WHERE t.status = 'PENDING'
       AND NOT EXISTS (SELECT 1 FROM live.workflow lw WHERE lw.workflow_id = t.workflow_id AND lw.retired_at IS NULL);
    UPDATE sandbox.workflow sw SET is_active = false, retired_at = now()
     WHERE sw.retired_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM live.workflow lw WHERE lw.workflow_id = sw.workflow_id AND lw.retired_at IS NULL)
       AND EXISTS (SELECT 1 FROM sandbox.approval_task t WHERE t.workflow_id = sw.workflow_id);
    -- DESTRUCTIVE: TEST-only chains no TEST approval ever used; LIVE's chains replace them (owner, 10/12/2026).
    DELETE FROM sandbox.workflow sw
     WHERE NOT EXISTS (SELECT 1 FROM live.workflow lw WHERE lw.workflow_id = sw.workflow_id AND lw.retired_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM sandbox.approval_task t WHERE t.workflow_id = sw.workflow_id);
    UPDATE sandbox.event_type s SET approval_needed = l.approval_needed
      FROM live.event_type l WHERE l.key = s.key;
  END IF;

  RETURN v_copied;
END
$fn$;

-- ── LIVE pass ──────────────────────────────────────────────────────────────
-- A function, because a NEW tenant meets it twice: its roles, event types and
-- sample chains are seeded AFTER the migrations, so on a fresh provision this
-- pass finds nothing to change and seeds/90992_seed_approval_chain_defaults.sql
-- calls it again once they exist. One definition, so both agree.
CREATE OR REPLACE FUNCTION apply_approval_chain_defaults()
RETURNS text[]
LANGUAGE plpgsql
AS $fn$
DECLARE
  v_ceo      uuid;
  v_event    uuid;
  v_wf       uuid;
  v_step     RECORD;
  v_count    integer;
  v_made     text[] := ARRAY[]::text[];
  v_waits    text[] := ARRAY[
    'payroll.submitted', 'leave_allowance.created', 'costing.submitted', 'invoice.issued',
    'disbursal.requested', 'disbursal.validated', 'po.issued', 'pr.submitted',
    'supplier_invoice.matched'
  ];
  r          RECORD;
BEGIN
  -- LIVE only. TEST takes LIVE's chains through copy_live_approval_chains().
  IF current_schema() = 'sandbox' THEN
    RETURN v_made;
  END IF;

  -- Not seeded yet (a fresh provision, where roles and event types arrive with
  -- the seeds): nothing here can be decided, so nothing is touched, and the
  -- seed runs this again.
  SELECT role_id INTO v_ceo FROM role WHERE code = 'CEO' LIMIT 1;
  IF v_ceo IS NULL THEN
    RAISE NOTICE '[15110] %: no CEO role yet; approval chain defaults wait for the seeds.', current_schema();
    RETURN v_made;
  END IF;

  -- 0. A role step with no role: on a new tenant 0467 makes the Leave request
  --    chain before the roles are seeded, so its step reached nobody. It takes
  --    the role 0506 would have chosen.
  UPDATE workflow_step s
     SET role_id = (SELECT role_id FROM role
                     ORDER BY (CASE WHEN code = 'HR_MANAGER' THEN 0
                                    WHEN code = 'MANAGEMENT' THEN 1
                                    WHEN code = 'CEO'        THEN 2
                                    ELSE 3 END), is_system DESC
                     LIMIT 1)
   WHERE s.role_id IS NULL AND s.approver_kind = 'ROLE' AND s.retired_at IS NULL;

  -- 6a. History starts from the chains as they stand, before anything below.
  INSERT INTO workflow_version (workflow_id, version_no, snapshot, change_note, changed_by_name)
  SELECT w.workflow_id, 1,
         jsonb_build_object(
           'name', w.name, 'is_active', w.is_active,
           'steps', COALESCE((
             SELECT jsonb_agg(jsonb_build_object(
                      'step_seq', s.step_seq, 'step_kind', s.step_kind, 'approver_kind', s.approver_kind,
                      'role_id', s.role_id, 'scope_id', s.scope_id, 'capability_code', s.capability_code,
                      'min_amount_xaf', s.min_amount_xaf, 'max_amount_xaf', s.max_amount_xaf)
                    ORDER BY s.step_seq)
               FROM workflow_step s WHERE s.workflow_id = w.workflow_id AND s.retired_at IS NULL), '[]'::jsonb)),
         'The chain as it stood before the approval chains were rebuilt.', 'Praxis'
    FROM workflow w
   WHERE w.retired_at IS NULL
     AND NOT EXISTS (SELECT 1 FROM workflow_version v WHERE v.workflow_id = w.workflow_id)
  ON CONFLICT (workflow_id, version_no) DO NOTHING;

  -- 1. Payroll moves to its own event.
  SELECT event_type_id INTO v_event FROM event_type WHERE key = 'payroll.submitted';
  IF v_event IS NOT NULL AND NOT EXISTS (SELECT 1 FROM workflow WHERE event_type_id = v_event AND retired_at IS NULL) THEN
    UPDATE workflow w SET event_type_id = v_event
      FROM event_type et
     WHERE et.event_type_id = w.event_type_id AND et.key = 'payroll.status_changed' AND w.retired_at IS NULL;
  END IF;
  UPDATE event_type SET approval_needed = false
   WHERE key IN ('payroll.status_changed', 'payroll.computed')
     AND NOT EXISTS (SELECT 1 FROM workflow w WHERE w.event_type_id = event_type.event_type_id
                      AND w.is_active AND w.retired_at IS NULL);

  -- Plain names: no dash, no "(default)", no "(sample)".
  UPDATE workflow w SET name = CASE et.key
           WHEN 'payroll.submitted'        THEN 'Payroll run'
           WHEN 'leave_allowance.created'  THEN 'Leave request'
           WHEN 'costing.submitted'        THEN 'Costing'
           WHEN 'invoice.issued'           THEN 'Final invoice'
           WHEN 'disbursal.requested'      THEN 'Cash request'
           WHEN 'disbursal.validated'      THEN 'Cash request, second approval'
           WHEN 'disbursal.approved'       THEN 'Cash request, before payment'
           WHEN 'po.issued'                THEN 'Purchase order'
           WHEN 'pr.submitted'             THEN 'Purchase request'
           WHEN 'supplier_invoice.matched' THEN 'Supplier invoice'
           ELSE regexp_replace(regexp_replace(w.name, '\s*[—–-]+\s*approval \(default\)$', ''), '\s*\((default|sample)\)$', '')
         END
    FROM event_type et
   WHERE et.event_type_id = w.event_type_id AND w.retired_at IS NULL
     AND (w.name ~ '\((default|sample)\)$' OR w.name LIKE '%—%' OR et.key = 'payroll.submitted');

  -- 2. Every waiting event has an active chain.
  IF v_ceo IS NULL THEN
    RAISE WARNING '[15110] %: no CEO role, so no default approval chains were created.', current_schema();
  ELSE
    FOR r IN
      SELECT et.event_type_id, et.key FROM event_type et
       WHERE et.key::text = ANY (v_waits) AND et.is_approvable
         -- Not decided yet: a "needs no approval" the owner chose is kept.
         AND et.approval_needed IS NULL
         AND NOT EXISTS (SELECT 1 FROM workflow w WHERE w.event_type_id = et.event_type_id
                          AND w.is_active AND w.retired_at IS NULL)
    LOOP
      SELECT workflow_id INTO v_wf FROM workflow
       WHERE event_type_id = r.event_type_id AND retired_at IS NULL
       ORDER BY created_at DESC LIMIT 1;
      IF v_wf IS NULL THEN
        INSERT INTO workflow (event_type_id, name, is_active)
        VALUES (r.event_type_id, CASE r.key
                  WHEN 'payroll.submitted'        THEN 'Payroll run'
                  WHEN 'leave_allowance.created'  THEN 'Leave request'
                  WHEN 'costing.submitted'        THEN 'Costing'
                  WHEN 'invoice.issued'           THEN 'Final invoice'
                  WHEN 'disbursal.requested'      THEN 'Cash request'
                  WHEN 'disbursal.validated'      THEN 'Cash request, second approval'
                  WHEN 'po.issued'                THEN 'Purchase order'
                  WHEN 'pr.submitted'             THEN 'Purchase request'
                  ELSE 'Supplier invoice' END, true)
        ON CONFLICT DO NOTHING
        RETURNING workflow_id INTO v_wf;
      ELSE
        UPDATE workflow_step SET retired_at = now()
         WHERE workflow_id = v_wf AND retired_at IS NULL
           AND EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_step_id = workflow_step.workflow_step_id);
        -- DESTRUCTIVE: steps of an inactive sample chain that no approval ever used; replaced by one CEO step (owner, 10/12/2026).
        DELETE FROM workflow_step s
         WHERE s.workflow_id = v_wf AND s.retired_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM approval_task t WHERE t.workflow_step_id = s.workflow_step_id);
        UPDATE workflow SET is_active = true WHERE workflow_id = v_wf;
      END IF;
      INSERT INTO workflow_step (workflow_id, step_seq, step_kind, role_id, approver_kind)
      VALUES (v_wf, 1, 'APPROVE', v_ceo, 'ROLE')
      ON CONFLICT DO NOTHING;
      v_made := v_made || r.key::text;
      INSERT INTO workflow_version (workflow_id, version_no, snapshot, change_note, changed_by_name)
      SELECT v_wf, COALESCE(MAX(v.version_no), 0) + 1,
             jsonb_build_object('name', (SELECT name FROM workflow WHERE workflow_id = v_wf), 'is_active', true,
               'steps', jsonb_build_array(jsonb_build_object(
                 'step_seq', 1, 'step_kind', 'APPROVE', 'approver_kind', 'ROLE', 'role_id', v_ceo,
                 'scope_id', NULL, 'capability_code', NULL, 'min_amount_xaf', NULL, 'max_amount_xaf', NULL))),
             'Switched on with one step, CEO / Executive (owner decision, 10/12/2026).', 'Praxis'
        FROM workflow_version v WHERE v.workflow_id = v_wf
      ON CONFLICT (workflow_id, version_no) DO NOTHING;
    END LOOP;
  END IF;

  -- 2b. Every approvable event is classified.
  UPDATE event_type et SET approval_needed = EXISTS (
           SELECT 1 FROM workflow w WHERE w.event_type_id = et.event_type_id AND w.is_active AND w.retired_at IS NULL)
   WHERE et.is_approvable AND et.approval_needed IS NULL;

  -- 3. Cash request: Line manager, then CEO.
  SELECT w.workflow_id INTO v_wf
    FROM workflow w JOIN event_type et ON et.event_type_id = w.event_type_id
   WHERE et.key = 'disbursal.requested' AND w.is_active AND w.retired_at IS NULL
   ORDER BY w.created_at DESC LIMIT 1;
  IF v_wf IS NOT NULL AND v_ceo IS NOT NULL THEN
    SELECT count(*) INTO v_count FROM workflow_step WHERE workflow_id = v_wf AND retired_at IS NULL;
    SELECT * INTO v_step FROM workflow_step WHERE workflow_id = v_wf AND retired_at IS NULL LIMIT 1;
    IF v_count = 1 AND v_step.role_id = v_ceo AND v_step.approver_kind = 'ROLE'
       AND v_step.min_amount_xaf IS NULL AND v_step.max_amount_xaf IS NULL THEN
      UPDATE workflow_step SET step_seq = 2 WHERE workflow_step_id = v_step.workflow_step_id;
      INSERT INTO workflow_step (workflow_id, step_seq, step_kind, role_id, approver_kind)
      VALUES (v_wf, 1, 'APPROVE', NULL, 'LINE_MANAGER')
      ON CONFLICT DO NOTHING;
      INSERT INTO workflow_version (workflow_id, version_no, snapshot, change_note, changed_by_name)
      SELECT v_wf, COALESCE(MAX(v.version_no), 0) + 1,
             jsonb_build_object('name', (SELECT name FROM workflow WHERE workflow_id = v_wf), 'is_active', true,
               'steps', jsonb_build_array(
                 jsonb_build_object('step_seq', 1, 'step_kind', 'APPROVE', 'approver_kind', 'LINE_MANAGER', 'role_id', NULL,
                   'scope_id', NULL, 'capability_code', NULL, 'min_amount_xaf', NULL, 'max_amount_xaf', NULL),
                 jsonb_build_object('step_seq', 2, 'step_kind', v_step.step_kind, 'approver_kind', 'ROLE', 'role_id', v_ceo,
                   'scope_id', v_step.scope_id, 'capability_code', v_step.capability_code,
                   'min_amount_xaf', NULL, 'max_amount_xaf', NULL))),
             'Line manager first, then the CEO (owner decision Q11, 10/12/2026).', 'Praxis'
        FROM workflow_version v WHERE v.workflow_id = v_wf
      ON CONFLICT (workflow_id, version_no) DO NOTHING;
      v_made := v_made || 'disbursal.requested (line manager)'::text;
    END IF;
  END IF;

  -- 4. Sick leave needs no document; Maternity keeps one.
  UPDATE leave_type SET requires_document = false WHERE code = 'SICK' AND requires_document;
  UPDATE leave_type SET requires_document = true WHERE code = 'MATERNITY' AND NOT requires_document;

  -- 5. Leave approvals still waiting on a request that is not.
  UPDATE approval_task t
     SET status = 'CANCELLED', acted_at = now(), note = 'Closed because the request is no longer waiting.'
    FROM leave_request lr
   WHERE t.status = 'PENDING'
     AND t.entity_ref = 'leave_allowance:' || lr.leave_request_id::text
     AND lr.status <> 'REQUESTED';

  IF array_length(v_made, 1) > 0 THEN
    RAISE NOTICE '[15110] %: approval chains switched on or changed: %', current_schema(), array_to_string(v_made, ', ');
  END IF;

  RETURN v_made;
END
$fn$;

SELECT apply_approval_chain_defaults();

-- ── SANDBOX pass: TEST takes LIVE's chains ─────────────────────────────────
DO $$
DECLARE
  v_n integer;
BEGIN
  IF current_schema() IS DISTINCT FROM 'sandbox' THEN
    RETURN;
  END IF;
  -- On a brand new tenant LIVE has no chains yet and this copies nothing.
  IF to_regclass('live.workflow_version') IS NULL THEN
    RETURN;
  END IF;
  v_n := copy_live_approval_chains(NULL);
  RAISE NOTICE '[15110] sandbox: copied % approval chain(s) from LIVE', v_n;
END $$;

-- DOWN
-- Data changes are not undone by hand: restore the pre-deploy dump if needed.
-- The schema half, in order:
-- DROP FUNCTION IF EXISTS copy_live_approval_chains(uuid);
-- DROP TABLE IF EXISTS workflow_version;
-- DROP INDEX IF EXISTS ux_workflow_step_live_seq;
-- DROP INDEX IF EXISTS ix_approval_task_assigned_user;
-- UPDATE approval_task SET status = 'SKIPPED' WHERE status = 'CANCELLED';
-- ALTER TABLE approval_task ADD CONSTRAINT approval_task_status_check
--   CHECK (status IN ('PENDING','VALIDATED','APPROVED','REJECTED','SKIPPED'));
-- ALTER TABLE workflow_step ADD CONSTRAINT workflow_step_workflow_id_step_seq_key UNIQUE (workflow_id, step_seq);
-- ALTER TABLE approval_task DROP COLUMN IF EXISTS ceo_override;
-- ALTER TABLE event_type DROP COLUMN IF EXISTS approval_needed;
-- ALTER TABLE workflow DROP COLUMN IF EXISTS retired_at;
-- ALTER TABLE workflow_step DROP COLUMN IF EXISTS retired_at;
-- ALTER TABLE workflow_step DROP COLUMN IF EXISTS approver_kind;
-- DELETE FROM event_type WHERE key = 'payroll.submitted';
