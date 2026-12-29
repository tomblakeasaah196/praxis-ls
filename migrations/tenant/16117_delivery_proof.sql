-- ============================================================================
-- TENANT DB 16117: how we know the client has the goods, and the delivery note a
-- goods receipt points to (BIL-10, owner decisions, 29/12/2026).
--
-- Depends on: 10695 (delivery_note.received_by_name, signature_vault_id),
--             0240 (goods_received_note).
--
-- delivery_note.proof_kind      SIGNED_COPY, CLIENT_MESSAGE or NONE: how whoever
--                               confirmed the delivery knew. Null before this.
-- delivery_note.proof_vault_id  the client's message, when that is how.
-- delivery_note.proof_reason    why there is no signed copy.
-- goods_received_note.delivery_note_id
--                               goods delivered straight to a client: the note
--                               they signed for them.
--
-- Plain columns: a table made before 13791 gains no constraint (its header, and
-- migration-constraint-ordering.test.js). packages/shared/rules/delivery-proof.js
-- and the two services hold the rules. No row is changed. Rerunnable.
-- ============================================================================

ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS proof_kind text;
ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS proof_vault_id uuid;
ALTER TABLE delivery_note ADD COLUMN IF NOT EXISTS proof_reason text;
COMMENT ON COLUMN delivery_note.proof_kind IS
  'How the delivery was confirmed by hand (16117): SIGNED_COPY, CLIENT_MESSAGE or NONE. A signature that came later is in signature_vault_id or signature_request_id.';
COMMENT ON COLUMN delivery_note.proof_vault_id IS 'The client''s message that confirms the delivery (16117).';
COMMENT ON COLUMN delivery_note.proof_reason IS 'Why there was no signed copy the day the delivery was confirmed (16117).';

ALTER TABLE goods_received_note ADD COLUMN IF NOT EXISTS delivery_note_id uuid;
COMMENT ON COLUMN goods_received_note.delivery_note_id IS
  'Goods delivered straight to a client: the delivery note they signed, or answered for (16117).';
CREATE INDEX IF NOT EXISTS ix_grn_delivery_note ON goods_received_note (delivery_note_id) WHERE delivery_note_id IS NOT NULL;

-- VERIFICATION
--   SELECT table_name, column_name FROM information_schema.columns
--    WHERE table_schema = current_schema()
--      AND (table_name, column_name) IN (('delivery_note', 'proof_kind'), ('delivery_note', 'proof_vault_id'),
--           ('delivery_note', 'proof_reason'), ('goods_received_note', 'delivery_note_id'));
--
-- DOWN
-- DROP INDEX IF EXISTS ix_grn_delivery_note;
-- ALTER TABLE goods_received_note DROP COLUMN IF EXISTS delivery_note_id;
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS proof_reason;
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS proof_vault_id;
-- ALTER TABLE delivery_note DROP COLUMN IF EXISTS proof_kind;
