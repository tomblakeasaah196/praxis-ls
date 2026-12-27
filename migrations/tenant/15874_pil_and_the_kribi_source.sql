-- ============================================================================
-- TENANT DB: 15874 PIL joins the shipping lines, and Kribi's source opens again.
--
-- Depends on: 0634 (rate_provider), 15870 (extra_charge_tariff).
--
-- WHY. Meeting of 26/12/2026: PIL (Pacific International Lines) carries some of the
-- containers and was missing from the library. It publishes no Cameroon prices, so
-- it gets no card here: a line without one is counted at the fallback card's prices
-- and marked as an estimate, until somebody enters what a real invoice says.
--
-- The article Kribi's prices were read from was taken off its website, so its link
-- opened on "404 Not Found". The same page is kept by the Internet Archive. The name
-- now says what it is: prices a magazine printed, not the terminal's own list.
-- ============================================================================

INSERT INTO rate_provider (kind, code, name, sort_order, is_system)
SELECT 'SHIPPING_LINE', 'PIL', 'PIL (Pacific International Lines)', 70, true
 WHERE NOT EXISTS (
   SELECT 1 FROM rate_provider
    WHERE kind = 'SHIPPING_LINE' AND (code = 'PIL' OR name ~* '^\s*pil\s*$' OR name ILIKE '%pacific international%')
 )
ON CONFLICT (kind, code) DO NOTHING;

-- Only the card 15870 wrote: one a person has entered since keeps its own source.
UPDATE extra_charge_tariff
   SET source_name = 'KCT Kribi prices since 01/07/2022, printed by Logistique Magazine on 08/02/2024. Yard Occupancy is Douala''s.',
       source_url  = 'https://web.archive.org/web/20250613035800/' || source_url
 WHERE scope = 'PORT'
   AND source_url = 'https://logistiquemagazine.com/les-cles-de-la-transparence-comprendre-chaque-ligne-de-votre-facture-de-dedouanement-a-limportation-au-cameroun-partie-4-formalites-denlevement/';

-- DOWN
-- UPDATE extra_charge_tariff
--    SET source_name = 'KCT Kribi price list, published 08/02/2024. Yard Occupancy is Douala''s.',
--        source_url  = replace(source_url, 'https://web.archive.org/web/20250613035800/', '')
--  WHERE scope = 'PORT' AND source_url LIKE 'https://web.archive.org/web/20250613035800/https://logistiquemagazine.com/%';
-- DELETE FROM rate_provider rp WHERE rp.kind = 'SHIPPING_LINE' AND rp.code = 'PIL' AND rp.is_system
--    AND NOT EXISTS (SELECT 1 FROM dossier d WHERE d.rate_provider_id = rp.rate_provider_id)
--    AND NOT EXISTS (SELECT 1 FROM extra_charge_tariff t WHERE t.rate_provider_id = rp.rate_provider_id)
--    AND NOT EXISTS (SELECT 1 FROM expense_rate e WHERE e.rate_provider_id = rp.rate_provider_id);
