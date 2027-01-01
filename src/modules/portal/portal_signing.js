/**
 * Accept-and-sign in the client portal — the signature programme's flow, for
 * any signable offer (client portal PR 2 for proposals; meeting 6, owner
 * decision G4, for commercial quotations: "e-signature, exactly like
 * proposals").
 *
 * ── THE SIGNATURE IS THE SIGNATURE PROGRAMME'S, NOT A SECOND ONE ───────────
 *
 * doc/SIGNATURE_ENGINEERING_GUIDE.md already built what "e-sign" means here:
 * a signature request with the counterparty as an ON-FILE party, an emailed
 * six-digit code bound to the document's canonical hash (§6.4), a stamp or a
 * drawn mark, and a signature row the verification portal can answer for. The
 * portal does not invent a lighter one beside it — a click that "counts as a
 * signature" would be exactly the evidence gap that programme closed. So:
 *
 *   start    → the request (opened on behalf of whoever sent the offer, the
 *              portal user as its one ON-FILE counterparty — their address is
 *              on file because the tenant invited it), dispatched without the
 *              email link (they are already here), and the code sent.
 *   sign     → `signature_public.complete` with the code, which re-derives the
 *              document's hash (an offer edited since the code was sent is
 *              refused) and checks the code. The caller then moves the offer itself.
 *
 * The party's signing token never reaches the browser: each step mints a
 * fresh one server-side (`remintSignToken`) and hands it to the public
 * service. The browser proves who it is with the portal session and the code.
 *
 * WHO MAY SIGN (SIG-23). An offer sent under the rule (`requires_signatory` on
 * its row) is accepted by somebody its company told us may sign, and by nobody
 * else: the name typed is looked for before anything is opened, and the code goes
 * to that person's own address. `me` stays who opened the offer, which is how
 * their request is found again.
 *
 * WHO MAY REFUSE (SIG-30). Refusing is proved the same way, in the same two
 * steps: `startDecline` sends the code, `decline` takes it. Somebody not on the
 * list may still say no, from the address the offer was sent to (`me.email` is
 * that address when the caller has one), because saying no commits nobody.
 *
 * One kit per document type — `signingKit({ docType, refOf, senderOf })` —
 * so a proposal and a quotation are signed by the same code, and a fix to one
 * is a fix to both.
 */
"use strict";

const requestService = require("../vault/signature_request/signature_request.service");
const signatories = require("../master/party_signatory/party_signatory.service");
const signing = require("../vault/signature_public/signature_public.service");
const presets = require("../../services/signatures/presets");
const tokens = require("../../services/signatures/tokens");
const { maskEmail } = require("../../services/signatures/otp");
const { AppError } = require("../../utils/errors");

/**
 * The answer when this server cannot sign at all (the signing secret is not
 * set, E2E-04). A 503 on purpose: it is our fault, not the client's, and the
 * fault capture should see it. The page shows its own words for the code.
 */
const signingUnavailable = () => new AppError(
  "SIGNING_UNAVAILABLE",
  "Online signing is not available right now. Reply to the email this came with and the team will help you accept it.",
  503,
);

/** The two cards a signed-in client can complete here: the other one goes to paper. */
const DIGITAL = ["STAMP", "DRAWN"];
/** Nobody refuses an offer without saying who they are. */
function assertNamed(me) {
  if (String(me.full_name || "").trim().length < 2) throw new AppError("NAME_REQUIRED", "Enter your full name first. The code is for the person who answers.", 422);
}
const langOf = (lang) => (String(lang || "").toLowerCase().startsWith("fr") ? "fr" : "en");

/**
 * @param {object} opts
 * @param {string} opts.docType   the signable type (document_vault.types)
 * @param {(id: string) => string} opts.refOf   id → entity_ref
 * @param {(c, row) => Promise<string>} opts.senderOf   who stands behind the request
 */
function signingKit({ docType, refOf, senderOf, namesOf = null }) {
  /** What the code email calls the document and the company, when the kit knows better than the request. */
  async function named(c, id, lang, tenantName) {
    if (!namesOf) return { tenantName };
    const n = await namesOf(c, id, lang);
    return { tenantName: (n && n.company) || tenantName, docLabel: (n && n.docLabel) || null };
  }
  /** What the tenant lets a signed-in client sign this with, right now. */
  async function digitalCards(c, lang) {
    try {
      const menu = await presets.resolveMenu(c, { docType, language: lang });
      return menu.cards.filter((card) => DIGITAL.includes(card.preset_code)).map((card) => ({
        preset_code: card.preset_code,
        label: card.label,
        blurb: card.blurb || null,
      }));
    } catch {
      // An unsignable configuration reads as "no e-signature", which the portal
      // answers with a confirmed accept — never as a broken offer.
      return [];
    }
  }

  /** The client's signature on the offer, if one exists — for "Signed by … on …". */
  async function signatureOf(c, id) {
    const { rows } = await c.query(
      `SELECT signature_id, signer_name, signer_role, signed_at, created_at, visual_mark, assurance_level, verify_code
         FROM document_signature
        WHERE entity_ref = $1 AND party = 'EXTERNAL' AND revoked_at IS NULL
        ORDER BY created_at DESC LIMIT 1`,
      [refOf(id)],
    );
    const s = rows[0];
    if (!s) return null;
    return {
      signer_name: s.signer_name,
      signer_role: s.signer_role || null,
      signed_at: s.signed_at || s.created_at,
      mark: s.visual_mark,
      assurance: s.assurance_level,
      verify_code: s.verify_code ? tokens.formatCode(s.verify_code) : null,
    };
  }

  /** This person's open party on this offer's open request, if there is one. */
  async function openParty(c, { id, email }) {
    const { rows } = await c.query(
      `SELECT p.party_id, p.request_id, p.status, p.full_name
         FROM signature_party p
         JOIN signature_request r ON r.request_id = p.request_id
        WHERE r.entity_ref = $1 AND r.status IN ('DRAFT','SENT','PARTIALLY_SIGNED')
          AND lower(p.email::text) = lower($2) AND p.status IN ('PENDING','SENT','VIEWED')
        ORDER BY r.created_at DESC LIMIT 1`,
      [refOf(id), email],
    );
    return rows[0] || null;
  }

  /** A fresh token for this party, used and forgotten inside one request. */
  async function tokenFor(c, partyId) {
    const out = await requestService.remintSignToken(c, { partyId });
    if (!out) throw new AppError("SIGNING_CLOSED", "This signature request is closed. Reload the page.", 409);
    return out.token;
  }

  /**
   * The person on the list who is accepting, or null for an offer sent before
   * the rule. Anybody else is refused, and the salesperson told.
   */
  async function mustBeListed(c, { row, id, me }) {
    if (row.requires_signatory !== true) return null;
    return signatories.assertListed(c, { docType, entityRef: refOf(id), fullName: me.full_name, sentTo: me.email });
  }

  /** Open (or reuse) this person's signing request: a token for it, used and forgotten inside one request. */
  // `sourceRef` names where the counterparty's address is on file when it is
  // not a portal grant: the public quotation link passes the address the
  // quotation was SENT to (`quotation_sent_to:<id>`), which staff typed on Send.
  async function opened(c, { row, id, me, grantId = null, lang = "en", sourceRef = null }) {
    let party = await openParty(c, { id, email: me.email });
    if (party && party.status === "PENDING") {
      // Created but never sent (an earlier attempt stopped half-way): send it now.
      const actor = { user_id: await senderOf(c, row) };
      await requestService.dispatch(c, { id: party.request_id, actor, language: langOf(lang), sendEmail: null });
      party = await openParty(c, { id, email: me.email });
    }
    if (!party) {
      const actor = { user_id: await senderOf(c, row) };
      const request = await requestService.create(c, {
        entityRef: refOf(id),
        docType,
        allowPaper: false,
        requiresSignatory: row.requires_signatory === true,
        parties: [{
          party_kind: "COUNTERPARTY",
          source: "ON_FILE",
          // The address is on file because the tenant invited it to the portal.
          source_ref: sourceRef || (grantId ? `portal_access:${grantId}` : `portal_user:${me.portal_user_id}`),
          full_name: me.full_name || me.email,
          party_role: null,
          email: me.email,
          language: langOf(lang),
        }],
        actor,
        language: langOf(lang),
      });
      // Dispatched WITHOUT the email link: the signer is already in the portal.
      await requestService.dispatch(c, { id: request.request_id, actor, language: langOf(lang), sendEmail: null });
      party = await openParty(c, { id, email: me.email });
      if (!party) throw new AppError("SIGNING_CLOSED", "The signature request could not be opened", 409);
    }
    return { party, token: await tokenFor(c, party.party_id) };
  }

  /** E2E-04: without the signing secret the code cannot be sent. Said before
   *  anything is opened, in words the client can act on, never a bare 500. */
  async function assertCodes(c, lang) {
    if (!tokens.signingReady()) throw signingUnavailable();
    const cards = await digitalCards(c, langOf(lang));
    if (!cards.length) throw new AppError("ESIGN_UNAVAILABLE", "Online signing is not available for this document", 409);
  }

  /** Open the signing request and email the code. */
  async function start(c, { row, id, me, grantId = null, lang = "en", tenantName = "", sourceRef = null }) {
    await assertCodes(c, lang);
    const listed = await mustBeListed(c, { row, id, me });
    const { party, token } = await opened(c, { row, id, me, grantId, lang, sourceRef });
    const view = await signing.resolve(c, { token, lang: langOf(lang) });
    const code = await signing.sendOtp(c, { token, lang: langOf(lang), fullName: me.full_name || party.full_name, ...(await named(c, id, langOf(lang), tenantName)) });
    return {
      signer: listed
        ? { full_name: listed.full_name, email_masked: maskEmail(listed.email) }
        : { full_name: view.signer.full_name, email_masked: view.signer.email_masked },
      cards: view.menu.cards.filter((card) => DIGITAL.includes(card.preset_code)).map((card) => ({
        preset_code: card.preset_code, label: card.label, blurb: card.blurb || null,
      })),
      otp: code,
    };
  }

  /** Send the code again (the same row; the programme caps resends). A page that
   *  says nobody asks for whoever it was opened by: a name came with that. */
  async function resend(c, { id, me, lang = "en", tenantName = "" }) {
    const party = await openParty(c, { id, email: me.email });
    if (!party) throw new AppError("SIGNING_NOT_STARTED", "Start signing first", 409);
    return { otp: await signing.sendOtp(c, { token: await tokenFor(c, party.party_id), lang: langOf(lang), fullName: me.full_name || party.full_name, ...(await named(c, id, langOf(lang), tenantName)) }) };
  }

  /**
   * The code on its own, for a caller whose whole step is one transaction
   * (SIG-35): a wrong one is counted before it opens, so that what undoes the
   * step does not undo the count. `sign` takes the same code after it.
   */
  async function check(c, { id, me, code, ip = null, userAgent = null }) {
    const party = await openParty(c, { id, email: me.email });
    if (!party) throw new AppError("SIGNING_NOT_STARTED", "Start signing first", 409);
    await signing.verifyOtp(c, { token: await tokenFor(c, party.party_id), code, again: true, ip, userAgent });
  }

  /**
   * Sign, with the code (SIG-35). The order is the programme's: `complete`
   * re-derives the hash, then checks the code against THIS payload.
   * Returns the programme's result and `by`, who signed it: the caller moves
   * the offer in their name.
   */
  async function sign(c, { id, me, code, presetCode, fullName = null, partyRole = null, markImageB64 = null, ip = null, userAgent = null, lang = "en", origin = null, slug = null }) {
    if (!DIGITAL.includes(presetCode)) throw new AppError("PRESET_NOT_ALLOWED", "Choose a stamp or a drawn signature", 422);
    const party = await openParty(c, { id, email: me.email });
    if (!party) throw new AppError("SIGNING_NOT_STARTED", "Start signing first", 409);
    const token = await tokenFor(c, party.party_id);
    const signed = await signing.complete(c, {
      token, code, presetCode, fullName, partyRole, markImageB64, ip, userAgent, lang: langOf(lang), origin, slug,
    });
    if (!signed || signed.signed !== true) {
      throw new AppError("SIGNING_INCOMPLETE", "The signature could not be completed", 409);
    }
    const { rows } = await c.query("SELECT full_name, party_role, email FROM signature_party WHERE party_id = $1", [party.party_id]);
    const who = rows[0] || {};
    return { ...signed, by: { name: who.full_name || me.full_name || null, role: who.party_role || partyRole, email: who.email || me.email } };
  }

  /** Refuse, step 1: the code, to somebody on the list or to the address this was sent to (SIG-30). Asked again, it is sent again. */
  async function startDecline(c, { row, id, me, grantId = null, lang = "en", tenantName = "", sourceRef = null }) {
    await assertCodes(c, lang);
    assertNamed(me);
    const { token } = await opened(c, { row, id, me, grantId, lang, sourceRef });
    const otp = await signing.sendOtp(c, { token, purpose: "decline", lang: langOf(lang), fullName: me.full_name, ...(await named(c, id, langOf(lang), tenantName)) });
    return { sent_to: otp.sent_to, otp };
  }

  /**
   * Refuse, step 2: the code, and the request is closed with the same reason.
   * Returns who refused, for the offer itself. Where the tenant offers no
   * signature on a screen there is no code to accept with, nor to refuse with:
   * the name has to be on the list, as it has to accept.
   */
  async function decline(c, { row, id, me, code = null, reasonCode, note = null, lang = "en", ip = null, userAgent = null }) {
    assertNamed(me);
    if (!(await digitalCards(c, langOf(lang))).length) {
      const listed = await mustBeListed(c, { row, id, me });
      return listed ? { name: listed.full_name, email: listed.email } : { name: me.full_name, email: me.email };
    }
    if (!tokens.signingReady()) throw signingUnavailable();
    const party = code ? await openParty(c, { id, email: me.email }) : null;
    if (!party) throw new AppError("OTP_REQUIRED", "To refuse, we check it is you, as for a signature. Ask for a code, then enter it.", 403);
    const done = await signing.declineSigning(c, {
      token: await tokenFor(c, party.party_id), reasonCode, note, fullName: me.full_name, code, lang: langOf(lang), ip, userAgent,
    });
    return done.by;
  }

  return { docType, DIGITAL, digitalCards, signatureOf, openParty, mustBeListed, start, resend, check, sign, startDecline, decline };
}

/** The DECLINE vocabulary — one list wherever a client said no. */
async function declineReasons(c, lang = "en") {
  return (await presets.reasons(c, { kind: "DECLINE" })).map((r) => ({
    reason_code: r.reason_code, label: langOf(lang) === "fr" ? r.label_fr : r.label_en,
  }));
}

/** A reason from the list, or a 422 naming the ones there are. */
async function chosenReason(c, reasonCode) {
  const reasons = await presets.reasons(c, { kind: "DECLINE" });
  const chosen = reasons.find((r) => r.reason_code === reasonCode);
  if (!chosen) {
    throw new AppError("UNKNOWN_DECLINE_REASON", "Choose a reason from the list", 422, { available: reasons.map((r) => r.reason_code) });
  }
  return chosen;
}

/**
 * Why a client said no, for whoever reads it back: the reason of the list in
 * their language, then the words typed beside it, as they were typed. It is
 * stored in the language of whoever declined, which need not be the reader's.
 */
async function reasonShown(c, row, lang = "en") {
  const said = row.decline_reason || null;
  if (!said || !row.decline_reason_code) return said;
  const chosen = (await presets.reasons(c, { kind: "DECLINE" })).find((r) => r.reason_code === row.decline_reason_code);
  const stored = chosen && [chosen.label_en, chosen.label_fr].find((label) => said === label || said.startsWith(`${label}: `));
  return stored ? (langOf(lang) === "fr" ? chosen.label_fr : chosen.label_en) + said.slice(stored.length) : said;
}

module.exports = {
  signingUnavailable, signingKit, declineReasons, chosenReason, reasonShown, DIGITAL, langOf };
