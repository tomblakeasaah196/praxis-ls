-- ============================================================================
-- TENANT DB 16730: an outbound order has a number of its own (D1, owner,
-- 31/12/2026: every paper gets its number at approval, never before).
--
-- The lists and the page called an order by the first letters of its id. It now
-- takes a number of the series MOD-36 (Settings, Document Numbering) when it is
-- dispatched, which is its approval (modules/wms/outbound/outbound.service.js).
-- Until then it goes by its file and its client.
--
-- THE ORDERS ALREADY RELEASED take theirs here, in the order they were released:
-- each in the year of its release, for its file's company, else its client's,
-- else the first one. The number is written as the allocator writes it
-- (services/documents/numbering.service.js: the company's prefix, then the
-- scheme saved for the series) and its counter moves with it, so the next order
-- goes on from the last. tests/integration/outbound-number.test.js holds the two
-- together. Orders not released yet, or cancelled, keep no number.
--
-- Rerunnable: only a released order without a number takes one.
-- ============================================================================

ALTER TABLE outbound_order ADD COLUMN IF NOT EXISTS doc_number text;

COMMENT ON COLUMN outbound_order.doc_number IS
  'Its number from the MOD-36 series, taken when it is dispatched and kept for life. Null until then.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_outbound_order_doc_number ON outbound_order (doc_number) WHERE doc_number IS NOT NULL;

DO $$
DECLARE
  o      record;
  scheme jsonb := COALESCE((SELECT value FROM setting WHERE section = 'numbering' AND key = 'MOD-36' AND jsonb_typeof(value) = 'object'), '{}'::jsonb);
  before text := btrim(COALESCE(scheme->>'prefix', ''));
  -- A prefix saved before 15/12/2026 is the code only where the code beside it was empty.
  code   text := CASE WHEN scheme->>'code' IS NULL THEN 'OUT'
                      WHEN btrim(scheme->>'code') = '' AND upper(before) NOT IN ('', 'DOC') THEN before
                      ELSE btrim(scheme->>'code') END;
  sep    text := COALESCE(scheme->>'separator', '-');
  pad    int := CASE WHEN scheme->>'padding' ~ '^[0-9]{1,2}$' THEN (scheme->>'padding')::int ELSE 4 END;
  yearly boolean := COALESCE(scheme->>'reset', '') <> 'never';
  n      int;
  shown  text;
  given  text;
BEGIN
  FOR o IN
    WITH zones AS MATERIALIZED (SELECT name FROM pg_timezone_names),
         ours AS (
           SELECT e.entity_id, e.created_at, COALESCE(NULLIF(btrim(e.doc_prefix), ''), 'DOC') AS prefix,
                  COALESCE(z.name, t.name, 'Africa/Douala') AS zone
             FROM corporate_entity e
             LEFT JOIN zones z ON z.name = btrim(e.timezone)
             LEFT JOIN zones t ON t.name = (SELECT btrim(value #>> '{}') FROM setting WHERE section = 'hr' AND key = 'timezone')
         )
    SELECT x.outbound_order_id AS id, c.entity_id, c.prefix,
           extract(year FROM COALESCE(x.dispatched_at, x.created_at) AT TIME ZONE c.zone)::int AS year
      FROM outbound_order x
      LEFT JOIN dossier_visible d ON d.dossier_id = x.dossier_id
      LEFT JOIN client_master m ON m.client_id = x.client_id
      JOIN ours c ON c.entity_id = COALESCE(d.entity_id, m.entity_id, (SELECT entity_id FROM ours ORDER BY created_at LIMIT 1))
     WHERE x.status = 'DISPATCHED' AND x.doc_number IS NULL
     ORDER BY COALESCE(x.dispatched_at, x.created_at), x.created_at, x.outbound_order_id
  LOOP
    -- Two companies without a prefix would write the same number: the next one is taken then.
    LOOP
      INSERT INTO doc_sequence (module_key, year, entity_id, seq) VALUES ('MOD-36', CASE WHEN yearly THEN o.year ELSE 0 END, o.entity_id, 1)
        ON CONFLICT (module_key, year, entity_id) DO UPDATE SET seq = doc_sequence.seq + 1 RETURNING seq INTO n;
      shown := CASE WHEN NOT yearly THEN NULL WHEN scheme->>'year_digits' = '2' THEN right(o.year::text, 2) ELSE o.year::text END;
      given := concat_ws(sep, o.prefix,
        CASE WHEN code <> '' AND shown IS NOT NULL AND scheme->>'year_joined' = 'true' THEN code || shown
             ELSE NULLIF(concat_ws(sep, NULLIF(code, ''), shown), '') END,
        lpad(n::text, GREATEST(pad, length(n::text)), '0'));
      EXIT WHEN NOT EXISTS (SELECT 1 FROM outbound_order WHERE doc_number = given);
    END LOOP;
    UPDATE outbound_order SET doc_number = given WHERE outbound_order_id = o.id;
  END LOOP;
END
$$;

-- VERIFY: no row.
--   SELECT outbound_order_id FROM outbound_order WHERE status = 'DISPATCHED' AND doc_number IS NULL;
--
-- DOWN
-- DROP INDEX IF EXISTS uq_outbound_order_doc_number;
-- ALTER TABLE outbound_order DROP COLUMN IF EXISTS doc_number;
-- DELETE FROM doc_sequence WHERE module_key = 'MOD-36';
