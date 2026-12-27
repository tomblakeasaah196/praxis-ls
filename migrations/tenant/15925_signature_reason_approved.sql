-- ============================================================================
-- TENANT DB: 15925 "Approved", a reason to sign (QUO-7).
--
-- ── DEPENDENCIES ───────────────────────────────────────────────────────────
-- 10772  signature_reason
--
-- ── WHY ────────────────────────────────────────────────────────────────────
-- Approving a quotation signs it for the company. The reasons shipped so far
-- approve a dispatch or a payment, or accept what somebody else wrote: none of
-- them is what we say of our own offer, and the reason prints on the signature.
--
-- ── DATA ───────────────────────────────────────────────────────────────────
-- One row is added. A company that already has a reason with this code keeps
-- its own. No signature is touched.
--
-- DOWN (manual):
--   DELETE FROM signature_reason WHERE reason_code = 'APPROVED';
-- ============================================================================

INSERT INTO signature_reason (reason_code, label_en, label_fr, sort_order)
VALUES ('APPROVED', 'Approved', 'Approuvé', 5)
ON CONFLICT (reason_code) DO NOTHING;
