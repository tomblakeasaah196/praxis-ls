-- ============================================================================
-- TENANT DB: 15730 an accepted quotation knows its client and its file.
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 0345   quotation (client_id, dossier_id, trg_quotation_updated)
-- 14380  quotation.quote_request_id, quotation.sent_at
-- 14540  quotation.lead_id
-- 15590  quotation.payment_terms_days
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- A quotation sent to a prospect names a company row and no client. When it was
-- accepted, the prospect became a client and an operations file opened, but the
-- quotation itself was never told: `client_id` and `dossier_id` stayed empty.
-- The new client's portal did not list the quotation they had signed, the
-- invoice draft made from it had no client and no file, and the check of an
-- invoice against the accepted quotation of its file never found one.
--
-- Naming the client on a signed quotation would have changed the name block it
-- prints (from the prospect's contact to the client's registrations), and a
-- signature covers that block: every signed copy would have read "amended".
-- So a quotation now keeps the block it went out with:
--
--   party_snapshot   { "name": text, "lines": [text] }, written each time the
--                    quotation is sent. A DRAFT has none and prints what the
--                    client's or the prospect's record says today.
--
-- ── THE 13791 RULE ─────────────────────────────────────────────────────────
-- An existing table gains a PLAIN column only. Its one writer is
-- quotation.document `asSent`.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
--   1. Every quotation that went out keeps the block, and the payment days, it
--      prints today. FIRST, because steps 2 and 3 change where they are read.
--   2. A quotation of a company row that is a client names that client.
--   3. An accepted quotation names the file its request opened.
-- `updated_at` is what the portal shows as the date of an old quotation and
-- what the invoice check sorts by, so the touch trigger rests meanwhile.
--
-- DOWN
-- ALTER TABLE quotation DROP COLUMN IF EXISTS party_snapshot;
-- (the links stay: they are true whatever the column)
--
-- ── VERIFY ─────────────────────────────────────────────────────────────────
-- 0 rows each:
-- SELECT quotation_id FROM quotation WHERE status <> 'DRAFT' AND party_snapshot IS NULL;
-- SELECT q.quotation_id FROM quotation q JOIN lead l USING (lead_id)
--  WHERE q.client_id IS NULL AND l.client_id IS NOT NULL;
-- ============================================================================

ALTER TABLE quotation ADD COLUMN IF NOT EXISTS party_snapshot jsonb;

COMMENT ON COLUMN quotation.party_snapshot IS
  'Who the quotation was addressed to when it was sent, as printed: {name, lines[]} (15730). NULL on a draft.';

ALTER TABLE quotation DISABLE TRIGGER trg_quotation_updated;

UPDATE quotation q
   SET party_snapshot = said.party,
       payment_terms_days = COALESCE(q.payment_terms_days, said.days)
  FROM (
    SELECT s.quotation_id,
           CASE WHEN s.client_id IS NOT NULL OR s.lead_id IS NULL
             THEN jsonb_build_object(
               'name', COALESCE(c.name::text, ''),
               'lines', to_jsonb(array_remove(ARRAY[
                 'NIU ' || NULLIF(c.niu::text, ''),
                 'RCCM ' || NULLIF(c.rccm::text, '')], NULL)))
             ELSE jsonb_build_object(
               'name', COALESCE(NULLIF(l.company_name::text, ''), NULLIF(l.contact_name::text, ''), ''),
               'lines', to_jsonb(array_remove(ARRAY[
                 CASE WHEN btrim(l.contact_name::text) <> '' THEN l.contact_name::text END,
                 CASE WHEN btrim(l.email::text) <> '' THEN l.email::text END], NULL)))
           END AS party,
           CASE WHEN s.client_id IS NOT NULL THEN c.payment_terms_days ELSE l.payment_terms_days END AS days
      FROM quotation s
      LEFT JOIN client_master c ON c.client_id = s.client_id
      LEFT JOIN lead l ON l.lead_id = s.lead_id
  ) said
 WHERE said.quotation_id = q.quotation_id
   AND q.status <> 'DRAFT'
   AND q.party_snapshot IS NULL;

UPDATE quotation q
   SET client_id = l.client_id
  FROM lead l
 WHERE l.lead_id = q.lead_id
   AND q.client_id IS NULL
   AND l.client_id IS NOT NULL;

UPDATE quotation q
   SET dossier_id = r.dossier_id
  FROM quote_request r
 WHERE r.quote_request_id = q.quote_request_id
   AND q.dossier_id IS NULL
   AND r.dossier_id IS NOT NULL
   AND q.status IN ('ACCEPTED', 'CONVERTED');

ALTER TABLE quotation ENABLE TRIGGER trg_quotation_updated;
