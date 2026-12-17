-- ============================================================================
-- SEED (per tenant schema) — 9099992 Air Freight in the Financial Dictionary,
-- priced per chargeable kg (end-to-end test of 17 Dec 2026).
--
-- The dictionary had an Air Waybill fee but no line for the freight itself, so
-- an air costing had nothing to price the airline's charge with, and no unit
-- for what airlines bill by: the CHARGEABLE weight, the higher of the actual
-- weight and the volume weight (1 m³ = 167 kg).
--
-- A SEED, NOT A MIGRATION, for the reason 90995 gives: on a new tenant the
-- migrations run before the dictionary is seeded (9080/9082), so a migration
-- would find nothing to sit beside. The name sorts after 9080, 9082, 90995,
-- 90996 (client headings, whose FREIGHT_CARRIER heading this uses) and
-- 909996, and inside the /^90/ tenant-seed glob (migrator.js).
--
-- What it adds, matching what the company created in its LIVE dictionary that
-- day (so on that schema every step below finds its row and does nothing,
-- bar the two repairs in step 6):
--
--   1. A UNIT, KG_CHARGEABLE ("Chargeable kg" / "Kg taxable"). Suggest Charges
--      reads its quantity from the file's chargeable weight
--      (costing.suggest.chargeableWeight).
--   2. Account 6133 "Transport aérien tiers", the air slot beside 6131 (road)
--      and 6132 (rail) under 613, which the posting suggestion proposed.
--   3. Three lines, one service charged three ways, linked as siblings so a
--      picker shows "Air Freight" once and asks how it is charged:
--        Air Freight                  REVENUE       bought and resold, our margin
--        Air Freight (Client Account) DISBURSEMENT  paid for the client, at cost
--        Air Freight (Own Cost)       EXPENSE       our own cost, not billed
--      Each takes the lowest free code of its letter, the rule
--      financial_dictionary.repo.nextCode follows.
--   4. Their posting rules: revenue 4111 → 7061 with output VAT; the débours
--      pair 4731 → 4011 / 4111 → 4731 with no VAT; own cost 6133 → 4011 with
--      recoverable transport VAT.
--   5. On the BASIC list of Air Freight Import, Air Freight Export and
--      End-to-End Air Freight.
--   6. Two repairs of the LIVE rows: 6133 was created without its parent 613
--      (the form's parent lookup read only the first 50 accounts), and the
--      revenue and own-cost lines kept the form's hidden "show the supplier's
--      VAT" default, which only a disbursement may carry.
--
-- IDEMPOTENT. A line is matched by its English name; a rule by its line and
-- side; a link by its pair; the repairs only touch a value still wrong. A
-- second run changes nothing. A tenant whose chart lacks an account a rule
-- needs gets the line without that rule rather than an error.
-- ============================================================================

-- ── 1. The unit ──────────────────────────────────────────────────────────────
INSERT INTO dictionary_ref (kind, code, name_fr, name_en, sort_order, is_system)
VALUES ('UNIT', 'KG_CHARGEABLE', 'Kg taxable', 'Chargeable kg', 100, true)
ON CONFLICT (kind, code) DO NOTHING;

-- ── 2. Account 6133, under 613 ───────────────────────────────────────────────
INSERT INTO chart_of_accounts (code, parent_code, label_fr, label_en, class, normal_balance, is_postable, requires_analytic)
SELECT '6133', '613', 'Transport aérien tiers', 'Third-party air transport', 6, 'D', true, true
 WHERE EXISTS (SELECT 1 FROM chart_of_accounts WHERE code = '613')
ON CONFLICT (code) DO NOTHING;

-- ── 3. The three lines ──────────────────────────────────────────────────────
DO $$
DECLARE
  heading  uuid := (SELECT ref_id FROM dictionary_ref
                     WHERE kind = 'CLIENT_HEADING' AND code = 'FREIGHT_CARRIER' LIMIT 1);
  grp      uuid;
  r        record;
  letter   text;
  n        int;
BEGIN
  -- One sibling group for the three: the one a line of the set already has,
  -- else a new one.
  SELECT sibling_group INTO grp
    FROM dictionary_item
   WHERE lower(btrim(label_en)) IN ('air freight', 'air freight (client account)', 'air freight (own cost)')
     AND sibling_group IS NOT NULL
   LIMIT 1;
  IF grp IS NULL THEN grp := gen_random_uuid(); END IF;

  FOR r IN
    SELECT * FROM (VALUES
      ('Air Freight', 'Fret Aérien', 'REVENUE', 'service', false, true,
       'Fret aérien acheté auprès de la compagnie aérienne et revendu au client avec notre marge, facturé comme notre propre service. Air freight bought from the airline and resold to the client with our margin, billed as our own service. Priced per chargeable kg: the higher of the actual weight and the volume weight.',
       false),
      ('Air Freight (Client Account)', 'Fret Aérien (pour compte client)', 'DISBURSEMENT', 'disbursement', true, true,
       'Fret aérien facturé par la compagnie aérienne, aéroport de départ à aéroport d''arrivée, refacturé au client au coût. Air freight charged by the airline, departure airport to arrival airport, re-billed to the client at cost. Priced per chargeable kg: the higher of the actual weight and the volume weight.',
       true),
      ('Air Freight (Own Cost)', 'Fret Aérien (charge propre)', 'EXPENSE', 'overhead', false, false,
       'Fret aérien payé à la compagnie aérienne comme notre propre charge, non refacturé en ligne séparée. Air freight paid to the airline as our own cost, not re-billed as its own line. Priced per chargeable kg: the higher of the actual weight and the volume weight.',
       false)
    ) AS v(label_en, label_fr, direction, category, is_disb, billable, description, vat_transparent)
  LOOP
    IF EXISTS (SELECT 1 FROM dictionary_item WHERE lower(btrim(label_en)) = lower(r.label_en)) THEN
      CONTINUE;
    END IF;
    letter := CASE r.direction WHEN 'REVENUE' THEN 'R' WHEN 'EXPENSE' THEN 'E' ELSE 'D' END;
    SELECT MIN(g) INTO n
      FROM generate_series(1, (
             SELECT COALESCE(MAX((substring(code::text FROM 3))::int), 0) + 1
               FROM dictionary_item WHERE code::text ~ ('^#' || letter || '[0-9]+$'))) g
     WHERE NOT EXISTS (
       SELECT 1 FROM dictionary_item
        WHERE code::text ~ ('^#' || letter || '[0-9]+$')
          AND (substring(code::text FROM 3))::int = g);
    INSERT INTO dictionary_item (
      code, label_en, label_fr, description, category, direction,
      is_disbursement, is_billable, applicability_mode, subcategory,
      unit_of_measure, proof_source, provider_kind, requires_justification,
      receipt_requirement, disbursement_vat_transparent, varies_by_equipment,
      pricing_mode, client_heading_ref_id, sibling_group)
    VALUES (
      '#' || letter || lpad(n::text, 3, '0'), r.label_en, r.label_fr, r.description, r.category, r.direction,
      r.is_disb, r.billable, 'SERVICE_SCOPED', 'AIR_FREIGHT',
      'KG_CHARGEABLE', 'CARRIER_AIRLINE', 'SHIPPING_LINE', true,
      'ALWAYS_REQUIRED', r.vat_transparent, false,
      'FLAT', heading, grp);
    RAISE NOTICE '9099992: added % %', '#' || letter || lpad(n::text, 3, '0'), r.label_en;
  END LOOP;
END $$;

-- ── 4. Posting rules, one per line and side, only where none exists ─────────
INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement)
SELECT di.dictionary_item_id, x.ctx, x.debit, x.credit,
       (SELECT tax_code_id FROM tax_code WHERE code = x.tax ORDER BY effective_from DESC LIMIT 1),
       x.is_disb
  FROM (VALUES
    ('air freight',                  'sale',     '4111', '7061', 'TVA_STD',             false),
    ('air freight (client account)', 'purchase', '4731', '4011', NULL,                  true),
    ('air freight (client account)', 'sale',     '4111', '4731', NULL,                  true),
    ('air freight (own cost)',       'purchase', '6133', '4011', 'TVA_INPUT_TRANSPORT', false)
  ) AS x(label, ctx, debit, credit, tax, is_disb)
  JOIN dictionary_item di ON lower(btrim(di.label_en)) = x.label
 WHERE EXISTS (SELECT 1 FROM chart_of_accounts WHERE code = x.debit)
   AND EXISTS (SELECT 1 FROM chart_of_accounts WHERE code = x.credit)
   AND NOT EXISTS (SELECT 1 FROM posting_rule pr
                    WHERE pr.dictionary_item_id = di.dictionary_item_id AND pr.applies_context = x.ctx)
ON CONFLICT DO NOTHING;

-- ── 5. On the BASIC list of the three air services ──────────────────────────
INSERT INTO service_type_dictionary_item (service_type_id, dictionary_item_id, tier, sort_order)
SELECT st.service_type_id, di.dictionary_item_id, 'BASIC', 100
  FROM dictionary_item di
  JOIN service_type st ON st.key IN ('AIR_FREIGHT_IMPORT', 'AIR_FREIGHT_EXPORT', 'END_TO_END_AIR_FREIGHT')
 WHERE lower(btrim(di.label_en)) IN ('air freight', 'air freight (client account)', 'air freight (own cost)')
ON CONFLICT (service_type_id, dictionary_item_id) DO NOTHING;

-- ── 6. Repairs of the rows made in the app ──────────────────────────────────
-- 6133 under 613, with its English name, analytic like 6131 and 6132 — the
-- last only while nothing has been posted to it.
UPDATE chart_of_accounts c
   SET parent_code = '613'
 WHERE c.code = '6133' AND c.parent_code IS NULL
   AND EXISTS (SELECT 1 FROM chart_of_accounts WHERE code = '613');
UPDATE chart_of_accounts SET label_en = 'Third-party air transport'
 WHERE code = '6133' AND label_en IS NULL;
UPDATE chart_of_accounts c SET requires_analytic = true
 WHERE c.code = '6133' AND c.requires_analytic = false
   AND NOT EXISTS (SELECT 1 FROM journal_line jl WHERE jl.account_code = c.code);

-- The own-cost purchase was saved with no VAT: the form offered sales codes
-- only. It recovers transport VAT, as Transportation (Own Cost) does.
UPDATE posting_rule pr
   SET tax_code_id = (SELECT tax_code_id FROM tax_code WHERE code = 'TVA_INPUT_TRANSPORT' ORDER BY effective_from DESC LIMIT 1)
  FROM dictionary_item di
 WHERE pr.dictionary_item_id = di.dictionary_item_id
   AND lower(btrim(di.label_en)) = 'air freight (own cost)'
   AND pr.applies_context = 'purchase' AND pr.tax_code_id IS NULL
   AND EXISTS (SELECT 1 FROM tax_code WHERE code = 'TVA_INPUT_TRANSPORT');

-- Only a disbursement passes a supplier's VAT through to the client.
UPDATE dictionary_item
   SET disbursement_vat_transparent = false
 WHERE lower(btrim(label_en)) IN ('air freight', 'air freight (own cost)')
   AND direction <> 'DISBURSEMENT'
   AND disbursement_vat_transparent = true;

-- DOWN
-- Reference data that quotations and costings will point at once used, so it
-- is not removed automatically. An exact revert on a tenant where none of it
-- has been used yet:
--   DELETE FROM service_type_dictionary_item sti USING dictionary_item di
--    WHERE sti.dictionary_item_id = di.dictionary_item_id
--      AND lower(btrim(di.label_en)) IN ('air freight', 'air freight (client account)', 'air freight (own cost)');
--   DELETE FROM dictionary_item
--    WHERE lower(btrim(label_en)) IN ('air freight', 'air freight (client account)', 'air freight (own cost)');
--   DELETE FROM chart_of_accounts WHERE code = '6133'
--      AND NOT EXISTS (SELECT 1 FROM posting_rule WHERE debit_account = '6133' OR credit_account = '6133');
--   DELETE FROM dictionary_ref WHERE kind = 'UNIT' AND code = 'KG_CHARGEABLE';
