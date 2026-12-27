-- ============================================================================
-- TENANT DB: 15971 The client reads a milestone's document.
--
-- Depends on: 0310 (milestone_instance), 15921 (the note's "Show to the client").
--
-- WHY. Meeting of 26/12/2026 (MIL-2): the client opens and downloads the document put
-- on a milestone from the journey in their portal, beside the step. Like the note, it
-- leaves the company only where somebody ticked "Show to the client". The box is ticked
-- for a document added from now on, on a milestone the client sees.
--
-- Every document already on a milestone stays with the team: nobody was asked.
-- ============================================================================

ALTER TABLE milestone_instance ADD COLUMN IF NOT EXISTS document_shown_to_client boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN milestone_instance.document_shown_to_client IS
  'The client may open the milestone''s document (evidence_vault_id) from their portal (15971). Read only with is_client_visible: a milestone made internal shows nothing.';

-- DOWN
-- ALTER TABLE milestone_instance DROP COLUMN IF EXISTS document_shown_to_client;
