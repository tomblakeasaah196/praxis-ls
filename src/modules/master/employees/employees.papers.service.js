/**
 * Employee papers (15280): the must-have staff documents, asking a person for
 * them, and checking what they send. The rules are in employees.papers.rules.
 *
 * ── THE ROUND TRIP ──────────────────────────────────────────────────────────
 *
 *   1. HR asks (Employee 360 › Documents › Request Documents). One request per
 *      paper; a paper already asked for is refused rather than asked twice.
 *   2. The person is sent a link (decision 2): by email when an address is on
 *      the record, and HR is handed the same link to send by chat when not.
 *      The token is 32 CSPRNG bytes, shown once; only its hash is kept.
 *   3. The person sends a file on the link page. It is filed in their
 *      Documents tab AT ONCE (decision 3), source EMPLOYEE, verification
 *      PENDING, and the request becomes SUBMITTED. Whoever asked is told.
 *   4. HR accepts it (it becomes a checked paper, and its expiry is recorded
 *      when the type has one) or rejects it with a reason, which takes it off
 *      the file, asks again and tells the person why.
 *
 * Every step recomputes the person's `papers_state`, which the roster filters
 * on (decision 4). The morning job (employee-papers) recomputes everyone, so a
 * date passing with nobody touching the record still moves the status, and
 * sends the reminders.
 */
"use strict";

const crypto = require("crypto");
const rules = require("./employees.papers.rules");
const repo = require("./employees.papers.repo");
const events = require("./employees.events");
const vault = require("../../vault/document_vault/document_vault.service");
const preview = require("../../vault/document_vault/document_vault.preview");
const careersLink = require("../../hr/careers/careers.link");
const { audit, resolveActorId } = require("../../../shared/events/emit");
const { atomically } = require("../../../shared/db/tx");
const { AppError } = require("../../../utils/errors");
const { logger } = require("../../../config/logger");

const MODULE = events.MODULE;
const ref = (id) => `employee:${id}`;

/** A link is good for this long past its due date (or past today when none). */
const LINK_DAYS = 30;
/** The person is reminded every this many days, at most MAX_REMINDERS times. */
const REMIND_EVERY_DAYS = 3;
const MAX_REMINDERS = 3;
/** HR is reminded of a file waiting for its check after this many days. */
const CHECK_AFTER_DAYS = 2;

/** What the link page accepts: the formats a phone camera and a scanner make. */
const UPLOAD_MAX_BYTES = 8 * 1024 * 1024;
const UPLOAD_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/webp", preview.DOCX, preview.DOC];

/** Where an employee with a login reads their papers: My HR, Documents. */
const MY_DOCUMENTS_URL = "/workspace/my-hr?tab=documents";

const hashToken = (token) => crypto.createHash("sha256").update(String(token)).digest("hex");
const notFound = () => new AppError("NOT_FOUND", "Employee not found", 404);

/* ── evaluation ──────────────────────────────────────────────────────────── */

async function evaluateLoaded(client, person, types) {
  const documents = await repo.documents(client, person.employee_id);
  const requests = await repo.requests(client, person.employee_id, { openOnly: true });
  const waivers = await repo.staffWaivers(client, ref(person.employee_id));
  return rules.evaluate({ employee: person, types, documents, requests, waivers });
}

/**
 * Make one person's open staff flags match the evaluation: close what no
 * longer applies, raise what is new, and refresh the sentence of what stays
 * (its created_at, "open since", is kept). Keyed by rule and document type,
 * so "expires in 12d" becoming "expires in 11d" is the same flag.
 */
async function reconcileFlags(client, entityRef, desired, open) {
  const want = new Map(desired.map((f) => [rules.flagKey(f.rule_key, f.document_type_id), f]));
  const have = new Map();
  const stale = [];
  for (const o of open) {
    const key = rules.flagKey(o.rule_key, o.document_type_id);
    if (!want.has(key) || have.has(key)) stale.push(o.flag_id);
    else have.set(key, o);
  }
  await repo.resolveFlags(client, stale);
  for (const [key, f] of want) {
    const o = have.get(key);
    if (!o) await repo.insertStaffFlag(client, entityRef, f);
    else if (o.message !== f.message || o.severity !== f.severity) await repo.updateStaffFlag(client, o.flag_id, f);
  }
}

/** Evaluate one person, store their state and their flags. Returns the evaluation. */
async function sync(client, employeeId) {
  const person = await repo.person(client, employeeId);
  if (!person) throw notFound();
  const result = await evaluateLoaded(client, person, await repo.employeeTypes(client));
  await repo.setPapersState(client, employeeId, result.state);
  const entityRef = ref(employeeId);
  await reconcileFlags(client, entityRef, rules.flagsFor(result), await repo.openStaffFlags(client, entityRef));
  return result;
}

/**
 * Recompute everyone. Three reads in all, then the rules in memory, so a
 * settings save over a few hundred staff is a few hundred tiny UPDATEs and
 * not a few thousand SELECTs.
 */
async function syncAll(client) {
  const types = await repo.employeeTypes(client);
  const persons = await repo.people(client);
  const docsBy = groupBy(await repo.allDocuments(client), "employee_id");
  const reqsBy = groupBy(await repo.allOpenRequests(client), "employee_id");
  const waiversBy = groupBy(await repo.staffWaivers(client), "entity_ref");
  const flagsBy = groupBy(await repo.openStaffFlags(client), "entity_ref");
  let changed = 0;
  for (const p of persons) {
    const entityRef = ref(p.employee_id);
    const result = rules.evaluate({
      employee: p, types, documents: docsBy.get(p.employee_id) || [], requests: reqsBy.get(p.employee_id) || [],
      waivers: waiversBy.get(entityRef) || [],
    });
    if (result.state !== p.papers_state) {
      await repo.setPapersState(client, p.employee_id, result.state);
      changed += 1;
    }
    await reconcileFlags(client, entityRef, rules.flagsFor(result), flagsBy.get(entityRef) || []);
    flagsBy.delete(entityRef);
  }
  // Whoever is left has left the company (or the record is gone): their
  // papers are nobody's business any more, so their flags close.
  await repo.resolveFlags(client, [...flagsBy.values()].flat().map((f) => f.flag_id));
  return { people: persons.length, changed };
}

function groupBy(rows, key) {
  const out = new Map();
  for (const r of rows) {
    if (!out.has(r[key])) out.set(r[key], []);
    out.get(r[key]).push(r);
  }
  return out;
}

/**
 * A recompute after somebody's papers changed, which must never fail the
 * change itself: the morning job heals a state that missed one.
 */
async function syncQuietly(client, employeeId) {
  // Inside a caller's transaction a failed statement would abort the whole
  // of it, so the recompute runs behind a savepoint when there is one.
  let savepoint = false;
  try {
    await client.query("SAVEPOINT papers_sync");
    savepoint = true;
  } catch {
    /* @silent:storage not inside a transaction: there is nothing to protect */
  }
  try {
    await sync(client, employeeId);
    if (savepoint) await client.query("RELEASE SAVEPOINT papers_sync");
  } catch (err) {
    if (savepoint) await client.query("ROLLBACK TO SAVEPOINT papers_sync").catch((e) => logger.warn({ err: e && e.message }, "[employees] papers savepoint not rolled back"));
    logger.warn({ err: err && err.message, employeeId }, "[employees] papers status not recomputed; the morning run will");
  }
}

/* ── settings: the must-have list ────────────────────────────────────────── */

async function settings(client) {
  const types = await repo.employeeTypes(client);
  return types.map((t) => ({
    document_type_id: t.document_type_id,
    code: t.code,
    name: t.name,
    requires_expiry: t.requires_expiry === true,
    is_required: t.is_required === true,
    employee_scope: t.employee_scope || "ALL",
  }));
}

async function saveSettings(client, { items = [], actor = {} }) {
  const types = await repo.employeeTypes(client);
  const known = new Set(types.map((t) => t.document_type_id));
  const { rows, error } = rules.normaliseSettings(items, known);
  if (error) throw new AppError("VALIDATION_ERROR", error, 422);
  const before = types.filter((t) => t.is_required).map((t) => `${t.code}:${t.employee_scope}`);
  await atomically(client, async () => {
    for (const r of rows) {
      await repo.setTypeRequirement(client, { documentTypeId: r.document_type_id, isRequired: r.is_required, scope: r.employee_scope });
    }
  });
  const now = await settings(client);
  await audit(client, {
    actorUserId: actor.user_id || null, action: "employee.papers_settings_changed", moduleKey: MODULE,
    entityRef: "employee_papers:settings", before: { required: before },
    after: { required: now.filter((t) => t.is_required).map((t) => `${t.code}:${t.employee_scope}`) },
  });
  const recomputed = await syncAll(client);
  return { items: now, recomputed };
}

/* ── one person's papers ─────────────────────────────────────────────────── */

/** What the 360 shows: the must-haves, what is waiting, and the requests. */
async function papers(client, employeeId) {
  const person = await repo.person(client, employeeId);
  if (!person) throw notFound();
  const result = await evaluateLoaded(client, person, await repo.employeeTypes(client));
  if (result.state !== person.papers_state) await repo.setPapersState(client, employeeId, result.state);
  const link = await repo.latestLink(client, employeeId);
  return {
    state: result.state,
    items: result.items,
    to_check: result.to_check,
    requests: (await repo.requests(client, employeeId)).map(requestView),
    // Where a request would go. An address, never the token: that is shown
    // once, in the answer to the request that minted it.
    email: person.email || null,
    link_expires_at: link ? link.expires_at : null,
  };
}

const requestView = (r) => ({
  request_id: r.request_id,
  document_type_id: r.document_type_id,
  document_type_code: r.document_type_code,
  document_type_name: r.document_type_name,
  status: r.status,
  note: r.note || null,
  due_on: r.due_on || null,
  review_note: r.review_note || null,
  employee_document_id: r.employee_document_id || null,
  created_at: r.created_at,
  submitted_at: r.submitted_at || null,
  reviewed_at: r.reviewed_at || null,
});

/* ── asking ──────────────────────────────────────────────────────────────── */

/** Mint a link and return its URL. The token never leaves this function except in the URL. */
async function mintLink(client, { employeeId, dueOn = null, createdBy = null, origin = null }) {
  const token = crypto.randomBytes(32).toString("base64url");
  const base = dueOn ? new Date(`${dueOn}T23:59:59Z`) : new Date();
  const expiresAt = new Date(Math.max(base.getTime(), Date.now()) + LINK_DAYS * 86_400_000);
  await repo.insertLink(client, { employeeId, tokenHash: hashToken(token), expiresAt, createdBy });
  const site = await careersLink.careersBase(client, { origin }).catch(() => "");
  return { url: site ? `${site}/careers/staff/${encodeURIComponent(token)}` : null, expires_at: expiresAt };
}

/**
 * Ask a person for one or more papers. Returns the requests, the link (for
 * HR to copy into a chat) and whether it was emailed.
 */
async function requestDocuments(client, { employeeId, documentTypeIds = [], note = null, dueOn = null, origin = null, actor = {} }, deps = {}) {
  const person = await repo.person(client, employeeId);
  if (!person) throw notFound();
  if (person.status === "TERMINATED") {
    throw new AppError("EMPLOYEE_TERMINATED", "This person has left; papers are not asked of them", 409);
  }
  const ids = [...new Set((documentTypeIds || []).filter(Boolean))];
  if (!ids.length) throw new AppError("VALIDATION_ERROR", "Pick at least one document", 422, { document_type_ids: ["Required"] });
  const types = new Map((await repo.employeeTypes(client)).map((t) => [t.document_type_id, t]));
  const open = new Set((await repo.requests(client, employeeId, { openOnly: true })).map((r) => r.document_type_id));
  for (const id of ids) {
    const t = types.get(id);
    if (!t) throw new AppError("BAD_DOC_TYPE", "Choose staff document types from the list", 422, { document_type_ids: ["Unknown type"] });
    if (open.has(id)) {
      throw new AppError("ALREADY_REQUESTED", `${t.name} has already been requested from this person`, 409, { document_type_ids: [id] });
    }
  }
  const createdBy = await resolveActorId(client, actor.user_id);
  const cleanNote = note && String(note).trim() ? String(note).trim().slice(0, 1000) : null;
  const link = await atomically(client, async () => {
    for (const id of ids) {
      await repo.insertRequest(client, { employeeId, documentTypeId: id, note: cleanNote, dueOn: dueOn || null, createdBy });
    }
    return mintLink(client, { employeeId, dueOn, createdBy, origin });
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "employee.documents_requested", moduleKey: MODULE,
    entityRef: ref(employeeId), after: { document_types: ids.map((id) => types.get(id).code), due_on: dueOn || null },
  });
  const names = ids.map((id) => types.get(id).name);
  const emailed = await sendAsk(client, { person, names, note: cleanNote, dueOn, link: link.url, kind: "ask", actorUserId: actor.user_id || null }, deps);
  await syncQuietly(client, employeeId);
  const all = await repo.requests(client, employeeId, { openOnly: true });
  return {
    requests: all.filter((r) => ids.includes(r.document_type_id)).map(requestView),
    link_url: link.url,
    link_expires_at: link.expires_at,
    emailed_to: emailed ? person.email : null,
  };
}

/** A fresh link for a person who lost theirs, or for HR to send by chat. */
async function newLink(client, { employeeId, origin = null, actor = {} }) {
  const person = await repo.person(client, employeeId);
  if (!person) throw notFound();
  const open = await repo.requests(client, employeeId, { openOnly: true });
  if (!open.some((r) => r.status !== "SUBMITTED")) {
    throw new AppError("NOTHING_REQUESTED", "Nothing is waiting on this person. Request a document first", 409);
  }
  const link = await mintLink(client, { employeeId, createdBy: await resolveActorId(client, actor.user_id), origin });
  await audit(client, { actorUserId: actor.user_id || null, action: "employee.documents_link_created", moduleKey: MODULE, entityRef: ref(employeeId) });
  return { link_url: link.url, link_expires_at: link.expires_at };
}

async function cancelRequest(client, { employeeId, requestId, actor = {} }) {
  const r = await repo.request(client, requestId);
  if (!r || r.employee_id !== employeeId) throw new AppError("NOT_FOUND", "That request is no longer open", 404);
  if (!["OPEN", "REJECTED"].includes(r.status)) {
    throw new AppError("REQUEST_CLOSED", r.status === "SUBMITTED" ? "They have sent it. Accept or reject it instead" : "This request is already closed", 409);
  }
  await repo.setRequest(client, requestId, { status: "CANCELLED" });
  await audit(client, { actorUserId: actor.user_id || null, action: "employee.documents_request_cancelled", moduleKey: MODULE, entityRef: ref(employeeId), after: { request_id: requestId } });
  await syncQuietly(client, employeeId);
  return { cancelled: true };
}

/* ── checking what they sent ─────────────────────────────────────────────── */

const FIELD_WORDS = { expires_on: "expiry date" };

/**
 * Accept or reject a file the person sent. Accepting may complete the row
 * (number, dates); a type that lapses must carry its expiry by then, or the
 * renewal reminders have nothing to count down to.
 */
async function reviewDocument(client, { employeeId, documentId, decision, note = null, fields = {}, origin = null, actor = {} }, deps = {}) {
  const doc = await repo.document(client, documentId);
  if (!doc || doc.employee_id !== employeeId || doc.is_active === false) throw new AppError("NOT_FOUND", "Document not found", 404);
  if (!rules.awaitingCheck(doc)) throw new AppError("NOTHING_TO_REVIEW", "This document is not waiting for a check", 409);
  const reviewer = await resolveActorId(client, actor.user_id);
  const request = await repo.requestForDocument(client, documentId);

  if (decision === "ACCEPT") {
    const patch = {};
    for (const k of ["document_number", "issued_on", "expires_on"]) {
      if (fields[k] !== undefined && fields[k] !== null && String(fields[k]).trim() !== "") patch[k] = String(fields[k]).trim();
    }
    const expires = patch.expires_on || doc.expires_on;
    if (doc.requires_expiry && !expires) {
      throw new AppError("ACCEPT_FIELDS_REQUIRED", `${doc.document_type_name || "This document"} is filed with its ${FIELD_WORDS.expires_on}. Add it to accept`, 422, { expires_on: ["Required for this document"] });
    }
    await atomically(client, async () => {
      await repo.setDocument(client, documentId, {
        ...patch, verification_status: "VERIFIED", scan_status: doc.vault_id ? "VERIFIED" : doc.scan_status,
        verified_by: reviewer, verified_at: new Date(), rejection_reason: null, updated_at: new Date(),
      });
      if (doc.vault_id) await repo.setVaultReview(client, { docId: doc.vault_id, status: "VERIFIED", verifiedBy: reviewer });
      if (request) await repo.setRequest(client, request.request_id, { status: "ACCEPTED", reviewed_by: reviewer, reviewed_at: new Date(), review_note: null });
    });
    await audit(client, { actorUserId: actor.user_id || null, action: "employee.document_accepted", moduleKey: MODULE, entityRef: ref(employeeId), after: { document_id: documentId, ...patch } });
  } else if (decision === "REJECT") {
    const reason = String(note || "").trim();
    if (!reason) throw new AppError("REASON_REQUIRED", "Tell them what is wrong so they can send it again", 422, { note: ["Required"] });
    let link = null;
    await atomically(client, async () => {
      // Off the file: a rejected scan must not count as the paper. The row and
      // the bytes stay for the audit trail.
      await repo.setDocument(client, documentId, {
        verification_status: "REJECTED", scan_status: "REJECTED", rejection_reason: reason.slice(0, 1000),
        is_active: false, verified_by: reviewer, verified_at: new Date(), updated_at: new Date(),
      });
      if (doc.vault_id) await repo.setVaultReview(client, { docId: doc.vault_id, status: "REJECTED", verifiedBy: reviewer });
      if (request) {
        await repo.setRequest(client, request.request_id, {
          status: "REJECTED", review_note: reason.slice(0, 1000), reviewed_by: reviewer, reviewed_at: new Date(),
          employee_document_id: null, reminder_count: 0, last_reminded_at: new Date(),
        });
        link = await mintLink(client, { employeeId, dueOn: request.due_on || null, createdBy: reviewer, origin });
      }
    });
    await audit(client, { actorUserId: actor.user_id || null, action: "employee.document_rejected", moduleKey: MODULE, entityRef: ref(employeeId), after: { document_id: documentId, reason } });
    if (link) {
      const person = await repo.person(client, employeeId);
      await sendAsk(client, {
        person, names: [doc.document_type_name || "Document"], note: reason, dueOn: request.due_on || null,
        link: link.url, kind: "rejected", actorUserId: actor.user_id || null,
      }, deps);
    }
    // A person with a login is also told in the app, where My HR shows the
    // reason beside the paper. It is the only word they get for a paper they
    // sent unasked: with no request there is no link to email.
    if (deps.notify) {
      const person = await repo.person(client, employeeId);
      if (person && person.account_user_id) {
        await deps.notify({
          userId: person.account_user_id,
          title: "Document sent back",
          body: `HR sent back your ${doc.document_type_name || "document"}: ${reason.slice(0, 300)}`,
          about: { variant: "sent_back", document: doc.document_type_name || "document", note: reason },
          url: MY_DOCUMENTS_URL,
          dedupeKey: `employee-papers:sent-back:${documentId}`,
        });
      }
    }
  } else {
    throw new AppError("BAD_DECISION", "decision must be ACCEPT or REJECT", 422);
  }
  await syncQuietly(client, employeeId);
  return papers(client, employeeId);
}

/* ── receiving a paper ───────────────────────────────────────────────────── */

/**
 * File one paper the person sent, from the link page or from My HR. Filed at
 * once (decision 3), source EMPLOYEE, PENDING HR's check. With a request, the
 * request becomes SUBMITTED, and sending again before HR has looked replaces
 * the earlier file on the record (the earlier bytes stay in the vault).
 * Without one (a paper nobody asked for, sent from My HR) it is simply filed.
 *
 * `upload` is `{ dataUrl }` (the link page's JSON) or `{ file }` (My HR's
 * multipart, multer-shaped). The audit line is written here, so both doors
 * record the same thing.
 */
async function receive(client, {
  employeeId, request = null, documentTypeId, documentTypeCode = null, upload = {}, filename = null,
  expiresOn = null, documentNumber = null, slug, actor = {},
}) {
  const doc = await atomically(client, async () => {
    const stored = await vault.createDocument(client, {
      dataUrl: upload.dataUrl, file: upload.file || null, docType: documentTypeCode || "EMPLOYEE_DOCUMENT",
      entityRef: ref(employeeId), originalName: filename || null, maxBytes: UPLOAD_MAX_BYTES,
      allowedTypes: UPLOAD_TYPES, sniff: true, status: "PENDING", slug, actor,
    });
    if (request && request.status === "SUBMITTED" && request.employee_document_id) {
      await repo.setDocument(client, request.employee_document_id, { is_active: false, updated_at: new Date() });
    }
    const { rows } = await client.query(
      `INSERT INTO employee_document (employee_id, document_type_id, vault_id, scan_status, verification_status,
                                      source, expires_on, document_number)
       VALUES ($1, $2, $3, 'SCANNED', 'PENDING', 'EMPLOYEE', $4, $5)
       RETURNING document_id`,
      [employeeId, documentTypeId, stored.doc_id, expiresOn || null, documentNumber ? String(documentNumber).trim().slice(0, 80) : null],
    );
    if (request) {
      await repo.setRequest(client, request.request_id, {
        status: "SUBMITTED", employee_document_id: rows[0].document_id, submitted_at: new Date(),
        reminder_count: 0, last_reminded_at: new Date(),
      });
    }
    return rows[0];
  });
  await audit(client, {
    actorUserId: actor.user_id || null, action: "employee.document_received", moduleKey: MODULE, entityRef: ref(employeeId),
    after: { request_id: request ? request.request_id : null, document_id: doc.document_id, document_type: documentTypeCode },
  });
  return doc;
}

/* ── the link page (no account) ──────────────────────────────────────────── */

/**
 * What the public page may show for a token: the person's own name and
 * employer, and the papers asked of them. Never an id but the request's own,
 * never a salary, never anything HR wrote except the note they wrote TO them.
 */
async function publicView(client, token) {
  if (!token || String(token).length > 200) return null;
  const link = await repo.linkByHash(client, hashToken(token));
  if (!link) return null;
  const person = await repo.person(client, link.employee_id);
  if (!person) return null;
  const reqs = await repo.requests(client, link.employee_id, { openOnly: true });
  return {
    link,
    view: {
      full_name: person.full_name,
      employer: person.employer_name || null,
      language: person.default_language === "en" ? "en" : "fr",
      items: reqs.map((r) => ({
        id: r.request_id,
        name: r.document_type_name,
        status: r.status,
        note: r.note || null,
        review_note: r.status === "REJECTED" ? r.review_note || null : null,
        due_on: r.due_on || null,
        asks_expiry: r.requires_expiry === true,
      })),
    },
  };
}

/**
 * The person sends one paper. Filed at once (decision 3), PENDING HR's check.
 * Sending again before HR has looked replaces the earlier file on the record;
 * the earlier bytes stay in the vault.
 */
async function publicUpload(client, { token, requestId, dataUrl, filename = null, expiresOn = null, documentNumber = null, slug, notify = null }) {
  const found = await publicView(client, token);
  if (!found) return null;
  const r = await repo.request(client, requestId);
  if (!r || r.employee_id !== found.link.employee_id || !rules.OPEN_REQUEST.has(r.status)) return null;
  const doc = await receive(client, {
    employeeId: r.employee_id, request: r, documentTypeId: r.document_type_id, documentTypeCode: r.document_type_code,
    upload: { dataUrl }, filename, expiresOn, documentNumber, slug,
    actor: { user_id: null, display_name: found.view.full_name },
  });
  await syncQuietly(client, r.employee_id);
  if (notify && r.created_by) {
    await notify({
      userId: r.created_by,
      title: "Document received",
      body: `${found.view.full_name} sent ${r.document_type_name}. It is waiting for your check.`,
      about: { person: found.view.full_name, facts: [[["Document", "Document"], r.document_type_name]] },
      url: `/hr/employees?focus=${encodeURIComponent(r.employee_id)}&tab=Documents`,
      dedupeKey: `employee-papers:received:${requestId}:${doc.document_id}`,
    });
  }
  const after = await repo.requests(client, r.employee_id, { openOnly: true });
  return { received: true, remaining: after.filter((x) => x.status !== "SUBMITTED").length };
}

/* ── email ───────────────────────────────────────────────────────────────── */

const esc = (v) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function dayFirst(v) {
  const s = String(v || "").slice(0, 10);
  const [y, m, d] = s.split("-");
  return y && m && d ? `${d}/${m}/${y}` : s;
}

/**
 * The email. Exported for the test that pins it: the person's first name, the
 * papers by name, the due date day-first, one button, and no dash.
 */
function compose({ lang, name, employer, names, note, dueOn, link, kind }) {
  const fr = lang !== "en";
  const first = String(name || "").trim().split(/\s+/)[0] || "";
  const subject = kind === "rejected"
    ? (fr ? "Un document est à renvoyer" : "Please send a document again")
    : kind === "reminder"
      ? (fr ? "Rappel : des documents vous sont demandés" : "Reminder: documents are waiting for you")
      : (fr ? "Des documents vous sont demandés" : "Documents requested");
  const hello = fr ? `Bonjour ${esc(first)},` : `Hello ${esc(first)},`;
  const intro = kind === "rejected"
    ? (fr ? "Le document suivant n'a pas pu être accepté. Merci de le renvoyer :" : "The document below could not be accepted. Please send it again:")
    : (fr ? "Les ressources humaines ont besoin des documents suivants :" : "HR needs the following documents from you:");
  const list = names.map((n) => `<li style="margin:0 0 4px">${esc(n)}</li>`).join("");
  const reason = note
    ? `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${kind === "rejected" ? (fr ? "Motif : " : "Reason: ") : ""}${esc(note)}</p>`
    : "";
  const due = dueOn
    ? `<p style="margin:0 0 12px;font-size:15px">${fr ? "À envoyer avant le" : "Please send them by"} ${esc(dayFirst(dueOn))}.</p>`
    : "";
  const how = fr
    ? "Prenez une photo nette ou un scan de chaque document et envoyez-le avec le bouton ci-dessous. Aucun compte n'est nécessaire."
    : "Take a clear photo or scan of each document and send it with the button below. No account is needed.";
  const button = fr ? "Envoyer mes documents" : "Send My Documents";
  const sign = employer ? `<p style="margin:20px 0 0;font-size:13px;color:#6b7a90">${esc(employer)}</p>` : "";
  const action = link
    ? `<p style="margin:0"><a href="${esc(link)}" style="display:inline-block;padding:11px 20px;border-radius:8px;background:#101e34;color:#ffffff;text-decoration:none;font-weight:600">${button}</a></p>`
    : "";
  const html = `<!doctype html><html><body style="margin:0;font-family:Roboto,'Noto Sans',sans-serif;color:#101e34">
  <div style="max-width:520px;margin:0 auto;padding:24px">
    <p style="margin:0 0 12px;font-size:15px">${hello}</p>
    <p style="margin:0 0 8px;font-size:15px;line-height:1.5">${intro}</p>
    <ul style="margin:0 0 12px;padding-left:20px;font-size:15px;line-height:1.5">${list}</ul>
    ${reason}${due}
    <p style="margin:0 0 20px;font-size:15px;line-height:1.5">${how}</p>
    ${action}
    ${sign}
  </div></body></html>`;
  return { subject, html };
}

/** Email the person. Returns true when it went. Never throws: HR still has the link to copy. */
async function sendAsk(client, { person, names, note, dueOn, link, kind, actorUserId = null }, deps = {}) {
  if (!person || !person.email || !link) return false;
  const email = deps.email || require("../../../services/email.service");
  const lang = person.default_language === "en" ? "en" : "fr";
  const { subject, html } = compose({ lang, name: person.full_name, employer: person.employer_name, names, note, dueOn, link, kind });
  try {
    const sent = await email.send(client, {
      to: person.email, subject, html, purpose: "NOTIFICATIONS", moduleKey: MODULE,
      sendPoint: "employee.documents_requested", entityId: person.entity_id || null,
      entityRef: ref(person.employee_id), actorUserId, language: lang,
    });
    return !(sent && sent.suppressed);
  } catch (err) {
    logger.warn({ err: err && err.message, employeeId: person.employee_id }, "[employees] documents request email not sent; HR can copy the link instead");
    return false;
  }
}

/* ── the morning run ─────────────────────────────────────────────────────── */

const daysSince = (v) => (v ? (Date.now() - new Date(v).getTime()) / 86_400_000 : Infinity);

/**
 * Recompute everyone, remind each person of what is still waiting on them
 * (every REMIND_EVERY_DAYS, at most MAX_REMINDERS times), and remind whoever
 * asked of a file waiting for its check. Returns the counts.
 */
async function morning(client, { origin = null, notify = null } = {}, deps = {}) {
  const out = { ...(await syncAll(client)), reminded: 0, hr_reminded: 0 };
  const open = await repo.allOpenRequests(client);
  const waitingOn = groupBy(open.filter((r) => r.status !== "SUBMITTED"), "employee_id");
  for (const [employeeId, reqs] of waitingOn) {
    const due = reqs.filter((r) => r.reminder_count < MAX_REMINDERS && daysSince(r.last_reminded_at || r.created_at) >= REMIND_EVERY_DAYS);
    if (!due.length) continue;
    const person = await repo.person(client, employeeId);
    if (!person || person.status === "TERMINATED" || !person.email) continue;
    const link = await mintLink(client, { employeeId, origin });
    const sent = await sendAsk(client, { person, names: reqs.map((r) => r.document_type_name), dueOn: null, link: link.url, kind: "reminder" }, deps);
    if (!sent) continue;
    for (const r of due) await repo.bumpReminder(client, r.request_id);
    out.reminded += 1;
  }
  if (notify) {
    for (const r of open.filter((x) => x.status === "SUBMITTED" && x.created_by)) {
      if (r.reminder_count >= MAX_REMINDERS || daysSince(r.last_reminded_at || r.submitted_at) < CHECK_AFTER_DAYS) continue;
      const person = await repo.person(client, r.employee_id);
      await notify({
        userId: r.created_by,
        title: "Document waiting for your check",
        body: `${(person && person.full_name) || "An employee"} sent ${r.document_type_name}. Accept or reject it.`,
        about: {
          person: person && person.full_name,
          facts: [[["Document", "Document"], r.document_type_name], [["Sent on", "Envoyé le"], r.submitted_at ? { day: new Date(r.submitted_at).toISOString() } : null]],
        },
        url: `/hr/employees?focus=${encodeURIComponent(r.employee_id)}&tab=Documents`,
        dedupeKey: `employee-papers:check:${r.request_id}:${r.reminder_count}`,
      });
      await repo.bumpReminder(client, r.request_id);
      out.hr_reminded += 1;
    }
  }
  return out;
}

/** The roster chips: how many people are in each state. */
const stateCounts = (client) => repo.stateCounts(client);

module.exports = {
  LINK_DAYS, REMIND_EVERY_DAYS, MAX_REMINDERS, UPLOAD_MAX_BYTES, hashToken,
  sync, syncAll, syncQuietly, settings, saveSettings, papers, requestDocuments, newLink, cancelRequest,
  reviewDocument, publicView, publicUpload, receive, compose, sendAsk, morning, stateCounts,
  UPLOAD_TYPES, MY_DOCUMENTS_URL,
};
