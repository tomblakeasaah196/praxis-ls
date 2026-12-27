-- ============================================================================
-- TENANT DB: 15935 customs clearance, inland freight and cargo pick-up are our
-- own services (COST-1, COST-2, COST-3, COST-8).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0200/0210  dictionary_item, posting_rule    0630  service_type_dictionary_item
-- 0634       expense_rate                     14130 client headings
-- 14342      sibling_group                    15815 the same work, for freight
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- With a receipt in the client's name a cost is a disbursement; without one it
-- is our service, billed with VAT and our margin (owner, 27/12/2026). Three
-- seeded charges said the opposite: Customs Clearance, Inland Freight and Cargo
-- Pick-Up existed only as a disbursement, so a quotation passed them on at cost
-- with no VAT. Transportation has had its three versions since 9082.
--
-- ── WHAT THIS ADDS ─────────────────────────────────────────────────────────
-- One function, dictionary_our_services(), called by seed 90999999 on every
-- company: the dictionary of a new one is seeded after its migrations. For each
-- of the three charges that is still exactly as it was seeded (its two names, its
-- nature, its two accounts; the number differs between companies) it:
--   1. adds our service, with the VAT of a sale and the plain name;
--   2. adds our own cost, which a subcontractor's bill is recorded on;
--   3. names the seeded line "(Client Account)" and keeps it in use, so the
--      question on a line keeps its three answers.
-- The new lines take the seeded line's service types, search words and prices.
-- A costing picks our service first (shared/rules/dictionary-sibling.js).
-- It also opens the family Origin Charges, printed first, for the charge of
-- that name, wherever 90996 or a company's first set-up filed it, and moves
-- Terminal Handling Charges from Port & Terminal to Freight & Carrier.
--
-- ── ACCOUNTS ───────────────────────────────────────────────────────────────
--   Customs Clearance  4111 -> 7061 transit commission      cost 6271 -> 4011
--   Cargo Pick-Up      4111 -> 7063 logistics services      cost 6131 -> 4011
--   Inland Freight     4111 -> 7061, as 15815 sells freight cost 6131 -> 4011
-- The own cost of Customs Clearance starts with no VAT: what is paid there
-- without a receipt has none to recover.
--
-- ── WHAT IT LEAVES ALONE ───────────────────────────────────────────────────
-- The seeded line keeps its code, its rules and its history, so a costing, a
-- quotation or an invoice already written reads, prints and posts as before. A
-- line a company renamed, retired, reclassified or gave other accounts is not
-- touched, nor is a charge that already has a service of that name.
--
-- Running it again changes nothing. It answers one row per thing it did.
--
-- DOWN
-- DROP FUNCTION IF EXISTS dictionary_our_services();
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row:
-- SELECT proname FROM pg_proc
--  WHERE proname = 'dictionary_our_services' AND pronamespace = current_schema()::regnamespace;
-- ============================================================================

CREATE OR REPLACE FUNCTION dictionary_our_services()
RETURNS TABLE (charge text, did text, item_code text, item_label text)
LANGUAGE plpgsql AS $fn$
DECLARE
  f       record;
  line    record;
  src     dictionary_item%ROWTYPE;
  grp     uuid;
  made    uuid;
  family  uuid;
  letter  text;
  serial  int;
BEGIN
  FOR f IN
    SELECT * FROM (VALUES
      ('customs', 'Customs Clearance', 'Frais de Dédouanement', '7061', '6271', NULL, 'AGENCY_FEES',
       'Notre prestation de dédouanement, facturée au client avec notre marge. Our customs clearance, billed to the client with our margin.',
       'Dédouanement payé sans reçu au nom du client : le coût de notre prestation. Customs clearance paid without a receipt in the client''s name: what our service costs us.'),
      ('pickup', 'Cargo Pick-Up', 'Frais d''enlèvement', '7063', '6131', 'TVA_INPUT_TRANSPORT', NULL,
       'Enlèvement de la marchandise organisé par nous et facturé au client avec notre marge. Cargo collection arranged by us and billed to the client with our margin.',
       'Enlèvement payé au transporteur : le coût de notre prestation. Cargo collection paid to the haulier: what our service costs us.'),
      ('inland', 'Inland Freight', 'Transport terrestre', '7061', '6131', 'TVA_INPUT_TRANSPORT', NULL,
       'Transport terrestre de la marchandise, pré-acheminement à l''origine compris, vendu au client avec notre marge. Inland haulage of the cargo, origin pre-carriage included, sold to the client with our margin.',
       'Transport terrestre payé au transporteur : le coût de notre fret. Inland haulage paid to the haulier: what our freight costs us.')
    ) AS v(key, en, fr, sale_account, cost_account, cost_vat, heading, sold_as, bought_as)
  LOOP
    -- The seeded line, and only while it is still the seeded line.
    SELECT di.* INTO src
      FROM dictionary_item di
     WHERE di.direction = 'DISBURSEMENT' AND di.is_active
       AND lower(btrim(di.label_en)) = lower(f.en)
       AND lower(btrim(di.label_fr)) = lower(f.fr)
       AND EXISTS (SELECT 1 FROM posting_rule pr WHERE pr.dictionary_item_id = di.dictionary_item_id
                    AND pr.applies_context = 'sale' AND pr.debit_account = '4111' AND pr.credit_account = '4731' AND pr.tax_code_id IS NULL)
       AND EXISTS (SELECT 1 FROM posting_rule pr WHERE pr.dictionary_item_id = di.dictionary_item_id
                    AND pr.applies_context = 'purchase' AND pr.debit_account = '4731' AND pr.credit_account = '4011' AND pr.tax_code_id IS NULL)
     ORDER BY di.code LIMIT 1;
    CONTINUE WHEN src.dictionary_item_id IS NULL;

    -- A company that made its own version of it has decided already.
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM dictionary_item di
       WHERE di.direction IN ('REVENUE', 'EXPENSE')
         AND (lower(btrim(di.label_en)) IN (lower(f.en), lower(f.en || ' (Own Cost)'))
           OR lower(btrim(di.label_fr)) IN (lower(f.fr), lower(f.fr || ' (charge propre)'))
           OR (src.sibling_group IS NOT NULL AND di.sibling_group = src.sibling_group)));

    -- An account the company closed or never opened: nothing is half done.
    CONTINUE WHEN (SELECT count(*) FROM chart_of_accounts a
                    WHERE a.code IN (f.sale_account, f.cost_account) AND a.is_postable) < 2;

    grp := COALESCE(src.sibling_group, gen_random_uuid());
    UPDATE dictionary_item di
       SET label_en = src.label_en || ' (Client Account)',
           label_fr = src.label_fr || ' (pour compte client)',
           sibling_group = grp
     WHERE di.dictionary_item_id = src.dictionary_item_id;
    RETURN QUERY SELECT f.key, 'KEPT_AT_COST'::text, src.code::text, src.label_en || ' (Client Account)';

    SELECT r.ref_id INTO family FROM dictionary_ref r
     WHERE r.kind = 'CLIENT_HEADING' AND r.code::text = f.heading AND r.is_active;

    FOR line IN
      SELECT * FROM (VALUES
        ('sale',     'R', 'REVENUE', 'service',  src.label_en,                  src.label_fr,                      f.sold_as),
        ('purchase', 'E', 'EXPENSE', 'overhead', src.label_en || ' (Own Cost)', src.label_fr || ' (charge propre)', f.bought_as)
      ) AS v(context, letter, direction, category, en, fr, about)
    LOOP
      -- The lowest free number of its letter, as financial_dictionary.repo.nextCode.
      letter := line.letter;
      SELECT MIN(g) INTO serial
        FROM generate_series(1, (
               SELECT COALESCE(MAX((substring(di.code::text FROM 3))::int), 0) + 1
                 FROM dictionary_item di WHERE di.code::text ~ ('^#' || letter || '[0-9]+$'))) g
       WHERE NOT EXISTS (
         SELECT 1 FROM dictionary_item di
          WHERE di.code::text ~ ('^#' || letter || '[0-9]+$') AND (substring(di.code::text FROM 3))::int = g);

      INSERT INTO dictionary_item (
        code, label_en, label_fr, description, category, direction, is_disbursement, is_billable,
        applicability_mode, subcategory, service_type_key, unit_of_measure, currency, shipping_line,
        proof_source, provider_kind, requires_justification, receipt_requirement,
        disbursement_vat_transparent, varies_by_equipment, pricing_mode, keywords, legacy_ref,
        client_heading_ref_id, sibling_group)
      VALUES (
        '#' || letter || lpad(serial::text, 3, '0'), line.en, line.fr, line.about, line.category, line.direction,
        false, line.context = 'sale',
        src.applicability_mode, src.subcategory, src.service_type_key, src.unit_of_measure, src.currency, src.shipping_line,
        CASE line.context WHEN 'sale' THEN 'INTERNAL_SERVICE' ELSE 'THIRD_PARTY_VENDOR' END, 'OTHER',
        line.context = 'purchase', CASE line.context WHEN 'sale' THEN 'NOT_REQUIRED' ELSE 'CONDITIONALLY_REQUIRED' END,
        false, src.varies_by_equipment, src.pricing_mode, src.keywords, src.legacy_ref,
        COALESCE(family, src.client_heading_ref_id), grp)
      ON CONFLICT DO NOTHING
      RETURNING dictionary_item_id INTO made;

      INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement)
      VALUES (made, line.context,
              CASE line.context WHEN 'sale' THEN '4111' ELSE f.cost_account END,
              CASE line.context WHEN 'sale' THEN f.sale_account ELSE '4011' END,
              (SELECT tc.tax_code_id FROM tax_code tc
                WHERE tc.code::text = CASE line.context WHEN 'sale' THEN 'TVA_STD' ELSE f.cost_vat END
                ORDER BY tc.effective_from DESC LIMIT 1),
              false)
      ON CONFLICT DO NOTHING;

      INSERT INTO service_type_dictionary_item (service_type_id, dictionary_item_id, tier, sort_order)
      SELECT sti.service_type_id, made, sti.tier, sti.sort_order
        FROM service_type_dictionary_item sti WHERE sti.dictionary_item_id = src.dictionary_item_id
      ON CONFLICT (service_type_id, dictionary_item_id) DO NOTHING;

      -- What it costs us, once: on the service, which is the line a costing prices.
      IF line.context = 'sale' THEN
        INSERT INTO expense_rate (
          dictionary_item_id, rate, currency, effective_from, effective_to, provider_kind, provider_supplier_id, note,
          rate_provider_id, container_type_ref_id, price_includes_vat, rate_ttc, vat_rate_percent, vat_tax_code_id)
        SELECT made, er.rate, er.currency, er.effective_from, er.effective_to, er.provider_kind, er.provider_supplier_id, er.note,
               er.rate_provider_id, er.container_type_ref_id, er.price_includes_vat, er.rate_ttc, er.vat_rate_percent, er.vat_tax_code_id
          FROM expense_rate er WHERE er.dictionary_item_id = src.dictionary_item_id
        ON CONFLICT DO NOTHING;
      END IF;

      RETURN QUERY SELECT f.key, 'LINE_ADDED'::text, di.code::text, di.label_en FROM dictionary_item di WHERE di.dictionary_item_id = made;
    END LOOP;
  END LOOP;

  -- The families a client reads (COST-8). One the company already made under
  -- this code or this name is used as it is.
  SELECT r.ref_id INTO family FROM dictionary_ref r
   WHERE r.kind = 'CLIENT_HEADING' AND (r.code::text = 'ORIGIN_CHARGES' OR lower(btrim(r.name_en)) = 'origin charges')
   ORDER BY (r.code::text = 'ORIGIN_CHARGES') DESC, r.is_active DESC LIMIT 1;
  IF family IS NULL AND EXISTS (SELECT 1 FROM dictionary_ref r WHERE r.kind = 'CLIENT_HEADING') THEN
    INSERT INTO dictionary_ref (kind, code, name_fr, name_en, sort_order, is_system, is_active)
    VALUES ('CLIENT_HEADING', 'ORIGIN_CHARGES', 'Frais à l''Origine', 'Origin Charges', 5, true, true)
    ON CONFLICT DO NOTHING
    RETURNING ref_id INTO family;
    RETURN QUERY SELECT 'origin'::text, 'FAMILY_ADDED'::text, 'ORIGIN_CHARGES'::text, 'Origin Charges'::text;
  END IF;

  -- Origin Charges leaves Port & Terminal or Freight & Carrier, Terminal Handling
  -- leaves Port & Terminal: the families they were first filed under, and no other.
  FOR f IN
    SELECT di.dictionary_item_id AS id, di.code::text AS code, di.label_en,
           CASE WHEN n.origin THEN family ELSE carrier.ref_id END AS heading
      FROM dictionary_item di
      JOIN dictionary_ref was ON was.ref_id = di.client_heading_ref_id
                             AND was.kind = 'CLIENT_HEADING' AND was.code::text IN ('PORT_TERMINAL', 'FREIGHT_CARRIER')
      LEFT JOIN dictionary_ref carrier ON carrier.kind = 'CLIENT_HEADING' AND carrier.code::text = 'FREIGHT_CARRIER'
     CROSS JOIN LATERAL (SELECT di.label_en ~* '^\s*origin charges(\s*\((client account|own cost)\))?\s*$' AS origin) n
     WHERE n.origin
        OR (was.code::text = 'PORT_TERMINAL'
            AND di.label_en ~* '^\s*terminal handling charges(\s*\(thc\))?(\s*\((client account|own cost)\))?\s*$')
  LOOP
    CONTINUE WHEN f.heading IS NULL;
    UPDATE dictionary_item di SET client_heading_ref_id = f.heading WHERE di.dictionary_item_id = f.id;
    RETURN QUERY SELECT 'family'::text, 'FAMILY_SET'::text, f.code::text, f.label_en::text;
  END LOOP;
END
$fn$;

COMMENT ON FUNCTION dictionary_our_services() IS
  'Customs Clearance, Cargo Pick-Up and Inland Freight become our own service beside the line paid on behalf, and the family Origin Charges is opened (15935, COST-1/2/3/8). Called by seed 90999999; touches only lines still as seeded.';
