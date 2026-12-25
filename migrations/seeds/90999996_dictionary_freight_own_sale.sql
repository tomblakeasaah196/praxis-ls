-- ============================================================================
-- SEED (per tenant schema): 90999996 a new company sells its freight (QUO-03;
-- owner decision, 23/12/2026).
--
-- WHY. 9080 and 9099992 seeded ocean, inland and air freight as charges paid on
-- behalf of the client. Freight is bought and resold with a margin. The work is
-- done by dictionary_sell_freight() (migration 15815), which says what it does.
--
-- ONLY A NEW COMPANY. A seed runs on every company, and the charges of one
-- already at work are its own: there it is a counted run, on the owner's yes
-- (scripts/ops/freight-own-sale.js). A new company has no login yet when its
-- seeds run, the same question 909993 asks.
--
-- TEST FOLLOWS LIVE. When the TEST side of a company is built again from the
-- seeds, it sells its freight if its LIVE side does, each at LIVE's VAT code. A
-- code that only LIVE has is left out: that freight starts with Air Freight's, as a
-- new one does.
--
-- IDEMPOTENT: the function finds its own lines and adds nothing twice.
-- ============================================================================

DO $$
DECLARE
  live_vat jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM live.app_user) THEN
    PERFORM dictionary_sell_freight();
  ELSIF current_schema() = 'sandbox' AND EXISTS (
          SELECT 1 FROM live.dictionary_item di
           WHERE di.direction = 'REVENUE' AND di.is_active AND lower(btrim(di.label_en)) = 'ocean freight') THEN
    SELECT jsonb_object_agg(split_part(sold.name, ' ', 1), sold.vat) INTO live_vat
      FROM (SELECT DISTINCT ON (lower(btrim(di.label_en))) lower(btrim(di.label_en)) AS name, tc.code::text AS vat
              FROM live.dictionary_item di
              JOIN live.posting_rule pr ON pr.dictionary_item_id = di.dictionary_item_id AND pr.applies_context = 'sale'
              JOIN live.tax_code tc ON tc.tax_code_id = pr.tax_code_id
             WHERE di.direction = 'REVENUE' AND di.is_active
               AND lower(btrim(di.label_en)) IN ('ocean freight', 'inland freight', 'air freight')
             ORDER BY 1, di.code, pr.created_at) sold
     WHERE EXISTS (SELECT 1 FROM tax_code here
                    WHERE here.code::text = sold.vat AND here.kind = 'VAT' AND here.applies_to IS DISTINCT FROM 'purchases');
    PERFORM dictionary_sell_freight(COALESCE(live_vat, '{}'::jsonb));
  END IF;
END $$;

-- ============================================================================
-- VERIFY (on a freshly provisioned company): three services, no line on behalf
--   SELECT code, label_en, direction, is_active FROM dictionary_item
--    WHERE label_en ~ '^(Ocean|Inland|Air) Freight' ORDER BY label_en;
--
-- DOWN
--   Nothing to undo on a company already at work (the guard kept it from
--   running). On a new one that has used none of it:
--   -- UPDATE dictionary_item SET is_active = true WHERE direction = 'DISBURSEMENT'
--   --    AND label_en IN ('Ocean Freight', 'Inland Freight', 'Air Freight (Client Account)');
--   -- DELETE FROM dictionary_item WHERE label_en IN
--   --   ('Ocean Freight', 'Ocean Freight (Own Cost)', 'Inland Freight', 'Inland Freight (Own Cost)')
--   --    AND direction IN ('REVENUE', 'EXPENSE');
-- ============================================================================
