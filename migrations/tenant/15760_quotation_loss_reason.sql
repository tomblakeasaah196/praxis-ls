-- ============================================================================
-- TENANT DB — 15760 Why a quotation is priced at or below its cost (Dec 2026).
--
-- Margin Simulation asked for a written reason before a price at or below cost
-- went for approval. It is gone (owner's decision, 23/12/2026) and the check
-- moves to where the price now lives: a quotation whose charges bring in no
-- more than they cost is sent for approval with a reason, and the approver
-- reads it beside the figures.
--
--   quotation.loss_reason   the reason, as Sales wrote it. NULL when the
--                           quotation earns something, and cleared again when
--                           its charges change, because a reason given for other
--                           prices is not one for these (quotation.service).
--
-- A plain column: when it is required is decided by packages/shared
-- `quotation.needsLossReason`, not by a CHECK (rule 13791).
-- ============================================================================

ALTER TABLE quotation ADD COLUMN IF NOT EXISTS loss_reason text;

COMMENT ON COLUMN quotation.loss_reason IS
  'Why it was sent for approval priced at or below its cost (15760). NULL when it earns something; cleared when its charges change.';

-- DOWN
-- ALTER TABLE quotation DROP COLUMN IF EXISTS loss_reason;
