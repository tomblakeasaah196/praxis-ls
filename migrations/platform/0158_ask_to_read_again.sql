-- ============================================================================
-- PLATFORM: 0158 Asking people to read a new edition
-- ============================================================================
--
-- Ticked when a new edition is published: whoever was asked to read the one before
-- it, in any company, is asked to read this one by that date. Each company's own
-- list of who was asked is in its own database (tenant 16370).

ALTER TABLE platform.reference_edition ADD COLUMN IF NOT EXISTS ask_again_by date;

-- DOWN
-- ALTER TABLE platform.reference_edition DROP COLUMN IF EXISTS ask_again_by;
