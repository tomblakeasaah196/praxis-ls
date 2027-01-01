/**
 * Who may be asked to sign a document (doc/SIGNATURE_ENGINEERING_GUIDE.md §6.3).
 *
 * ══════════════════════════════════════════════════════════════════════════
 * ⚠  THIS FILE EXISTS SO THE SENDING SCREEN NEVER HAS TO TYPE AN ADDRESS.
 *
 *    Q7 = C is forbidden outright: there is no path in this programme where a
 *    signer supplies the address their own OTP is sent to. A signer states
 *    their NAME and ROLE; the address was put on file by the tenant, or typed
 *    by a tenant user who is named in the record and has to say why.
 *
 *    Without this resolver a "send for signature" screen has two choices, and
 *    both are wrong: make the operator retype the client's email (every send
 *    becomes an unattributed override, and the one-override cap stops meaning
 *    anything), or teach the FRONTEND that a transit order's counterparty is
 *    dossier → client_master → client_contact — business knowledge that would
 *    then live in a React component and drift from the server the first time a
 *    doc type changed shape.
 * ══════════════════════════════════════════════════════════════════════════
 *
 * ── What a candidate is, and is not ────────────────────────────────────────
 * A candidate is a row we already hold, returned with the `source_ref` the
 * request will store (`client_contact:<uuid>`, `app_user:<uuid>`). It carries
 * `source: "ON_FILE"`, and creating a request from one leaves no override to
 * attribute. A party with no candidate is an OVERRIDE: the sender types the
 * address, the service stamps their user id on it, and the certificate prints
 * who stood behind it and why (§6.3). That path is deliberately available and
 * deliberately capped at one.
 *
 * ── Where the counterparty comes from ──────────────────────────────────────
 * `COUNTERPARTY_SQL`, one statement per doc type, resolving an `entity_ref` to
 * the party master the document is ABOUT. It is the same shape and the same
 * reasoning as `template.service.RECIPIENT_SQL` (which answers "where do I
 * email this?"); they are separate because they answer different questions —
 * a recipient is one address, a counterparty is a party with people on it.
 *
 * A doc type with no statement here returns internal signatories only, which
 * is the honest answer for a document that has no counterparty (a cash
 * request) rather than a guess.
 *
 * ── `dossier_visible`, not `dossier` ───────────────────────────────────────
 * The same call `transit_order.repo.SELECT_FULL` makes, for a stronger reason
 * here: a DRAFT file is half-finished wizard state, and the counterparty this
 * resolver names is the party we are about to EMAIL A SIGNING LINK TO. An order
 * hanging off an unfinished file resolves to nobody, which is the right answer
 * — and it is the same answer the operator's own screen gives, so the two
 * cannot disagree about who the client is.
 */
"use strict";

const { logger } = require("../../../config/logger");
const { asLang } = require("../../mail/signature/language");

const languages = () => require("./signature_request.language");
const signatories = () => require("../../master/party_signatory/party_signatory.service");
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

/**
 * Whoever a quotation is for. A prospect's names a company row and no client
 * yet: the person to ask is that row's contact, on its own address.
 */
const QUOTED_TO =
  "SELECT cm.client_id AS party_id, cm.name AS party_name, cm.email AS party_email, cm.preferred_language AS party_language, NULL AS party_source "
  + "FROM quotation q JOIN client_master cm ON cm.client_id = q.client_id WHERE q.quotation_id = $1 "
  + "UNION ALL SELECT l.lead_id, COALESCE(NULLIF(l.contact_name, ''), l.company_name), l.email, lower(q.language), 'lead' "
  + "FROM quotation q JOIN lead l ON l.lead_id = q.lead_id WHERE q.quotation_id = $1 AND q.client_id IS NULL";

/**
 * entity_ref → the client this document is about.
 *
 * A Map, and read through `.get`: `docType` originates in a query string, and
 * a plain object indexed by it answers `"constructor"` with a function —
 * truthy, callable, and past a `if (!sql) return` guard. Same class of finding
 * as canonical.js's BUILDERS (CodeQL js/unvalidated-dynamic-method-call, High).
 */
const COUNTERPARTY_SQL = new Map(Object.entries({
  TRANSIT_ORDER:
    "SELECT cm.client_id AS party_id, cm.name AS party_name, cm.email AS party_email, cm.preferred_language AS party_language "
    + "FROM transit_order t JOIN dossier_visible d ON d.dossier_id = t.dossier_id "
    + "JOIN client_master cm ON cm.client_id = d.client_id WHERE t.transit_order_id = $1",
  DELIVERY_NOTE:
    "SELECT cm.client_id AS party_id, cm.name AS party_name, cm.email AS party_email, cm.preferred_language AS party_language "
    + "FROM delivery_note dn JOIN dossier_visible d ON d.dossier_id = dn.dossier_id "
    + "JOIN client_master cm ON cm.client_id = d.client_id WHERE dn.delivery_note_id = $1",
  EXTRA_CHARGES:
    "SELECT cm.client_id AS party_id, cm.name AS party_name, cm.email AS party_email, cm.preferred_language AS party_language "
    + "FROM dossier_visible d JOIN client_master cm ON cm.client_id = d.client_id WHERE d.dossier_id = $1",
  EXTRA_CHARGE_SIMULATION:
    "SELECT cm.client_id AS party_id, cm.name AS party_name, cm.email AS party_email, cm.preferred_language AS party_language "
    + "FROM extra_charge_simulation s JOIN dossier_visible d ON d.dossier_id = s.dossier_id "
    + "JOIN client_master cm ON cm.client_id = d.client_id WHERE s.extra_charge_simulation_id = $1",
  FINAL_INVOICE:
    "SELECT cm.client_id AS party_id, cm.name AS party_name, cm.email AS party_email, cm.preferred_language AS party_language "
    + "FROM invoice i JOIN client_master cm ON cm.client_id = i.client_id WHERE i.invoice_id = $1",
  DEPOSIT_INVOICE:
    "SELECT cm.client_id AS party_id, cm.name AS party_name, cm.email AS party_email, cm.preferred_language AS party_language "
    + "FROM deposit_invoice di JOIN client_master cm ON cm.client_id = di.client_id WHERE di.deposit_invoice_id = $1",
  PROFORMA_ADVANCE:
    "SELECT cm.client_id AS party_id, cm.name AS party_name, cm.email AS party_email, cm.preferred_language AS party_language "
    + "FROM advance a JOIN client_master cm ON cm.client_id = a.client_id WHERE a.advance_id = $1",
  QUOTATION: QUOTED_TO,
  // The accepted quotation, by the quotation's own id.
  PRO_FORMA: QUOTED_TO,
  /* A contract's counterparty is the PERSON it is with (14830), on the
     address the employee file holds: the work address, else the personal
     one, which is the only one a new hire has. `party_source` names the table,
     so the request records `employee:<uuid>` and not a client row. */
  EMPLOYMENT_CONTRACT:
    "SELECT e.employee_id AS party_id, e.full_name AS party_name, COALESCE(e.email, e.personal_email) AS party_email, "
    + "hc.language AS party_language, 'employee' AS party_source "
    + "FROM hr_contract hc JOIN employee e ON e.employee_id = hc.employee_id WHERE hc.hr_contract_id = $1",
}));

/** The record id inside an entity_ref (`transit_order:<uuid>`). */
const recordIdOf = (entityRef) => String(entityRef || "").split(":").slice(1).join(":") || null;

/**
 * The counterparty's contacts, newest-primary first.
 *
 * A contact with no email is DROPPED rather than returned disabled: this list
 * exists to answer "who can receive a signing link", and a row that cannot
 * receive one is not an answer to that question — offering it greyed out
 * invites the operator to override the address of somebody we already hold,
 * which is the one thing §6.3 is written to prevent.
 *
 * The people listed as signatories (SIG-23) are on it too, first after the
 * contacts: they are who signs, and one of them may be no contact of ours.
 */
async function counterpartyFor(client, { docType, entityRef }) {
  const sql = typeof docType === "string" ? COUNTERPARTY_SQL.get(docType) : undefined;
  const recordId = recordIdOf(entityRef);
  if (!sql || !recordId) return null;
  try {
    const { rows } = await client.query(sql, [recordId]);
    const party = rows[0];
    if (!party) return null;

    // A person (a contract's employee) has no contacts table: their own
    // address is the only candidate.
    const ownSource = party.party_source || "client_master";
    const { rows: contacts } = party.party_source
      ? { rows: [] }
      : await client.query(
        "SELECT contact_id, name, title, email, language, is_primary FROM client_contact "
        + "WHERE client_id = $1 AND is_active AND email IS NOT NULL "
        + "ORDER BY is_primary DESC, name",
        [party.party_id],
      );
    const listed = await signatories().forPaper(client, { docType, entityRef });
    const alsoListed = ((listed && listed.people) || []).filter((p) => !contacts.some((c) => same(c.email, p.email)));

    return {
      party_id: party.party_id,
      party_name: party.party_name,
      party_language: party.party_language || null,
      signatories: [
        ...contacts.map((c) => ({
          source: "ON_FILE",
          source_ref: `client_contact:${c.contact_id}`,
          full_name: c.name,
          party_role: c.title || null,
          email: c.email,
          language: c.language || party.party_language || null,
          is_primary: c.is_primary === true,
        })),
        ...alsoListed.map((p) => ({
          source: "ON_FILE",
          source_ref: `party_signatory:${p.signatory_id}`,
          full_name: p.full_name,
          party_role: p.role || null,
          email: p.email,
          language: party.party_language || null,
          is_primary: false,
        })),
        /*
         * The party's own address, when it has one and no contact already
         * carries it. A great many client_master rows have an `email` and no
         * `client_contact` rows at all — for those tenants the alternative to
         * this entry is an override on every single send, which would empty
         * the one-override cap of meaning.
         *
         * It is ON_FILE and its `source_ref` is the client row, so the
         * certificate can still say exactly where the address came from.
         */
        ...(party.party_email && ![...contacts, ...alsoListed].some((c) => same(c.email, party.party_email))
          ? [{
            source: "ON_FILE",
            source_ref: `${ownSource}:${party.party_id}`,
            full_name: party.party_name,
            party_role: null,
            email: party.party_email,
            language: party.party_language || null,
            is_primary: contacts.length === 0 && alsoListed.length === 0,
          }]
          : []),
      ],
    };
  } catch (err) {
    // Best-effort: a screen that cannot list candidates must still offer the
    // attributed-override path, which is strictly better than refusing to send.
    logger.warn({ err: err && err.message, doc_type: docType, entity_ref: entityRef },
      "signature candidates: counterparty could not be resolved");
    return null;
  }
}

/**
 * Us. The internal signatories a countersignature can be requested from.
 *
 * Active users with an address, and nothing else — no role filter. Who inside
 * the company may attest to a document is an RBAC question (`MOD-64 approve`,
 * enforced when the signature is actually taken), not a list this resolver
 * gets to shorten. Someone without the grant simply cannot complete the
 * signature; hiding them here would make that failure silent and undebuggable.
 *
 * The name and the job title are the ones the signature itself will print
 * (document_signature.service `signInternal`): both live on the employee
 * record, and the job title only there. This list asked `app_user` for
 * `job_title` and `is_active`, which it has never had, so it failed every time
 * and the screen offered nobody (SIG-09). Every column carries its table's
 * alias so `check-query-columns` can read the statement.
 */
const INTERNAL_SQL = `
  SELECT u.user_id,
         COALESCE(NULLIF(btrim(e.signatory_name), ''), u.full_name) AS full_name,
         e.job_title,
         u.email
    FROM app_user u
    LEFT JOIN staff_seen e ON e.employee_id = u.employee_id
   WHERE u.status = 'ACTIVE' AND u.archived_at IS NULL AND u.email IS NOT NULL
   ORDER BY 2`;

async function internalSignatories(client) {
  try {
    const { rows } = await client.query(INTERNAL_SQL);
    return rows.map((u) => ({
      source: "ON_FILE",
      source_ref: `app_user:${u.user_id}`,
      full_name: u.full_name,
      party_role: u.job_title || null,
      email: u.email,
      language: null,
      is_primary: false,
    }));
  } catch (err) {
    logger.warn({ err: err && err.message }, "signature candidates: internal signatories could not be listed");
    return [];
  }
}

/**
 * Does the paper carry our signature already? Then the window has nobody of
 * ours to ask (SIGN-1, 26/12/2026). When it cannot be read, it is offered as
 * before: asking twice is a smaller fault than not being able to ask.
 */
async function signedByUs(client, entityRef) {
  try {
    const { rows } = await client.query(
      "SELECT 1 FROM document_signature s WHERE s.entity_ref = $1 AND s.party = 'INTERNAL' AND s.revoked_at IS NULL LIMIT 1",
      [entityRef],
    );
    return rows.length > 0;
  } catch (err) {
    logger.warn({ err: err && err.message, entity_ref: entityRef }, "signature candidates: our own signature could not be looked up");
    return false;
  }
}

/**
 * The message the window opens with, in the language of the first person it goes
 * to (signature_request.language.js), and the same words in the other one, for a
 * sender who then chooses somebody else. What the sender types is left as typed.
 */
async function messageFor(client, { docType, entityRef, counterparty, tenantName }) {
  const mail = require("./signature_request.mail");
  try {
    const about = await mail.senderOf(client, entityRef, tenantName);
    const first = counterparty && (counterparty.signatories.find((s) => s.is_primary) || counterparty.signatories[0]);
    const language = (first && first.asked_in) || (await languages().languageFor(client, { docType, entityRef }));
    const say = (l) => mail.standardMessage({ docType, number: about.number, company: about.company, language: l });
    return { language, text: say(language), texts: { en: say("en"), fr: say("fr") } };
  } catch (err) {
    logger.warn({ err: err && err.message, entity_ref: entityRef }, "signature candidates: no message could be prepared");
    return null;
  }
}

/** The language each of the client's people will be asked in, said before the link leaves. */
async function withLanguages(client, { docType, entityRef, counterparty }) {
  if (!counterparty) return null;
  const { fixed, own } = await languages().ofPaper(client, { docType, entityRef });
  const { DEFAULT } = languages();
  return {
    ...counterparty,
    signatories: counterparty.signatories.map((s) => ({ ...s, asked_in: fixed || own || asLang(s.language) || DEFAULT })),
  };
}

/**
 * Who may sign it for the client, for the window to show and, when there is
 * nobody, to ask for. Best effort: `create` is what refuses.
 */
async function maySign(client, { docType, entityRef }) {
  try {
    return await signatories().forSending(client, { docType, entityRef });
  } catch (err) {
    logger.warn({ err: err && err.message, entity_ref: entityRef }, "signature candidates: the signatories could not be listed");
    return null;
  }
}

/**
 * Everyone this document could be sent to, split by side; whether our side has
 * signed; who may sign it for the client; and the message it leaves with.
 *
 * @returns {Promise<{counterparty: object|null, internal: object[], signed_by_us: boolean, signatories: object|null, message: { language: string, text: string, texts: { en: string, fr: string } }|null, can_override: boolean}>}
 */
async function list(client, { docType, entityRef, tenantName = "" }) {
  const [found, internal, signedAlready, listed] = await Promise.all([
    counterpartyFor(client, { docType, entityRef }),
    internalSignatories(client),
    signedByUs(client, entityRef),
    maySign(client, { docType, entityRef }),
  ]);
  const counterparty = await withLanguages(client, { docType, entityRef, counterparty: found });
  return {
    counterparty,
    internal,
    signed_by_us: signedAlready,
    signatories: listed,
    message: await messageFor(client, { docType, entityRef, counterparty, tenantName }),
    // Stated rather than implied, so the screen renders the cap as a rule
    // rather than discovering it as a 422 after the operator has typed.
    can_override: true,
    max_overrides: 1,
  };
}

module.exports = { list, counterpartyFor, internalSignatories, COUNTERPARTY_SQL, INTERNAL_SQL, recordIdOf };
