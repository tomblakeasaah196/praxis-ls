/**
 * OUR signature on a paper of an operations file (owner decision, 26/12/2026:
 * "the approval chain, the last approver's signature is kept there ... so that
 * when it is approved and comes back to me it is already signed, and then we
 * can send it out for signatures").
 *
 * ── HOW IT GOES ─────────────────────────────────────────────────────────────
 *
 *   1. The last approver presses Approve and confirms it is them, with their
 *      fingerprint, their password or an emailed code. No confirmation, no
 *      approval: `confirm` refuses, and nothing has happened yet.
 *   2. The approval numbers the paper.
 *   3. `seal` puts their signature on the numbered paper: their own image when
 *      they have one, and always their name and the JOB TITLE on their employee
 *      record. The role they hold in the app is never printed.
 *   4. The paper may leave for the client. Not before: `paper-send` asks
 *      `awaited`.
 *
 * The confirmation is checked against the paper as the approver read it, which
 * is why it is settled before the number exists and the signature is written
 * after it does.
 *
 * ── WHEN THE PAPER IS OPENED AGAIN ──────────────────────────────────────────
 *
 * `withdraw` takes our signature off and closes the link the client was sent: a
 * signature speaks for the paper it was put on, and that paper is changing. A
 * copy printed before then verifies as replaced, never as a broken link.
 *
 * ── WHEN THE SIGNATURE CANNOT BE WRITTEN ────────────────────────────────────
 *
 * The approval stands and the paper says it still waits for our signature: an
 * approver who was never given the company seal their settings require has
 * still decided. Somebody who can sign then does, on the paper's own page. It
 * is logged as an error, because it is a gap somebody has to close.
 *
 * ── A COMPANY THAT DOES NOT SIGN IN THE APP ─────────────────────────────────
 *
 * With signatures switched off, or no way of signing on screen left for this
 * paper in its signature settings, nobody is asked and nothing waits.
 *
 * All of it is asked of the signature engine (Vault, MOD-64). Nothing here
 * decides what a signature is worth.
 */
"use strict";

const { logger } = require("../../../config/logger");
const { identityPrefix } = require("../../../shared/db/identity-schema");
const byHand = require("../../../services/signatures/by-hand");

// Read when used: the signature engine loads the paper back through its template.
const engine = () => require("../../vault/document_signature/document_signature.service");
const proofs = () => require("../../vault/document_signature/signing-proof.service");
const presets = () => require("../../../services/signatures/presets");
const requests = () => require("../../vault/signature_request/signature_request.service");
const { isolated } = require("../../hr/payroll/payslip.seal");

/** The one way of signing that is not a signature on screen. */
const ON_PAPER = "PRINT_SIGN";

/** What a signature taken back says to whoever verifies an old copy. The reason
 *  the paper was opened again is ours, and is not said there. */
const REPLACED = "The document was corrected after it was signed. A new version replaces it.";
/** And why, when the paper itself is cancelled. */
const CANCELLED = "The document was cancelled.";
/** A signing request that can still be answered, or that a change left behind. */
const OPEN_REQUEST = new Set(["DRAFT", "SENT", "PARTIALLY_SIGNED", "AMENDED"]);

/** What a page shows of one signature. */
const shown = (s) => (s ? { name: s.signer_name, title: s.signer_role || null, signed_at: s.signed_at } : null);

/** The client's: given online, or by hand on a printed copy, and then the copy and who of ours confirmed it. */
async function theirsShown(client, s) {
  if (!s || !byHand.isByHand(s)) return shown(s);
  const seen = (await byHand.confirmations(client, [s])).get(s.signature_id);
  return { ...shown(s), by_hand: true, copy: s.document_vault_id || null, confirmed_by: (seen && seen.by) || null, confirmed_at: (seen && seen.at) || null };
}

/**
 * @param {object} paper
 *   docType  "TRANSIT_ORDER"
 *   prefix   the entity_ref prefix, `transit_order`
 *   reason   why we sign it, printed on the signature: a code of the company's
 *            own list of reasons (Vault, 10772). A delivery note is approved
 *            for dispatch, a transit order is reviewed and accepted. A company
 *            that switched that reason off prints none.
 */
function paperSignature({ docType, prefix, reason }) {
  const ref = (id) => `${prefix}:${id}`;

  /** The ways this company signs this paper on screen, the usual one first. */
  async function ways(client) {
    const { rows } = await client.query("SELECT state FROM feature_state WHERE feature_key = 'signatures'");
    if (!rows[0] || rows[0].state !== "on") return [];
    try {
      const menu = await presets().resolveMenu(client, { docType });
      const codes = menu.cards.map((c) => c.preset_code).filter((c) => c !== ON_PAPER);
      return codes.includes(menu.default) ? [menu.default, ...codes.filter((c) => c !== menu.default)] : codes;
    } catch (err) {
      if (err && err.code === "EMPTY_SIGNATURE_MENU") return [];
      throw err;
    }
  }

  /** Does this company sign this paper in the app at all? */
  const used = async (client) => (await ways(client)).length > 0;

  /** The signatures that stand on it: ours, and the client's, online or by hand. */
  async function read(client, id) {
    const { rows } = await client.query(
      `SELECT signature_id, party, signer_name, signer_role, signed_at, assurance_level, document_vault_id FROM document_signature
        WHERE entity_ref = $1 AND revoked_at IS NULL ORDER BY signed_at DESC`,
      [ref(id)],
    );
    return {
      ours: shown(rows.find((s) => s.party === "INTERNAL")),
      theirs: await theirsShown(client, rows.find((s) => s.party !== "INTERNAL")),
    };
  }

  /**
   * The client's side when nothing was signed through a request: one of ours
   * filed the copy they signed by hand, which the trail holds the name and the
   * day of. Null while there is no such copy on a paper that is signed.
   */
  async function filed(client, id, { copy, name, at }) {
    if (!copy || !at) return null;
    const people = await identityPrefix(client);
    const { rows } = await client.query(
      `SELECT COALESCE(l.actor_name_snapshot, u.full_name) AS by, l.created_at AS at
         FROM ledger_seen l LEFT JOIN ${people}person_seen u ON u.user_id = l.actor_user_id
        WHERE l.entity_ref = $1 AND l.action = ANY ($2) AND l.actor_user_id IS NOT NULL
        ORDER BY l.created_at DESC, l.ledger_id DESC LIMIT 1`,
      [ref(id), ["signed", "delivered", "signed_copy_added"].map((act) => `${prefix}.${act}`)],
    );
    const [who] = rows;
    return { name: name || null, title: null, signed_at: at, by_hand: true, copy, confirmed_by: (who && who.by) || null, confirmed_at: (who && who.at) || null };
  }

  /** The client was asked to sign and has not answered: whom, and since when. */
  async function asked(client, id) {
    const { rows } = await client.query(
      `SELECT string_agg(p.full_name, ', ' ORDER BY p.sequence_no) AS names, r.created_at AS at
         FROM signature_request r
         JOIN signature_party p ON p.request_id = r.request_id AND p.party_kind = 'COUNTERPARTY'
        WHERE r.entity_ref = $1 AND r.status = ANY($2)
        GROUP BY r.request_id, r.created_at
        ORDER BY r.created_at DESC LIMIT 1`,
      [ref(id), [...OPEN_REQUEST].filter((s) => s !== "DRAFT")],
    );
    return rows[0] || null;
  }

  /** Is our signature still missing, in a company that signs this paper? */
  const awaited = async (client, id) => !(await read(client, id)).ours && used(client);

  /**
   * The last approver confirms it is them. Refused (428, SIGNING_PROOF_REQUIRED)
   * without a confirmation, which is the screen's cue to ask for one.
   */
  async function confirm(client, { id, actor, proof }) {
    if (!(await used(client))) return null;
    return proofs().settle(client, { actor, docType, entityRef: ref(id), proof });
  }

  /** Write the approver's signature. Answers whether it is there. */
  async function seal(client, { id, entityId = null, actor = {}, settled, marks = null }) {
    try {
      await isolated(client, async () => {
        const cards = await ways(client);
        const policy = await engine().stampDefaults(client, docType);
        const reasons = await engine().reasons(client);
        const drawn = Boolean(marks && marks.signature && marks.signature.image);
        // The seal of the paper's own company, when this person holds it. One
        // the settings REQUIRE is asked for by the engine whatever is said here.
        const holdsSeal = Boolean(marks && (marks.seals || []).some((s) => s.image && String(s.entity_id) === String(entityId)));
        await engine().signInternal(client, {
          entityRef: ref(id),
          docType,
          // Their own image, on the card that draws one.
          presetCode: drawn && cards.includes("DRAWN") ? "DRAWN" : cards[0],
          signReason: reasons.some((r) => r.reason_code === reason) ? reason : null,
          actor,
          settled,
          marks,
          applyMySignature: drawn,
          addNameStamp: Boolean(policy.name_stamp && marks && marks.name_stamp && marks.name_stamp.image),
          addCompanySeal: policy.company_seal && holdsSeal,
          supersedeStep: true,
        });
      });
      return true;
    } catch (err) {
      logger.error({ err, entity_ref: ref(id) }, "[paper-signature] approved, but the approver's signature could not be put on it");
      return false;
    }
  }

  /** The paper is opened again: our signature and the client's link stop speaking for it. */
  async function withdraw(client, { id, actor = {} }) {
    await engine().supersedeAll(client, { entityRef: ref(id), actor, reason: REPLACED });
    await endRequests(client, { id, actor, reason: REPLACED });
  }

  /**
   * Nobody is asked to sign it any more: not the client by their link, nor a
   * colleague whose turn it was. What is signed stays signed. A paper that is
   * cancelled ends them too (SIG-10): its page told the next one to sign it.
   */
  async function endRequests(client, { id, actor = {}, reason = CANCELLED }) {
    for (const r of await requests().list(client, { entityRef: ref(id) })) {
      if (OPEN_REQUEST.has(r.status)) await requests().voidRequest(client, { id: r.request_id, reason, actor });
    }
  }

  return { asked, awaited, confirm, endRequests, filed, read, seal, used, withdraw };
}

module.exports = { paperSignature, OPEN_REQUEST, REPLACED };
