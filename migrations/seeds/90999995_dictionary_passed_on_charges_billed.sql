-- ============================================================================
-- SEED (per tenant schema): 90999995 a cost passed on to the client starts billed
-- (E2E-75; owner decision, 23/12/2026).
--
-- WHY. A quotation and an invoice now refuse a charge whose Billable is off
-- (billed-charges.js). Ten costs that are paid for the client and passed on to
-- them were seeded with it off, so a new company would have carried them itself
-- without having decided to. Clients pay what is spent for them: these ten start
-- billed, like the other 143.
--
-- LEFT OFF ON PURPOSE. #D151 Facility Payment (Client Account) is never billed,
-- and neither are the company's own costs (#E009, #E030, #E045 and the rest).
--
-- A COMPANY'S OWN CHANGE IS LEFT ALONE. A row is touched only while it still has
-- the code, the direction and a seeded name, and has the Sale rule a billed line
-- needs. A charge a company renamed, or gave another nature, keeps its flag.
--
-- WHY A NEW SEED, NOT AN EDIT TO 9080 / 9082. Those have run on every tenant and
-- check-migration-idempotency forbids changing them. A new tenant runs every
-- seed in order, so this one runs after 909996 has renamed the lines; both names
-- are matched all the same.
--
-- IDEMPOTENT: it looks for the flag that is off; a second run finds none. Run on
-- both schemas (live and sandbox) like every seed.
-- ============================================================================

UPDATE dictionary_item di
   SET is_billable = true
  FROM (VALUES
  ('#D020', 'Container Cleaning', 'Container Cleaning'),
  ('#D040', 'Delivery at Destination', 'Delivery at Destination'),
  ('#D084', 'Origin Charges', 'Origin Charges'),
  ('#D106', 'Stamp Duty', 'Stamp Duty'),
  ('#D127', 'Bank Caution — Client Account', 'Bank Caution (Client Account)'),
  ('#D129', 'Embassy Caution — Client Account', 'Embassy Caution (Client Account)'),
  ('#D150', 'Driver Allowance — Client Account', 'Driver Allowance (Client Account)'),
  ('#D152', 'GPS and Tracking — Client Account', 'GPS and Tracking (Client Account)'),
  ('#D153', 'Gate-Pass Fee — Client Account', 'Gate-Pass Fee (Client Account)'),
  ('#D158', 'Telephony — Client Account', 'Telephony (Client Account)')
  ) AS b(code, seeded_en, renamed_en)
 WHERE di.code::text = b.code
   AND di.direction = 'DISBURSEMENT'
   AND di.is_billable = false
   AND di.label_en IN (b.seeded_en, b.renamed_en)
   AND EXISTS (SELECT 1 FROM posting_rule pr
                WHERE pr.dictionary_item_id = di.dictionary_item_id AND pr.applies_context = 'sale');

-- ============================================================================
-- VERIFY
--   SELECT code, label_en FROM dictionary_item
--    WHERE direction = 'DISBURSEMENT' AND NOT is_billable;   -- #D151 only, as seeded
--
-- DOWN
--   -- UPDATE dictionary_item SET is_billable = false
--   --  WHERE direction = 'DISBURSEMENT' AND code::text IN
--   --        ('#D020', '#D040', '#D084', '#D106', '#D127', '#D129', '#D150', '#D152', '#D153', '#D158');
-- ============================================================================
