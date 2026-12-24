/**
 * Who may be handed what from the company memory, and whether the company has
 * a memory at all. Read by ingestion (may we store?) and by retrieval (may we
 * read, and which cards may THIS reader see?).
 *
 * ── THE SWITCH ──────────────────────────────────────────────────────────────
 *
 * `ai.vectorization` in the tenant's `feature_state`. Off means off in both
 * directions: nothing of the company is embedded, and nothing already stored
 * is read. Retrieval used to check nothing, so a company that switched the
 * memory off kept being answered from the cards it had.
 *
 * ── THE READER'S RIGHTS ─────────────────────────────────────────────────────
 *
 * A card carries a `confidentiality` tag, and until 23/12/2026 that tag was
 * the whole check: retrieval served every "normal" card to every caller. But
 * no caller was ever given any other tag (`req.aiAllowed` was read and never
 * set), and "normal" is not a right: a person with no grant on clients was
 * handed client cards, tax number included, in the same prompt that tells the
 * model to ground its answer in them. The tools beside them refused that same
 * person, correctly.
 *
 * So a card now follows the rule its record's tools follow. Each kind of card
 * names the view right of its module (`entity-cards.js`), and a reader is
 * handed a kind only if `action-authz` would let them run a read that asks
 * for that right: the same grants, the same CEO rule, the same refusal when
 * the module is switched off for the company. Fail closed: no reader, no
 * cards; a kind with no rule (a retired kind, a kind this file has never heard
 * of, a mail thread) is never served here.
 *
 * Mail threads live in the same tables and are NOT served to the assistant's
 * grounding at all: who may read a thread depends on the mailbox, its members
 * and its shares (mail/triage/visibility), which a kind cannot express. The
 * mailbox's own search asks for that kind by name and proves each hit.
 */
"use strict";

const actionAuthz = require("./action-authz");
const entityCards = require("./knowledge/entity-cards");

const FEATURE_KEY = "ai.vectorization";

/** Is the company memory on for this tenant and environment? Only `on` is on. */
async function isVectorizationOn(client) {
  try {
    const { rows } = await client.query(
      "SELECT state FROM feature_state WHERE feature_key = $1",
      [FEATURE_KEY],
    );
    return rows.length > 0 && rows[0].state === "on";
  } catch {
    // taxonomy: degraded-optional: no feature_state, or it cannot be read, means no memory: nothing is embedded and nothing is read.
    return false;
  }
}

/** kind → the right its reader needs, as a read the authorisation rule can judge. */
const RULES = entityCards.BUILDERS.map((b) => ({
  kind: b.kind,
  def: { action_key: `memory:${b.kind}`, required_permission: b.permission, is_write: false },
}));

/**
 * The kinds of card this reader may be handed, [] when there is no reader.
 * `user` is the caller as the routes know them: { user_id, role_ids, is_ceo }.
 */
async function readableKinds(client, user) {
  if (!user || !client) return [];
  const allowed = await actionAuthz.allowedOf(client, user, RULES.map((r) => r.def));
  const ok = new Set(allowed.map((d) => d.action_key));
  return RULES.filter((r) => ok.has(r.def.action_key)).map((r) => r.kind);
}

module.exports = { isVectorizationOn, readableKinds, FEATURE_KEY };
