-- ============================================================================
-- SEED (per tenant schema): 90999998 which charge of the Financial Dictionary
-- each extra charge of a sea import is written as (migration 15872).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 15872  extra_charge_item     9080, 9081  the dictionary    90996  headings
--
-- A SEED, NOT A MIGRATION, for the reason 9099992 gives: on a new tenant the
-- migrations run before the dictionary is seeded.
--
-- Four of the five charges were in the catalogue: Demurrage, Port Storage, Yard
-- Occupancy and Container Detention. The plugging of a refrigerated container,
-- which the terminal bills by the day, was not. It is added here as its
-- neighbour Yard Occupancy is: paid to the terminal for the client and billed on
-- at cost (4731), with the same heading, on the same services.
--
-- IDEMPOTENT. The plugging is matched by its English name, a rule by its line
-- and side, a link by its charge. A tenant that already has a Reefer Plugging
-- line keeps its own. Running it again changes nothing.
-- ============================================================================

DO $$
DECLARE
  yard  dictionary_item%ROWTYPE;
  plug  uuid;
  n     int;
BEGIN
  SELECT * INTO yard FROM dictionary_item WHERE code = '#D126' AND direction = 'DISBURSEMENT';
  SELECT dictionary_item_id INTO plug
    FROM dictionary_item
   WHERE lower(btrim(label_en)) = 'reefer plugging' AND direction = 'DISBURSEMENT'
   ORDER BY is_active DESC, code LIMIT 1;

  IF plug IS NULL AND yard.dictionary_item_id IS NOT NULL THEN
    -- The lowest free number of its letter, as financial_dictionary.repo.nextCode.
    SELECT MIN(g) INTO n
      FROM generate_series(1, (
             SELECT COALESCE(MAX((substring(code::text FROM 3))::int), 0) + 1
               FROM dictionary_item WHERE code::text ~ '^#D[0-9]+$')) g
     WHERE NOT EXISTS (
       SELECT 1 FROM dictionary_item
        WHERE code::text ~ '^#D[0-9]+$' AND (substring(code::text FROM 3))::int = g);

    INSERT INTO dictionary_item (
      code, label_en, label_fr, description, category, direction, is_disbursement, is_billable,
      applicability_mode, subcategory, service_type_key, unit_of_measure, currency,
      proof_source, provider_kind, requires_justification, receipt_requirement,
      disbursement_vat_transparent, varies_by_equipment, pricing_mode, keywords, client_heading_ref_id)
    VALUES (
      '#D' || lpad(n::text, 3, '0'), 'Reefer Plugging', 'Branchement de Conteneur Frigorifique',
      'Branchement électrique du conteneur frigorifique au terminal, facturé par jour. Power supplied to a refrigerated container at the terminal, billed by the day.',
      yard.category, 'DISBURSEMENT', true, true,
      yard.applicability_mode, yard.subcategory, yard.service_type_key, yard.unit_of_measure, yard.currency,
      yard.proof_source, yard.provider_kind, yard.requires_justification, yard.receipt_requirement,
      yard.disbursement_vat_transparent, false, yard.pricing_mode,
      ARRAY['branchement', 'electricite', 'frigo', 'plugging', 'power', 'reefer']::text[],
      yard.client_heading_ref_id)
    ON CONFLICT (code) DO NOTHING
    RETURNING dictionary_item_id INTO plug;
  END IF;

  IF plug IS NOT NULL AND yard.dictionary_item_id IS NOT NULL THEN
    INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement)
    SELECT plug, pr.applies_context, pr.debit_account, pr.credit_account, pr.tax_code_id, pr.is_disbursement
      FROM posting_rule pr
     WHERE pr.dictionary_item_id = yard.dictionary_item_id
       AND NOT EXISTS (SELECT 1 FROM posting_rule mine
                        WHERE mine.dictionary_item_id = plug AND mine.applies_context = pr.applies_context)
    ON CONFLICT DO NOTHING;

    -- In the full list only: most sea files carry no reefer.
    INSERT INTO service_type_dictionary_item (service_type_id, dictionary_item_id, tier, sort_order)
    SELECT sti.service_type_id, plug, 'FULL', sti.sort_order
      FROM service_type_dictionary_item sti
      JOIN service_type st ON st.service_type_id = sti.service_type_id AND st.transport_mode = 'SEA'
     WHERE sti.dictionary_item_id = yard.dictionary_item_id
    ON CONFLICT (service_type_id, dictionary_item_id) DO NOTHING;
  END IF;

  INSERT INTO extra_charge_item (charge_code, dictionary_item_id)
  SELECT v.charge, di.dictionary_item_id
    FROM (VALUES ('DEMURRAGE', '#D041'), ('STORAGE', '#D098'), ('YARD', '#D126'), ('DETENTION', '#D022')) AS v(charge, code)
    JOIN dictionary_item di ON di.code::text = v.code AND di.direction = 'DISBURSEMENT'
  ON CONFLICT (charge_code) DO NOTHING;
  IF plug IS NOT NULL THEN
    INSERT INTO extra_charge_item (charge_code, dictionary_item_id) VALUES ('PLUGGING', plug)
    ON CONFLICT (charge_code) DO NOTHING;
  END IF;
END $$;

-- ============================================================================
-- VERIFY: five charges, each with its line.
--   SELECT i.charge_code, di.code, di.label_en FROM extra_charge_item i JOIN dictionary_item di USING (dictionary_item_id);
--
-- DOWN
--   -- DELETE FROM extra_charge_item;
--   -- The Reefer Plugging line stays: a costing or a quotation may name it. It
--   -- is retired from the Financial Dictionary like any other.
-- ============================================================================
