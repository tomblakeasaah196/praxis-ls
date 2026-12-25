-- ============================================================================
-- TENANT DB: 15815 freight is our own sale (QUO-03).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0200/0210  dictionary_item, posting_rule       0630  service_type_dictionary_item
-- 0634       expense_rate by carrier and box     14342 sibling_group
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- Ocean Freight and Inland Freight existed only as a charge paid on behalf of
-- the client: billed at cost, outside our revenue, with no VAT of ours. Air
-- Freight had that version beside our own service. Freight is bought in our own
-- name and resold with a margin (owner, 23/12/2026), which the accounts call
-- refacturation (doc/OHADA_KB.md §6.5): the carrier's bill is our cost (613),
-- what the client pays is our revenue (7061) with VAT, and no line of it goes
-- through 4731.
--
-- ── WHAT THIS ADDS ─────────────────────────────────────────────────────────
-- One function, dictionary_sell_freight(p_vat). Nothing calls it here: a
-- migration changes no company's charges. It is called by
--   seeds/90999996        for a new company, and
--   scripts/ops/freight-own-sale.js   for a company already at work, which
--                         counts first and writes only when told to.
--
-- For ocean, inland and air freight it:
--   1. opens account 6134, third-party sea transport, beside 6131 road, 6132
--      rail and 6133 air, when the chart has 613;
--   2. adds what is missing of the pair every resold charge needs: our service
--      (4111 -> 7061, with the VAT of our sale) and our own cost (613x -> 4011),
--      which is what a carrier's bill is recorded on;
--   3. gives a line it adds the services, the search words and the client
--      heading of the on-behalf line, and our service its carrier rates;
--   4. retires the on-behalf line: it leaves every picker and every suggestion.
--
-- ── WHAT IT LEAVES ALONE ───────────────────────────────────────────────────
-- The on-behalf line keeps its code, its names, its rules and its history. A
-- paper that names it opens, prints and posts as before. A line of ours that is
-- already there is kept as the company has it.
--
-- ── THE VAT IS A SETTING OF THE CHARGE ─────────────────────────────────────
-- It is the tax code on the charge's own Sale rule, changed in the Financial
-- Dictionary. A new line starts with the one Air Freight has. p_vat names
-- another, by charge: {"ocean": "TVA_EXPORT"}. A charge with none bills at the
-- company's own sales VAT (shared/finance/sales-vat).
--
-- Running it again changes nothing. It answers one row per thing it did.
--
-- DOWN
-- DROP FUNCTION IF EXISTS dictionary_sell_freight(jsonb);
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 1 row:
-- SELECT proname FROM pg_proc
--  WHERE proname = 'dictionary_sell_freight' AND pronamespace = current_schema()::regnamespace;
-- ============================================================================

CREATE OR REPLACE FUNCTION dictionary_sell_freight(p_vat jsonb DEFAULT '{}'::jsonb)
RETURNS TABLE (charge text, did text, item_code text, item_label text, many int)
LANGUAGE plpgsql AS $fn$
DECLARE
  f        record;
  line     record;
  src      dictionary_item%ROWTYPE;
  sale     uuid;
  own      uuid;
  made     uuid;
  grp      uuid;
  vat      uuid;
  asked    text;
  letter   text;
  serial   int;
  n        int;
BEGIN
  IF EXISTS (SELECT 1 FROM chart_of_accounts WHERE code = '613')
     AND NOT EXISTS (SELECT 1 FROM chart_of_accounts WHERE code = '6134') THEN
    INSERT INTO chart_of_accounts (code, parent_code, label_fr, label_en, class, normal_balance, is_postable, requires_analytic)
    VALUES ('6134', '613', 'Transport maritime tiers', 'Third-party sea transport', 6, 'D', true, true)
    ON CONFLICT (code) DO NOTHING;
    RETURN QUERY SELECT 'ocean'::text, 'ACCOUNT_ADDED'::text, '6134'::text, 'Third-party sea transport'::text, 1;
  END IF;

  FOR f IN
    SELECT * FROM (VALUES
      ('air', 'Air Freight', 'Fret Aérien', '6133',
       'Fret aérien acheté auprès de la compagnie aérienne et revendu au client avec notre marge. Air freight bought from the airline and resold to the client with our margin.',
       'Fret aérien payé à la compagnie aérienne : le coût de notre fret. Air freight paid to the airline: what our freight costs us.'),
      ('ocean', 'Ocean Freight', 'Fret Maritime', '6134',
       'Fret maritime acheté auprès de la compagnie, du port de chargement au port de déchargement, et revendu au client avec notre marge. Ocean freight bought from the shipping line, load port to discharge port, and resold to the client with our margin.',
       'Fret maritime payé à la compagnie : le coût de notre fret. Ocean freight paid to the shipping line: what our freight costs us.'),
      ('inland', 'Inland Freight', 'Transport Terrestre', '6131',
       'Transport terrestre de la marchandise, pré-acheminement à l''origine compris, vendu au client avec notre marge. Inland haulage of the cargo, origin pre-carriage included, sold to the client with our margin.',
       'Transport terrestre payé au transporteur : le coût de notre fret. Inland haulage paid to the haulier: what our freight costs us.')
    ) AS v(key, en, fr, cost_account, sold_as, bought_as)
  LOOP
    -- The line paid on behalf: the one in use first, else the one retired since.
    SELECT * INTO src
      FROM dictionary_item di
     WHERE di.direction = 'DISBURSEMENT'
       AND (lower(btrim(di.label_en)) IN (lower(f.en), lower(f.en || ' (Client Account)'))
         OR lower(btrim(di.label_fr)) IN (lower(f.fr), lower(f.fr || ' (pour compte client)')))
     ORDER BY di.is_active DESC, di.code
     LIMIT 1;

    SELECT di.dictionary_item_id, di.sibling_group INTO sale, grp
      FROM dictionary_item di
     WHERE di.direction = 'REVENUE'
       AND (lower(btrim(di.label_en)) = lower(f.en) OR lower(btrim(di.label_fr)) = lower(f.fr))
     ORDER BY di.is_active DESC, di.code
     LIMIT 1;

    SELECT di.dictionary_item_id INTO own
      FROM dictionary_item di
     WHERE di.direction = 'EXPENSE'
       AND (lower(btrim(di.label_en)) IN (lower(f.en), lower(f.en || ' (Own Cost)'))
         OR lower(btrim(di.label_fr)) IN (lower(f.fr), lower(f.fr || ' (charge propre)')))
     ORDER BY di.is_active DESC, di.code
     LIMIT 1;

    IF src.dictionary_item_id IS NULL AND sale IS NULL THEN
      RETURN QUERY SELECT f.key, 'NOT_FOUND'::text, NULL::text, f.en, 0;
      CONTINUE;
    END IF;

    -- The VAT our sale starts with: the one asked for, else Air Freight's.
    asked := p_vat ->> f.key;
    vat := NULL;
    IF asked IS NOT NULL THEN
      SELECT tc.tax_code_id INTO vat FROM tax_code tc
       WHERE tc.code = asked AND tc.kind = 'VAT' AND tc.applies_to IS DISTINCT FROM 'purchases'
       ORDER BY tc.effective_from DESC LIMIT 1;
      IF vat IS NULL THEN
        RAISE EXCEPTION 'There is no VAT code "%" for a sale. Nothing was changed.', asked;
      END IF;
    ELSE
      SELECT pr.tax_code_id INTO vat
        FROM dictionary_item di JOIN posting_rule pr USING (dictionary_item_id)
       WHERE di.direction = 'REVENUE' AND lower(btrim(di.label_en)) = 'air freight' AND pr.applies_context = 'sale'
       ORDER BY di.is_active DESC, pr.created_at LIMIT 1;
    END IF;

    grp := COALESCE(grp, src.sibling_group, (SELECT di.sibling_group FROM dictionary_item di WHERE di.dictionary_item_id = own), gen_random_uuid());

    FOR line IN
      SELECT * FROM (VALUES
        ('sale', sale, 'REVENUE',  'service',  f.en,                 f.fr,                      f.sold_as,   '4111',         '7061'),
        ('own',  own,  'EXPENSE',  'overhead', f.en || ' (Own Cost)', f.fr || ' (charge propre)', f.bought_as, f.cost_account, '4011')
      ) AS v(part, have, direction, category, en, fr, about, debit, credit)
    LOOP
      CONTINUE WHEN line.have IS NOT NULL OR src.dictionary_item_id IS NULL;

      -- The lowest free number of its letter, as financial_dictionary.repo.nextCode.
      -- One taken at this very moment leaves no line, and the rule below then
      -- stops the whole run: nothing is half done, and it is run again.
      letter := CASE line.direction WHEN 'REVENUE' THEN 'R' ELSE 'E' END;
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
        false, line.part = 'sale',
        src.applicability_mode, src.subcategory, src.service_type_key, src.unit_of_measure, src.currency, src.shipping_line,
        src.proof_source, src.provider_kind, src.requires_justification, src.receipt_requirement,
        false, src.varies_by_equipment, src.pricing_mode, src.keywords, src.legacy_ref,
        src.client_heading_ref_id, grp)
      ON CONFLICT (code) DO NOTHING
      RETURNING dictionary_item_id INTO made;

      INSERT INTO posting_rule (dictionary_item_id, applies_context, debit_account, credit_account, tax_code_id, is_disbursement)
      VALUES (made, CASE line.part WHEN 'sale' THEN 'sale' ELSE 'purchase' END, line.debit, line.credit,
              CASE line.part WHEN 'sale' THEN vat
                ELSE (SELECT tc.tax_code_id FROM tax_code tc WHERE tc.code = 'TVA_INPUT_TRANSPORT' ORDER BY tc.effective_from DESC LIMIT 1) END,
              false)
      ON CONFLICT DO NOTHING;

      INSERT INTO service_type_dictionary_item (service_type_id, dictionary_item_id, tier, sort_order)
      SELECT sti.service_type_id, made, sti.tier, sti.sort_order
        FROM service_type_dictionary_item sti WHERE sti.dictionary_item_id = src.dictionary_item_id
      ON CONFLICT (service_type_id, dictionary_item_id) DO NOTHING;
      GET DIAGNOSTICS n = ROW_COUNT;

      IF line.part = 'sale' THEN sale := made; ELSE own := made; END IF;
      RETURN QUERY SELECT f.key, 'LINE_ADDED'::text, di.code::text, di.label_en, n FROM dictionary_item di WHERE di.dictionary_item_id = made;
    END LOOP;

    -- One service, one line per way it is charged: the pickers show it once.
    UPDATE dictionary_item di SET sibling_group = grp
     WHERE di.dictionary_item_id IN (src.dictionary_item_id, sale, own) AND di.sibling_group IS DISTINCT FROM grp;

    IF asked IS NOT NULL AND sale IS NOT NULL THEN
      UPDATE posting_rule pr SET tax_code_id = vat
       WHERE pr.dictionary_item_id = sale AND pr.applies_context = 'sale' AND pr.tax_code_id IS DISTINCT FROM vat;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n > 0 THEN
        RETURN QUERY SELECT f.key, 'VAT_SET'::text, di.code::text, asked, n FROM dictionary_item di WHERE di.dictionary_item_id = sale;
      END IF;
    END IF;

    CONTINUE WHEN src.dictionary_item_id IS NULL;

    -- What the carriers charge us, once: a service that has prices keeps them.
    INSERT INTO expense_rate (
      dictionary_item_id, rate, currency, effective_from, effective_to, provider_kind, provider_supplier_id, note,
      rate_provider_id, container_type_ref_id, price_includes_vat, rate_ttc, vat_rate_percent, vat_tax_code_id)
    SELECT sale, er.rate, er.currency, er.effective_from, er.effective_to, er.provider_kind, er.provider_supplier_id, er.note,
           er.rate_provider_id, er.container_type_ref_id, er.price_includes_vat, er.rate_ttc, er.vat_rate_percent, er.vat_tax_code_id
      FROM expense_rate er
     WHERE er.dictionary_item_id = src.dictionary_item_id
       AND NOT EXISTS (SELECT 1 FROM expense_rate mine WHERE mine.dictionary_item_id = sale)
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN
      RETURN QUERY SELECT f.key, 'RATES_COPIED'::text, di.code::text, di.label_en, n FROM dictionary_item di WHERE di.dictionary_item_id = sale;
    END IF;

    IF src.is_active THEN
      UPDATE dictionary_item di SET is_active = false WHERE di.dictionary_item_id = src.dictionary_item_id;
      RETURN QUERY SELECT f.key, 'RETIRED'::text, src.code::text, src.label_en, 1;
    END IF;
  END LOOP;
END
$fn$;

COMMENT ON FUNCTION dictionary_sell_freight(jsonb) IS
  'Ocean, inland and air freight become our own service with its own cost line, and the on-behalf lines are retired (15815, QUO-03). Called by seed 90999996 for a new company and by scripts/ops/freight-own-sale.js for one already at work.';
