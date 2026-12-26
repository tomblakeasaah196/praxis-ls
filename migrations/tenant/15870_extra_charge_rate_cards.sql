-- ============================================================================
-- TENANT DB: 15870 rate cards for the extra charges of a sea import.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0634   rate_provider (the company's own list of shipping lines)
-- 0675, 15741  geo_place (the port library)
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- The simulator priced every shipping line and every port from one table, the
-- setting commercial.extra_charge_rates. In practice demurrage and detention are
-- the shipping line's, storage, yard occupancy and plugging are the port's, and
-- the free days follow the destination.
--
--   extra_charge_zone     where a box is going, as the lines group it for the
--                         country of the port. `match_*` is how a destination on
--                         a file finds its zone; the user can always choose.
--   extra_charge_tariff   one version of one card. A change adds a row and never
--                         edits one, so a saved simulation can be explained and
--                         a file keeps the price of its own day.
--
-- The shape of `body` is packages/shared/schemas/extra-charge.js (lineBody,
-- portBody): it is the only writer's contract, and the test
-- extra-charge-cards.test.js parses every card below with it.
--
--   is_fallback   the card used for a line or a port that has none of its own,
--                 in the same country. The figure then says Estimate.
--   is_estimate   the card's own figures are not confirmed yet.
--
-- ── WHERE THE FIGURES COME FROM (read 26/12/2026) ───────────────────────────
-- Each row names its source. In short: the lines' own published tariffs for
-- Cameroon; for Douala the terminal's operating rules (Annex IV: 11 working days
-- free, storage per working day, 75 % less for transit and the three northern
-- regions) and the price list published on 08/02/2024; for Kribi the same price
-- list, not confirmed. Maersk publishes no reefer price for the empty: the one
-- the other lines publish is used.
--
-- MSC, Grimaldi and COSCO publish nothing for Cameroon, so they have no card and
-- fall back.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- Only the two new tables are written. The old setting is left where it is and
-- is no longer read.
--
-- DOWN
-- DROP TABLE IF EXISTS extra_charge_tariff;
-- DROP TABLE IF EXISTS extra_charge_zone;
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 6 zones, 5 cards:
-- SELECT (SELECT count(*) FROM extra_charge_zone), (SELECT count(*) FROM extra_charge_tariff);
-- ============================================================================

CREATE TABLE IF NOT EXISTS extra_charge_zone (
  port_country    char(2)  NOT NULL,
  zone_code       text     NOT NULL CHECK (zone_code ~ '^[A-Z][A-Z0-9_]{0,39}$'),
  name            text     NOT NULL,
  name_fr         text     NOT NULL,
  sort_order      integer  NOT NULL DEFAULT 0,
  is_default      boolean  NOT NULL DEFAULT false,
  match_countries text[]   NOT NULL DEFAULT '{}',
  match_regions   text[]   NOT NULL DEFAULT '{}',
  match_words     text[]   NOT NULL DEFAULT '{}',
  PRIMARY KEY (port_country, zone_code)
);

COMMENT ON TABLE extra_charge_zone IS
  'Where an imported container is going, as the shipping lines group it for one country of discharge (15870). Free days are given per zone.';

CREATE TABLE IF NOT EXISTS extra_charge_tariff (
  extra_charge_tariff_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope            text        NOT NULL CHECK (scope IN ('LINE', 'PORT')),
  country          char(2)     NOT NULL,
  rate_provider_id uuid        REFERENCES rate_provider(rate_provider_id) ON DELETE CASCADE,
  port_place_id    uuid        REFERENCES geo_place(geo_place_id) ON DELETE CASCADE,
  effective_from   date        NOT NULL,
  body             jsonb       NOT NULL,
  is_estimate      boolean     NOT NULL DEFAULT false,
  is_fallback      boolean     NOT NULL DEFAULT false,
  source_name      text,
  source_url       text,
  created_by       uuid        REFERENCES app_user(user_id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope = 'LINE' AND rate_provider_id IS NOT NULL AND port_place_id IS NULL)
      OR (scope = 'PORT' AND port_place_id IS NOT NULL AND rate_provider_id IS NULL))
);

COMMENT ON TABLE extra_charge_tariff IS
  'One version of a shipping line''s or a port''s extra charge prices (15870). Never edited: a change is a new row. The one in force on a day is the last effective_from, then the last created_at.';
COMMENT ON COLUMN extra_charge_tariff.is_fallback IS
  'Used, and marked Estimate, for a line or a port of this country that has no card of its own.';

CREATE INDEX IF NOT EXISTS ix_extra_charge_tariff_line
  ON extra_charge_tariff (rate_provider_id, country, effective_from DESC, created_at DESC) WHERE scope = 'LINE';
CREATE INDEX IF NOT EXISTS ix_extra_charge_tariff_port
  ON extra_charge_tariff (port_place_id, effective_from DESC, created_at DESC) WHERE scope = 'PORT';

INSERT INTO extra_charge_zone (port_country, zone_code, name, name_fr, sort_order, is_default, match_countries, match_regions, match_words) VALUES
  ('CM', 'CITY',      'Douala or Kribi',  'Douala ou Kribi',  10, true,  '{}',   '{littoral}', '{douala,bonaberi,kribi,edea}'),
  ('CM', 'CENTRE',    'Centre and South', 'Centre et Sud',    20, false, '{}',   '{centre,center,south,sud}', '{yaounde,nsimalen,mfou,obala,bafia,mbalmayo,ebolowa,sangmelima,ambam,kye-ossi}'),
  ('CM', 'EAST_WEST', 'East and West',    'Est et Ouest',     30, false, '{}',   '{east,est,west,ouest,north-west,nord-ouest,south-west,sud-ouest}', '{bertoua,batouri,abong-mbang,bafoussam,dschang,foumban,mbouda,bangangte,bafang,bamenda,mamfe,kumba,buea,tiko,limbe,garoua-boulai,yokadouma}'),
  ('CM', 'NORTH',     'North',            'Nord',             40, false, '{}',   '{north,nord,far north,far-north,extreme-nord,adamawa,adamaoua}', '{garoua,maroua,ngaoundere,kousseri,yagoua,kaele,mokolo,meiganga,touboro}'),
  ('CM', 'TD',        'Chad (transit)',   'Tchad (transit)',  50, false, '{TD}', '{}', '{tchad,chad,ndjamena,n''djamena,moundou,abeche,sarh,bongor}'),
  ('CM', 'CF',        'Central African Republic (transit)', 'République centrafricaine (transit)', 60, false, '{CF}', '{}', '{centrafrique,central african republic,bangui,berberati,bouar,bambari}')
ON CONFLICT (port_country, zone_code) DO NOTHING;

-- ── The shipping lines ──────────────────────────────────────────────────────

INSERT INTO extra_charge_tariff (scope, country, rate_provider_id, effective_from, is_fallback, source_name, source_url, body)
SELECT 'LINE', 'CM', rp.rate_provider_id, c.effective_from, c.is_fallback, c.source_name, c.source_url, c.body
  FROM (VALUES
    ('MAERSK', DATE '2024-01-25', true, 'Maersk, Cameroon import, 25/01/2024',
     'https://www.maersk.com/local-information/imea/cameroon/import',
     $card$ {
       "currency": "XAF", "first_days": 10,
       "prices": {
         "DRY":     { "20": { "first": 7092,  "then": 12962, "empty": 7400 },  "40": { "first": 13465, "then": 25445, "empty": 15000 }, "45": { "first": 14185, "then": 25445, "empty": 15000 } },
         "SPECIAL": { "20": { "first": 7092,  "then": 12962, "empty": 7400 },  "40": { "first": 13465, "then": 25445, "empty": 15000 }, "45": { "first": 14185, "then": 25445, "empty": 15000 } },
         "REEFER":  { "20": { "first": 37500, "then": 37500, "empty": 37500 }, "40": { "first": 75000, "then": 75000, "empty": 75000 }, "45": { "first": 75000, "then": 75000, "empty": 75000 } }
       },
       "free": [
         { "zone": "CITY",      "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 2 },  "empty": { "DRY": 2,  "SPECIAL": 2,  "REEFER": 2 } },
         { "zone": "CENTRE",    "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 2 },  "empty": { "DRY": 4,  "SPECIAL": 4,  "REEFER": 2 } },
         { "zone": "EAST_WEST", "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 2 },  "empty": { "DRY": 5,  "SPECIAL": 5,  "REEFER": 2 } },
         { "zone": "NORTH",     "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 2 },  "empty": { "DRY": 7,  "SPECIAL": 7,  "REEFER": 2 } },
         { "zone": "TD",        "port": { "DRY": 18, "SPECIAL": 18, "REEFER": 4 },  "empty": { "DRY": 40, "SPECIAL": 40, "REEFER": 14 } },
         { "zone": "CF",        "port": { "DRY": 18, "SPECIAL": 18, "REEFER": 10 }, "empty": { "DRY": 40, "SPECIAL": 40, "REEFER": 20 } }
       ]
     } $card$::jsonb),
    ('CMA_CGM', DATE '2024-10-14', false, 'CMA CGM, Demurrage and Detention Cameroon, 14/10/2024',
     'https://www.cma-cgm.com/assets/public/documents/DD_Tarifs_CAMEROON_2024-10-14.pdf',
     $card$ {
       "currency": "XAF", "first_days": 10,
       "prices": {
         "DRY":     { "20": { "first": 7092,  "then": 12962, "empty": 7400 },  "40": { "first": 13465, "then": 25444, "empty": 15000 }, "45": { "first": 13465, "then": 25444, "empty": 15000 } },
         "SPECIAL": { "20": { "first": 7092,  "then": 12962, "empty": 7400 },  "40": { "first": 13465, "then": 25444, "empty": 15000 }, "45": { "first": 13465, "then": 25444, "empty": 15000 } },
         "REEFER":  { "20": { "first": 37500, "then": 37500, "empty": 37500 }, "40": { "first": 75000, "then": 75000, "empty": 75000 }, "45": { "first": 75000, "then": 75000, "empty": 75000 } }
       },
       "free": [
         { "zone": "CITY",      "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 2 },  "empty": { "DRY": 2,  "SPECIAL": 2,  "REEFER": 2 } },
         { "zone": "CENTRE",    "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 2 },  "empty": { "DRY": 2,  "SPECIAL": 2,  "REEFER": 2 } },
         { "zone": "EAST_WEST", "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 2 },  "empty": { "DRY": 2,  "SPECIAL": 2,  "REEFER": 2 } },
         { "zone": "NORTH",     "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 2 },  "empty": { "DRY": 7,  "SPECIAL": 7,  "REEFER": 7 } },
         { "zone": "TD",        "port": { "DRY": 21, "SPECIAL": 15, "REEFER": 15 }, "empty": { "DRY": 30, "SPECIAL": 15, "REEFER": 15 }, "first_days": 0 },
         { "zone": "CF",        "port": { "DRY": 21, "SPECIAL": 15, "REEFER": 15 }, "empty": { "DRY": 30, "SPECIAL": 15, "REEFER": 15 }, "first_days": 0 }
       ]
     } $card$::jsonb),
    ('HAPAG_LLOYD', DATE '2024-04-01', false, 'Hapag-Lloyd, Detention and Demurrage Cameroon, 01/04/2024',
     'https://www.hapag-lloyd.com/content/dam/website/downloads/detention_demurrage/DND_CM_Jul_2024.pdf',
     $card$ {
       "currency": "XAF", "first_days": 10,
       "prices": {
         "DRY":     { "20": { "first": 7092,  "then": 12962.4, "empty": 7400 },  "40": { "first": 13465.2, "then": 25444.8, "empty": 15000 }, "45": { "first": 13465.2, "then": 25444.8, "empty": 15000 } },
         "SPECIAL": { "20": { "first": 7092,  "then": 12962.4, "empty": 7400 },  "40": { "first": 13465.2, "then": 25444.8, "empty": 15000 }, "45": { "first": 13465.2, "then": 25444.8, "empty": 15000 } },
         "REEFER":  { "20": { "first": 37500, "then": 37500,   "empty": 37500 }, "40": { "first": 75000,   "then": 75000,   "empty": 75000 }, "45": { "first": 75000,   "then": 75000,   "empty": 75000 } }
       },
       "free": [
         { "zone": "CITY",      "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 5 }, "empty": { "DRY": 2,  "SPECIAL": 2,  "REEFER": 2 } },
         { "zone": "CENTRE",    "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 5 }, "empty": { "DRY": 4,  "SPECIAL": 4,  "REEFER": 4 } },
         { "zone": "EAST_WEST", "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 5 }, "empty": { "DRY": 4,  "SPECIAL": 4,  "REEFER": 4 } },
         { "zone": "NORTH",     "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 5 }, "empty": { "DRY": 7,  "SPECIAL": 7,  "REEFER": 7 } },
         { "zone": "TD",        "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 5 }, "empty": { "DRY": 25, "SPECIAL": 25, "REEFER": 25 } },
         { "zone": "CF",        "port": { "DRY": 11, "SPECIAL": 11, "REEFER": 5 }, "empty": { "DRY": 25, "SPECIAL": 25, "REEFER": 25 } }
       ]
     } $card$::jsonb)
  ) AS c (code, effective_from, is_fallback, source_name, source_url, body)
  JOIN rate_provider rp ON rp.kind = 'SHIPPING_LINE' AND rp.code = c.code
 WHERE NOT EXISTS (
   SELECT 1 FROM extra_charge_tariff t WHERE t.scope = 'LINE' AND t.country = 'CM' AND t.rate_provider_id = rp.rate_provider_id
 )
ON CONFLICT DO NOTHING;

-- ── The ports ───────────────────────────────────────────────────────────────

INSERT INTO extra_charge_tariff (scope, country, port_place_id, effective_from, is_estimate, is_fallback, source_name, source_url, body)
SELECT 'PORT', 'CM', gp.geo_place_id, c.effective_from, c.is_estimate, c.is_fallback, c.source_name, c.source_url, c.body
  FROM (VALUES
    ('douala', DATE '2022-02-22', false, true, 'RTC Douala operating rules, Annex IV, and price list of 22/02/2022',
     'https://rtcdouala.cm/wp-content/uploads/2023/09/REX-RTC.pdf',
     $card$ {
       "currency": "XAF",
       "storage": {
         "free_days": 11, "working_days": true,
         "bands": [
           { "to": 20,   "local": { "20": 600,   "40": 1200 },  "transit": { "20": 150,  "40": 300 } },
           { "to": 40,   "local": { "20": 2400,  "40": 4800 },  "transit": { "20": 600,  "40": 1200 } },
           { "to": 70,   "local": { "20": 7200,  "40": 14400 }, "transit": { "20": 1800, "40": 3600 } },
           { "to": null, "local": { "20": 12000, "40": 24000 }, "transit": { "20": 3000, "40": 6000 } }
         ],
         "shares": [ { "name": "PAD", "percent": 50 }, { "name": "RTC", "percent": 50 } ],
         "transit_zones": ["NORTH", "TD", "CF"]
       },
       "yard": { "after_days": 15, "amount": { "20": 100000, "40": 200000 } },
       "plugging": { "per_day": { "20": 13000, "40": 13000 } }
     } $card$::jsonb),
    ('kribi', DATE '2022-07-01', true, false, 'KCT Kribi price list, published 08/02/2024. Yard Occupancy is Douala''s.',
     'https://logistiquemagazine.com/les-cles-de-la-transparence-comprendre-chaque-ligne-de-votre-facture-de-dedouanement-a-limportation-au-cameroun-partie-4-formalites-denlevement/',
     $card$ {
       "currency": "XAF",
       "storage": {
         "free_days": 11, "working_days": true,
         "bands": [
           { "to": 30,   "local": { "20": 1701,  "40": 3402 },  "transit": { "20": 424,  "40": 854 } },
           { "to": 40,   "local": { "20": 3402,  "40": 6811 },  "transit": { "20": 854,  "40": 1701 } },
           { "to": 50,   "local": { "20": 6811,  "40": 13615 }, "transit": { "20": 1701, "40": 3402 } },
           { "to": null, "local": { "20": 13615, "40": 27230 }, "transit": { "20": 3402, "40": 6811 } }
         ],
         "shares": [ { "name": "KCT", "percent": 100 } ],
         "transit_zones": ["TD", "CF"]
       },
       "yard": { "after_days": 15, "amount": { "20": 100000, "40": 200000 } },
       "plugging": { "per_day": { "20": 9000, "40": 9000 } }
     } $card$::jsonb)
  ) AS c (query_key, effective_from, is_estimate, is_fallback, source_name, source_url, body)
  JOIN geo_place gp ON gp.query_key = c.query_key
 WHERE NOT EXISTS (
   SELECT 1 FROM extra_charge_tariff t WHERE t.scope = 'PORT' AND t.port_place_id = gp.geo_place_id
 )
ON CONFLICT DO NOTHING;
