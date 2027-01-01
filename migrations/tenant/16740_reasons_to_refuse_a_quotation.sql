-- ============================================================================
-- TENANT DB: 16740 Reasons of its own to refuse a quotation (QUO-12).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 10772  signature_reason
-- 10784  signature_reason.kind, and the five reasons to refuse a paper
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- A client who refuses a quotation chose among the reasons for refusing to
-- sign a paper ("I am not authorised to sign this"). None of them says why an
-- offer was not taken, which is what the company has to learn. The owner agreed
-- six for a quotation.
--
-- ── SCHEMA ─────────────────────────────────────────────────────────────────
-- signature_reason.doc_type: the kind of paper a reason is for. A kind of paper
-- that has reasons of its own is offered those alone; every other one is
-- offered the reasons with no kind named, as today.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- Six rows are added. No row is changed or taken off: a refusal already given
-- keeps its code and its words.
--
-- DOWN (manual):
--   DELETE FROM signature_reason WHERE doc_type = 'QUOTATION';
--   ALTER TABLE signature_reason DROP COLUMN IF EXISTS doc_type;
-- ============================================================================

ALTER TABLE signature_reason ADD COLUMN IF NOT EXISTS doc_type text;

COMMENT ON COLUMN signature_reason.doc_type IS
  'The one kind of paper this reason is offered for (QUOTATION). NULL = every kind that has no reasons of its own.';

INSERT INTO signature_reason (reason_code, label_en, label_fr, sort_order, is_active, kind, doc_type) VALUES
  ('QUOTATION_PRICE',      'The price is too high',                     'Le prix est trop élevé',                10, true, 'DECLINE', 'QUOTATION'),
  ('QUOTATION_COMPETITOR', 'We chose another provider',                 'Nous avons choisi un autre prestataire', 20, true, 'DECLINE', 'QUOTATION'),
  ('QUOTATION_DATES',      'The dates do not suit us',                  'Les dates ne nous conviennent pas',     30, true, 'DECLINE', 'QUOTATION'),
  ('QUOTATION_POSTPONED',  'The shipment is postponed or cancelled',    'L''expédition est reportée ou annulée', 40, true, 'DECLINE', 'QUOTATION'),
  ('QUOTATION_INCOMPLETE', 'Something is missing or wrong',             'Il manque quelque chose ou il y a une erreur', 50, true, 'DECLINE', 'QUOTATION'),
  ('QUOTATION_OTHER',      'Another reason',                            'Autre motif',                           60, true, 'DECLINE', 'QUOTATION')
ON CONFLICT (reason_code) DO NOTHING;
