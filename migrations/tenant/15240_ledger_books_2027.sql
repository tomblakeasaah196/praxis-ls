-- ============================================================================
-- TENANT DB — 15240 The books exist: OHADA journals and the 2027 months for
-- every company (PAY-02, owner decision of 10/12/2026: "the books start in
-- 2027, not 2026").
--
-- On 10/12/2026 LIVE and TEST each held 171 accounts and NO journal, NO
-- accounting period and NO journal entry, so nothing could post: the November
-- TEST payroll reached Paid with "No journal for OD". Before this file the only
-- thing that ever created a journal was the optional TEST demo seed
-- (scripts/tenant/seed-sandbox.sql).
--
--   ledger_open_year(schema, entity, year)
--       The OHADA day-books (KB §3: Ventes, Achats, Banque, Caisse, Paie,
--       Opérations diverses, plus À nouveaux for the opening balances) and the
--       twelve monthly periods of `year`, OPEN. Monthly, because a period is
--       closed month by month (financial_statement.closePeriod). Idempotent:
--       a journal or a month that exists is left alone, and a month that would
--       overlap any period the company already has (an older yearly period) is
--       skipped rather than doubled.
--
--       The schema is a PARAMETER and every statement names it. A write to
--       live.corporate_entity is copied into sandbox.corporate_entity by the
--       14250 trigger on the LIVE session, so an unqualified INSERT in the
--       sandbox trigger below would resolve against LIVE's search_path and
--       write the TEST company's books into LIVE.
--
--   trg_entity_open_books
--       A new company (LIVE, TEST, a new tenant, a rebuilt TEST) gets its
--       journals and the months of its first year: 2027 until 2027, then the
--       current year. Next years come from the ledger-year job, every day from
--       1 December (src/jobs/handlers/ledger-year.js).
--
--   backfill
--       Every company that exists today gets the journals and 2027. No 2026
--       month is created: a payroll month before the books start is paid
--       without a ledger entry and says so (payroll.service, PAY-01).
-- ============================================================================

CREATE OR REPLACE FUNCTION ledger_open_year(p_schema text, p_entity uuid, p_year integer)
RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  m        integer;
  v_from   date;
  v_to     date;
  v_added  integer;
  v_months integer := 0;
BEGIN
  IF p_entity IS NULL OR p_year IS NULL THEN
    RETURN 0;
  END IF;

  EXECUTE format(
    $q$INSERT INTO %I.journal (code, name, entity_id) VALUES
         ('VT',   'Ventes',               $1),
         ('AC',   'Achats',               $1),
         ('BQ',   'Banque',               $1),
         ('CA',   'Caisse',               $1),
         ('PAIE', 'Paie',                 $1),
         ('OD',   'Opérations diverses',  $1),
         ('AN',   'À nouveaux',           $1)
       ON CONFLICT (entity_id, code) DO NOTHING$q$,
    p_schema)
  USING p_entity;

  FOR m IN 1..12 LOOP
    v_from := make_date(p_year, m, 1);
    v_to := (v_from + interval '1 month' - interval '1 day')::date;
    EXECUTE format(
      $q$INSERT INTO %I.accounting_period (entity_id, code, starts_on, ends_on, status)
         SELECT $1, $2, $3, $4, 'OPEN'
          WHERE NOT EXISTS (
                SELECT 1 FROM %I.accounting_period p
                 WHERE p.entity_id = $1
                   AND p.starts_on <= $4 AND p.ends_on >= $3)
         ON CONFLICT (entity_id, code) DO NOTHING$q$,
      p_schema, p_schema)
    USING p_entity, to_char(v_from, 'YYYY-MM'), v_from, v_to;
    GET DIAGNOSTICS v_added = ROW_COUNT;
    v_months := v_months + v_added;
  END LOOP;

  RETURN v_months;
END
$$;

CREATE OR REPLACE FUNCTION entity_open_books() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM ledger_open_year(
    TG_TABLE_SCHEMA,
    NEW.entity_id,
    GREATEST(2027, EXTRACT(YEAR FROM CURRENT_DATE)::integer));
  RETURN NEW;
END
$$;

CREATE OR REPLACE TRIGGER trg_entity_open_books AFTER INSERT ON corporate_entity
  FOR EACH ROW EXECUTE FUNCTION entity_open_books();

SELECT ledger_open_year(current_schema(), entity_id, 2027) FROM corporate_entity;

-- DOWN
-- DROP TRIGGER IF EXISTS trg_entity_open_books ON corporate_entity;
-- DROP FUNCTION IF EXISTS entity_open_books();
-- DROP FUNCTION IF EXISTS ledger_open_year(text, uuid, integer);
-- The journals and periods it created stay: they hold entries once anything
-- has posted. With nothing posted they can be removed by hand:
-- DELETE FROM accounting_period p WHERE p.code LIKE '2027-%'
--    AND NOT EXISTS (SELECT 1 FROM journal_entry e WHERE e.period_id = p.period_id);
