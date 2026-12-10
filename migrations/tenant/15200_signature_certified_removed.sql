-- ============================================================================
-- TENANT DB — 15200 Certified signing (QES) leaves the product.
--
-- Configure review, tracker SET-02 (10/12/2026). The owner's decision: every
-- signature feature except My Signature goes, and Certified Signing through a
-- third-party provider was never used, so its data is wiped rather than kept.
-- The code went in the same change: the qes and qes_public modules, the
-- provider adapter, the poll and quota jobs, the Document Signatures settings
-- page and the platform console's provider card.
--
-- What stays: My Signature, signing requests and their chains, the public
-- signing page (draw, upload a picture, or print and sign), paper
-- reconciliation, verification and the signature core. The assurance level
-- 'QES' stays in the CHECK constraints of 10771/10772 on purpose: changing a
-- constraint on an existing table is its own migration with its own risk, and
-- a value nothing writes is harmless.
--
--   signature_usage_ledger  the per-envelope charge (10786). Dropped first: it
--                           references qes_envelope.
--   qes_envelope            the provider's envelopes (10785).
--   event_type qes.*        the five envelope and quota events (10787).
--   feature_state           the tenant half of the `signatures.qes` switch
--                           (10780). The platform half is platform seed 9190.
--   signature_preset        the CERTIFIED card (10772).
--   signature_policy        CERTIFIED is stripped from every document type's
--                           `allowed` list and `default`. A list that held
--                           only CERTIFIED becomes STAMP, because nobody can
--                           edit these lists any more (the settings page went)
--                           and an empty one could never be signed.
--   allowed_presets         the same strip on signing requests and parties. Both
--                           columns CHECK at least one element (10781, 10782),
--                           so a CERTIFIED-only array becomes STAMP.
--   setting qes.*           the webhook registration the provider service wrote.
--   integration_secret      the tenant's own provider key, `qes_signwell`.
--
-- Idempotent: every statement is a DROP IF EXISTS, or a DELETE or UPDATE
-- whose WHERE no longer matches once it has run.
--
-- NOTE: no semicolons inside string literals. The idempotency checker finds a
-- statement by slicing between semicolons without tracking quotes.
-- ============================================================================

-- DESTRUCTIVE: certified signing removed by owner decision (SET-02), never used, its charges are wiped
DROP TABLE IF EXISTS signature_usage_ledger;

-- DESTRUCTIVE: certified signing removed by owner decision (SET-02), never used, its envelopes are wiped
DROP TABLE IF EXISTS qes_envelope;

-- DESTRUCTIVE: nothing emits the certified envelope or quota events any more (SET-02)
DELETE FROM event_type
 WHERE key IN ('qes.envelope_created', 'qes.envelope_completed', 'qes.envelope_declined',
               'qes.envelope_failed', 'qes.quota_low');

-- DESTRUCTIVE: the signatures.qes switch is gone with the feature (SET-02), platform seed 9190 removes its catalogue row
DELETE FROM feature_state WHERE feature_key = 'signatures.qes';

-- CERTIFIED out of every document type's menu. Rows that held nothing else
-- become STAMP, which every signable type offers.
UPDATE setting
   SET value = jsonb_set(
         value, '{allowed}',
         COALESCE(
           NULLIF(
             (SELECT jsonb_agg(a.elem) FROM jsonb_array_elements(setting.value->'allowed') AS a(elem)
               WHERE a.elem <> '"CERTIFIED"'::jsonb),
             '[]'::jsonb),
           '["STAMP"]'::jsonb))
 WHERE section = 'signature_policy'
   AND jsonb_typeof(value) = 'object'
   AND jsonb_typeof(value->'allowed') = 'array'
   AND value->'allowed' @> '["CERTIFIED"]'::jsonb;

UPDATE setting
   SET value = jsonb_set(value, '{default}', to_jsonb(COALESCE(value->'allowed'->>0, 'STAMP')))
 WHERE section = 'signature_policy'
   AND jsonb_typeof(value) = 'object'
   AND value->>'default' = 'CERTIFIED';

-- The same strip on requests and parties already raised.
UPDATE signature_request
   SET allowed_presets = CASE WHEN cardinality(allowed_presets) > 1
                              THEN array_remove(allowed_presets, 'CERTIFIED')
                              ELSE ARRAY['STAMP']::text[] END
 WHERE 'CERTIFIED' = ANY (allowed_presets);

UPDATE signature_party
   SET allowed_presets = CASE WHEN cardinality(allowed_presets) > 1
                              THEN array_remove(allowed_presets, 'CERTIFIED')
                              ELSE ARRAY['STAMP']::text[] END
 WHERE 'CERTIFIED' = ANY (allowed_presets);

-- DESTRUCTIVE: the CERTIFIED card is gone (SET-02), no signature was ever made with it
DELETE FROM signature_preset WHERE preset_code = 'CERTIFIED';

-- DESTRUCTIVE: the provider webhook registration the certified signing service kept (SET-02)
DELETE FROM setting WHERE section = 'qes';

-- DESTRUCTIVE: the tenant's own certified signing provider key (SET-02), the owner asked for it wiped
DELETE FROM setting WHERE section = 'integration_secret' AND key = 'qes_signwell';

-- ============================================================================
-- VERIFY
--   SELECT to_regclass('qes_envelope'), to_regclass('signature_usage_ledger');  -- expect null, null
--   SELECT count(*) FROM event_type WHERE key LIKE 'qes.%';                     -- expect 0
--   SELECT count(*) FROM signature_preset WHERE preset_code = 'CERTIFIED';      -- expect 0
--   SELECT key, value FROM setting WHERE section = 'signature_policy'
--      AND value::text LIKE '%CERTIFIED%';                                       -- expect none
--
-- DOWN
-- IRREVERSIBLE: certified signing was removed by owner decision (SET-02) and
-- its rows were wiped on purpose. Restoring the rows means restoring the
-- pre-deploy dump. To restore only the SHAPES, re-run 10785, 10786 and 10787,
-- 10772's CERTIFIED row and 10780's signatures.qes feature_state row.
-- ============================================================================
