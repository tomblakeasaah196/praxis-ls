/**
 * Who may sign for a client or a lead (SIG-23, owner, 31/12/2026).
 *
 * STRICT on every paper that needs the other side's signature: a quotation, a
 * transit order, a delivery note, and any paper sent through Send for Signature.
 *
 *   forPaper      the company a paper is for, and who may sign it for them
 *   ensure        before a paper leaves: somebody can sign it, or it is refused
 *                 with SIGNATORY_NEEDED until one is named in the Send window;
 *                 and everybody asked by name to sign it is on the list, or it
 *                 is refused with SIGNER_NOT_LISTED
 *   assertListed  as they sign: the name typed is one of them, or it is refused
 *                 with NOT_AUTHORISED_SIGNATORY and the salesperson is told
 *
 * The code to sign goes to the address on this list, never to the one the paper
 * was sent to: a link forwarded, or an address typed wrong, signs nothing.
 *
 * Not held to it: a paper sent before the rule (`requires_signatory` is false on
 * it), one of ours signing in the app, an employee signing their contract, and a
 * copy signed by hand, which our own people check when it comes back.
 *
 * A signatory belongs to a client or to a lead. The rows of a lead move to the
 * client it becomes (`moveToClient`).
 */
"use strict";

const { URLSearchParams } = require("node:url");
const { partySignatory } = require("@praxis/shared");
const repo = require("./party_signatory.repo");
const { findByName, sameName, keyOf } = require("@praxis/shared/rules/signatory-name");
const { atomically } = require("../../../shared/db/tx");
const { acrossTheWall } = require("../../../shared/db/viewer");
const { audit, emitEvent, resolveActorId } = require("../../../shared/events/emit");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

/** The module a company's list is part of: Clients, or Leads. */
const MODULE = { client: "MOD-03", lead: "MOD-20" };
const parentOf = (row) => (row.client_id ? { kind: "client", id: row.client_id } : { kind: "lead", id: row.lead_id });
const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

/** May this person sign this kind of paper? No kind chosen means every one. */
const maySign = (person, docType) =>
  person.is_active && (!person.papers.length || person.papers.includes(partySignatory.paperOf(docType)));

async function companyOf(client, party) {
  const company = await repo.company(client, party);
  if (!company) throw new AppError("NOT_FOUND", party.kind === "client" ? "Client not found" : "Lead not found", 404);
  return company;
}

/** The list on Client 360 and Lead 360. */
async function list(client, party) {
  const company = await companyOf(client, party);
  return repo.listFor(client, company);
}

const record = (client, { row, action, actor, before = null, after = null }) =>
  audit(client, {
    actorUserId: actor.user_id || null, action: `party_signatory.${action}`, moduleKey: MODULE[parentOf(row).kind],
    entityRef: `party_signatory:${row.signatory_id}`, before, after,
  });

/**
 * Add a person. The same person on the same address is not listed twice: they
 * are let back in, and may sign what they already could and this as well.
 */
async function add(client, { party, data, actor = {} }) {
  const company = await companyOf(client, party);
  const papers = [...new Set(data.papers || [])];
  return atomically(client, async () => {
    const known = (await repo.listFor(client, company)).find((p) => same(p.email, data.email) && sameName(p.full_name, data.full_name));
    if (known) {
      const every = !papers.length || (known.is_active && !known.papers.length);
      const row = await repo.update(client, known.signatory_id, {
        is_active: true,
        papers: every ? [] : [...new Set([...(known.is_active ? known.papers : []), ...papers])],
        ...(data.role ? { role: data.role } : {}),
        ...(data.phone ? { phone: data.phone } : {}),
      });
      await record(client, { row, action: "updated", actor, before: known, after: row });
      return row;
    }
    const row = await repo.insert(client, {
      [company.kind === "client" ? "client_id" : "lead_id"]: company.id,
      full_name: data.full_name, role: data.role || null, email: data.email, phone: data.phone || null, papers,
      added_by: await resolveActorId(client, actor.user_id),
    });
    await record(client, { row, action: "created", actor, after: row });
    return row;
  });
}

/** The row, and only through the company it belongs to: the route's id is not trusted alone. */
async function owned(client, { party, id }) {
  const company = await companyOf(client, party);
  const row = await repo.get(client, id);
  const parent = row && parentOf(row);
  if (!row || parent.kind !== company.kind || parent.id !== company.id) throw new AppError("NOT_FOUND", "Signatory not found", 404);
  return row;
}

async function change(client, { party, id, patch, actor = {} }) {
  const before = await owned(client, { party, id });
  const fields = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  return atomically(client, async () => {
    const row = await repo.update(client, id, fields);
    await record(client, { row, action: "updated", actor, before, after: row });
    return row;
  });
}

async function remove(client, { party, id, actor = {} }) {
  const before = await owned(client, { party, id });
  return atomically(client, async () => {
    await repo.remove(client, id);
    await record(client, { row: before, action: "deleted", actor, before });
    return { deleted: true, id };
  });
}

/* ── a paper ──────────────────────────────────────────────────────────────── */

/**
 * The company a paper is for and the people who may sign it, or null when it is
 * for neither a client nor a lead: an employee's contract, a paper of our own.
 * A lookup that fails is an error here, never "nobody to check".
 */
async function forPaper(client, { docType, entityRef }) {
  const { COUNTERPARTY_SQL, recordIdOf } = require("../../vault/signature_request/signature_request.candidates");
  const sql = COUNTERPARTY_SQL.get(docType);
  const recordId = recordIdOf(entityRef);
  if (!sql || !recordId) return null;
  const { rows } = await client.query(sql, [recordId]);
  const found = rows[0];
  if (!found || (found.party_source && found.party_source !== "lead")) return null;
  const company = await repo.company(client, { kind: found.party_source || "client", id: found.party_id });
  if (!company) return null;
  return { party: company, people: (await repo.listFor(client, company)).filter((p) => maySign(p, docType)) };
}

/** What a Send window needs: who may sign, and whether it must ask for one first. Null: nobody to ask about. */
async function forSending(client, { docType, entityRef }) {
  const who = await forPaper(client, { docType, entityRef });
  return who && {
    needed: !who.people.length,
    company: who.party.name,
    people: who.people.map((p) => ({ signatory_id: p.signatory_id, full_name: p.full_name, role: p.role, email: p.email })),
  };
}

/**
 * Everybody a link is sent to, to sign, is somebody who may: a link that only
 * ends in a refusal is not sent. The company's own address is a mailbox and not
 * a person, so it is let through: whoever opens it there is on the list or not.
 */
function assertSigners(who, signers) {
  const strangers = signers.filter((p) => !findByName(who.people, p.full_name) && !(p.source === "ON_FILE" && sameName(p.full_name, who.party.name)));
  if (!strangers.length) return;
  const names = [...new Set(strangers.map((p) => p.full_name))];
  throw new AppError(
    "SIGNER_NOT_LISTED",
    names.length === 1
      ? `${names[0]} is not on the list of who may sign this for the client. Add them to the list, then send it.`
      : `These people are not on the list of who may sign this for the client: ${names.join(", ")}. Add them to the list, then send it.`,
    422,
    { names },
  );
}

/**
 * Before a paper leaves to be signed. `named` is the person given in the Send
 * window: listed for this kind of paper, and no other, until somebody says more
 * on the Signatories tab. Whoever may send the paper may name them. `signers` are
 * the people the links go to, when the paper is sent to them to sign.
 */
async function ensure(client, { docType, entityRef, named = null, signers = [], actor = {} }) {
  const who = await forPaper(client, { docType, entityRef });
  if (!who) return null;
  if (named) {
    const person = await add(client, { party: who.party, data: { ...named, papers: [partySignatory.paperOf(docType)] }, actor });
    who.people = [...who.people.filter((p) => p.signatory_id !== person.signatory_id), person];
  }
  if (!who.people.length) {
    throw new AppError(
      "SIGNATORY_NEEDED",
      "Name at least one person who may sign this for the client before you send it.",
      422,
      { signatory: ["Name who may sign this for the client."] },
    );
  }
  assertSigners(who, signers);
  return who;
}

/** One press in a Send window: this person is listed for this kind of paper, and the window reads who may sign again. */
async function name(client, { docType, entityRef, person, actor = {} }) {
  const who = await ensure(client, { docType, entityRef, named: person, actor });
  if (!who) throw new AppError("NO_SIGNATORY_LIST", "No list of signatories is kept for this document.", 422);
  return forSending(client, { docType, entityRef });
}

/** The person on the list this name is, or null. Nobody is refused and nobody told: see `assertListed` for signing. */
async function listed(client, { docType, entityRef, fullName }) {
  const who = await forPaper(client, { docType, entityRef });
  return (who && findByName(who.people, fullName)) || null;
}

/**
 * The person signing is on the list. Returns them, or null when the paper is for
 * nobody a list is kept for; refuses anybody else, and tells the salesperson.
 */
async function assertListed(client, { docType, entityRef, fullName, sentTo = null }) {
  const who = await forPaper(client, { docType, entityRef });
  if (!who) return null;
  const person = findByName(who.people, fullName);
  if (person) return person;
  await tellRefused(client, { docType, entityRef, party: who.party, fullName, sentTo, nobody: !who.people.length });
  throw new AppError(
    "NOT_AUTHORISED_SIGNATORY",
    "You are not an authorised signatory of this company. Reply to the email this came with and ask to be added. We have told the team.",
    403,
  );
}

/** Where a tap on the alert lands: the company's Signatories tab, with this person ready to add. */
function addLink(party, { fullName, docType }) {
  const q = new URLSearchParams({ tab: "Signatories", signatory: fullName, paper: partySignatory.paperOf(docType) });
  return party.kind === "client" ? `/master/clients?focus=${party.id}&${q}` : `/sales/leads/${party.id}?${q}`;
}

/** Best effort: a refusal is never turned into an error by its own alert. */
const tellRefused = acrossTheWall(async (client, { docType, entityRef, party, fullName, sentTo, nobody = false }) => {
  const name = String(fullName || "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!keyOf(name)) return;
  try {
    const userId = party.salesperson || (await repo.askedBy(client, entityRef));
    await emitEvent(client, {
      eventTypeKey: "party_signatory.refused", moduleKey: MODULE[party.kind], entityRef, actorUserId: null,
      payload: { name, company: party.name, sent_to: sentTo },
    });
    if (!userId) return;
    await require("../../notification/notification.service").notify(client, {
      userId, eventTypeKey: "party_signatory.refused", category: "clients", priority: "HIGH",
      title: `${name} tried to sign for ${party.name}`,
      body: nobody
        ? "Nobody is listed yet to sign this for them. Add this person, or call the client."
        : "They are not on the list of people who may sign. Add them, or call the client.",
      about: { client: party.name, by: name, ...(nobody ? { variant: "nobody" } : {}) },
      entityRef, url: addLink(party, { fullName: name, docType }),
      dedupeKey: `party_signatory.refused:${entityRef}:${keyOf(name)}`,
      ctx: { env: client[Symbol.for("praxis.conn.env")] === "sandbox" ? "sandbox" : "live" },
    });
  } catch (err) {
    logger.warn({ err: err && err.message, entity_ref: entityRef }, "a refused signatory could not be told to the salesperson");
  }
});

module.exports = {
  list, add, change, remove, forPaper, forSending, ensure, name, listed, assertListed, moveToClient: repo.moveToClient, maySign, addLink,
};
