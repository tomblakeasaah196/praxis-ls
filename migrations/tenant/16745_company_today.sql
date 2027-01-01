-- ============================================================================
-- TENANT DB 16745: today, where the company works (APP-21).
--
-- The database keeps the world clock, so CURRENT_DATE is the day before between
-- midnight and one in the morning in Douala. An invoice was a day less late, a
-- month began an hour late and a record with no day chosen was dated the day
-- before. Every query that asks what day it is now asks company_today(), which
-- reads the company's time zone (Settings, hr.timezone) as companyToday() does in
-- services/documents/numbering.service.js; the two change together.
--
-- A zone nobody knows reads as Douala, as there: a typing slip in a setting must
-- not stop every list. `p_at` is for asking about another moment (the tests).
--
-- Columns that take "today" by themselves take the same one. No row is changed.
-- Rerunnable.
-- ============================================================================

CREATE OR REPLACE FUNCTION company_today(p_at timestamptz DEFAULT now()) RETURNS date
LANGUAGE plpgsql STABLE AS $fn$
DECLARE
  zone text := (SELECT btrim(value #>> '{}') FROM setting WHERE section = 'hr' AND key = 'timezone');
BEGIN
  RETURN (p_at AT TIME ZONE COALESCE(NULLIF(zone, ''), 'Africa/Douala'))::date;
EXCEPTION WHEN invalid_parameter_value THEN
  RETURN (p_at AT TIME ZONE 'Africa/Douala')::date;
END
$fn$;

COMMENT ON FUNCTION company_today(timestamptz) IS
  'Today where the company works (hr.timezone, else Africa/Douala). Use it where a query would say CURRENT_DATE.';

ALTER TABLE tax_code                   ALTER COLUMN effective_from SET DEFAULT company_today();
ALTER TABLE work_order                 ALTER COLUMN opened_on      SET DEFAULT company_today();
ALTER TABLE hr_sanction                ALTER COLUMN effective_date SET DEFAULT company_today();
ALTER TABLE payment_receipt            ALTER COLUMN received_on    SET DEFAULT company_today();
ALTER TABLE expense_rate               ALTER COLUMN effective_from SET DEFAULT company_today();
ALTER TABLE cash_count                 ALTER COLUMN counted_on     SET DEFAULT company_today();
ALTER TABLE regie_advance              ALTER COLUMN issued_on      SET DEFAULT company_today();
ALTER TABLE regie_retirement           ALTER COLUMN retired_on     SET DEFAULT company_today();
ALTER TABLE purchase_order_payment     ALTER COLUMN paid_on        SET DEFAULT company_today();
ALTER TABLE supplier_invoice_payment   ALTER COLUMN paid_on        SET DEFAULT company_today();
ALTER TABLE cash_request_payment       ALTER COLUMN paid_on        SET DEFAULT company_today();
ALTER TABLE office_expense             ALTER COLUMN expense_date   SET DEFAULT company_today();
ALTER TABLE salary_advance_request     ALTER COLUMN requested_on   SET DEFAULT company_today();
ALTER TABLE advance                    ALTER COLUMN received_on    SET DEFAULT company_today();
ALTER TABLE costing_nudge              ALTER COLUMN sent_on        SET DEFAULT company_today();
ALTER TABLE treasury_account_signatory ALTER COLUMN effective_from SET DEFAULT company_today();
ALTER TABLE debt_repayment             ALTER COLUMN paid_on        SET DEFAULT company_today();

-- VERIFY: no row.
--   SELECT table_name, column_name FROM information_schema.columns
--    WHERE table_schema = current_schema() AND column_default ILIKE '%current_date%';
--
-- DOWN (after the release that asks company_today() is rolled back)
-- ALTER TABLE tax_code                   ALTER COLUMN effective_from SET DEFAULT CURRENT_DATE;
-- ALTER TABLE work_order                 ALTER COLUMN opened_on      SET DEFAULT CURRENT_DATE;
-- ALTER TABLE hr_sanction                ALTER COLUMN effective_date SET DEFAULT CURRENT_DATE;
-- ALTER TABLE payment_receipt            ALTER COLUMN received_on    SET DEFAULT CURRENT_DATE;
-- ALTER TABLE expense_rate               ALTER COLUMN effective_from SET DEFAULT CURRENT_DATE;
-- ALTER TABLE cash_count                 ALTER COLUMN counted_on     SET DEFAULT CURRENT_DATE;
-- ALTER TABLE regie_advance              ALTER COLUMN issued_on      SET DEFAULT CURRENT_DATE;
-- ALTER TABLE regie_retirement           ALTER COLUMN retired_on     SET DEFAULT CURRENT_DATE;
-- ALTER TABLE purchase_order_payment     ALTER COLUMN paid_on        SET DEFAULT CURRENT_DATE;
-- ALTER TABLE supplier_invoice_payment   ALTER COLUMN paid_on        SET DEFAULT CURRENT_DATE;
-- ALTER TABLE cash_request_payment       ALTER COLUMN paid_on        SET DEFAULT CURRENT_DATE;
-- ALTER TABLE office_expense             ALTER COLUMN expense_date   SET DEFAULT CURRENT_DATE;
-- ALTER TABLE salary_advance_request     ALTER COLUMN requested_on   SET DEFAULT CURRENT_DATE;
-- ALTER TABLE advance                    ALTER COLUMN received_on    SET DEFAULT CURRENT_DATE;
-- ALTER TABLE costing_nudge              ALTER COLUMN sent_on        SET DEFAULT CURRENT_DATE;
-- ALTER TABLE treasury_account_signatory ALTER COLUMN effective_from SET DEFAULT CURRENT_DATE;
-- ALTER TABLE debt_repayment             ALTER COLUMN paid_on        SET DEFAULT CURRENT_DATE;
-- DROP FUNCTION IF EXISTS company_today(timestamptz);
