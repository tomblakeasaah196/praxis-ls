/**
 * Party auxiliary accounting (spec §3) — shared by client_master and
 * supplier_master.
 *
 * Every active client gets a postable sub-account under the SYSCOHADA control
 * account 4111 (e.g. 41110001); every active supplier under 4011. Adding the
 * first child DEMOTES the control account to non-postable (a postable account
 * must be a leaf — the same invariant chart_of_accounts.service enforces), so
 * the parent keeps rolling up its children instead of taking postings itself.
 *
 * Mirror accounts, for a client's advances received (4191) and the advances paid
 * to a supplier (4091), are created LAZILY the first time one is needed, and are
 * linked back to the party by SHARING THE AUX SUFFIX: a client whose aux account
 * is 41110007 has its advances-received account at 41910007.
 *
 * Tax withheld from a supplier has no such account: it is owed to the State, not
 * to the supplier, so every bill credits the same 4474 (`tax_withheld` in the
 * finance accounts).
 *
 * On archive the aux account is DEACTIVATED, never deleted: journal lines
 * reference it, and the roll-up must stay reconstructable.
 *
 * WHAT POSTS WHERE (E2E-77). Every entry carries the party's OWN account, never
 * the general one: 4111 and 4011 are headings from their first child on, so an
 * entry that names one is refused by the ledger, and with one client active no
 * invoice could be posted to anybody. `ownAccount` and `advanceAccount` give the
 * account a new entry uses; `accountOnEntry` and `settlingAccount` give the one a
 * posted document used, so whatever pays, reverses or refunds that document lands
 * on the same account and the party's balance closes, even after the party was
 * merged into another.
 *
 * This file has no routes of its own (it is not a mounted module); it is called
 * inside the caller's transaction, so it never opens one of its own.
 */
"use strict";
const coaRepo = require("./chart_of_accounts/chart_of_accounts.repo");
const { AppError } = require("../../utils/errors");

/**
 * Per-party wiring. `table`/`pk` are code-provided literals (never request
 * input), so interpolating them into the two SQL statements below is safe.
 */
const PARTY = {
  client: {
    table: "client_master", pk: "client_id", parent: "4111",
    labelFr: "Client", labelEn: "Client",
    mirrors: { ADVANCE: "4191" },
    // The master column that records each mirror account's code — the explicit
    // link that replaces the fragile "shared suffix" positional link.
    mirrorColumns: { ADVANCE: "coa_advance_account" },
    missing: { code: "CLIENT_REQUIRED", message: "Choose the client first: the amount is recorded on that client's own account." },
  },
  supplier: {
    table: "supplier_master", pk: "supplier_id", parent: "4011",
    labelFr: "Fournisseur", labelEn: "Supplier",
    mirrors: { ADVANCE: "4091" },
    mirrorColumns: { ADVANCE: "coa_advance_account" },
    missing: { code: "SUPPLIER_REQUIRED", message: "Choose the supplier first: the amount is recorded on that supplier's own account." },
  },
};

/**
 * The accounts a party's own account sits under (4111 clients, 4011 suppliers).
 * One is a heading as soon as it has a first client, so nothing posts to it
 * directly, yet a tax code still NAMES it: "the client's side of the entry".
 * The entry itself carries that client's own account (determination.compute's
 * `counterpartAccount`), never this one.
 */
const CONTROL_ACCOUNTS = Object.values(PARTY).map((c) => c.parent);

const MIRROR_LABEL = {
  ADVANCE: { fr: "Avances", en: "Advances" },
};

// ── Pure helpers (unit-tested directly) ─────────────────────────────────────

/**
 * The next 8-digit child code under a 4-digit control account. Starts the
 * sequence at `<parent>0001` and otherwise increments the current maximum by
 * one. Codes are numeric OHADA strings, so `Number(...) + 1` is the increment
 * and never loses a leading digit (a class-4 code never starts with 0).
 */
function nextAuxCode(parent, maxChild) {
  if (!maxChild) return `${parent}0001`;
  return String(Number(maxChild) + 1);
}

/**
 * The suffix-shared mirror code — 41110007 → (4191) → 41910007. This is the
 * PREFERRED code (it keeps the aux/mirror pair legible), but it is no longer
 * trusted blindly: sharing a 4-digit suffix collides once a control account has
 * more than 9999 children (the aux code overflows and the suffix wraps), at
 * which point two parties map to the same mirror code. `chooseMirrorCode` adds
 * the collision check.
 */
function mirrorCodeFor(auxCode, mirrorParent) {
  return `${mirrorParent}${String(auxCode).slice(-4)}`;
}

/**
 * Pick a mirror account code that is guaranteed free (PR3 §12, mirror-collision
 * fix). Prefer the suffix-shared code; if it is already taken — another party's
 * mirror after a suffix wrap — allocate the next child from the mirror parent's
 * OWN sequence instead, exactly as an aux account is allocated. Pure, so both
 * branches are unit-tested directly.
 *
 * @param {object} a
 * @param {string} a.auxCode        the party's aux account code.
 * @param {string} a.mirrorParent   the mirror control account (4191/4091).
 * @param {boolean} a.suffixTaken   is the suffix-shared code already in the COA?
 * @param {?string} a.maxMirrorChild highest existing child under `mirrorParent`.
 */
function chooseMirrorCode({ auxCode, mirrorParent, suffixTaken, maxMirrorChild }) {
  const preferred = mirrorCodeFor(auxCode, mirrorParent);
  if (!suffixTaken) return preferred;
  return nextAuxCode(mirrorParent, maxMirrorChild);
}

// ── DB operations (run inside the caller's transaction) ─────────────────────

async function partyRow(client, cfg, id, { lock = false } = {}) {
  const { rows } = await client.query(`SELECT * FROM ${cfg.table} WHERE ${cfg.pk} = $1${lock ? " FOR NO KEY UPDATE" : ""}`, [id]);
  return rows[0] || null;
}

/**
 * The heading a new account goes under, held until the caller commits: two
 * first invoices posted at the same moment would otherwise read the same last
 * code and ask for the same next one.
 */
async function lockHeading(client, code) {
  const { rows } = await client.query("SELECT * FROM chart_of_accounts WHERE code = $1 FOR NO KEY UPDATE", [code]);
  if (!rows[0]) throw new AppError("NO_CONTROL_ACCOUNT", `control account ${code} is missing`, 500);
  return rows[0];
}

/** Highest existing `<parent>NNNN` child code, or null when there are none. */
async function maxChildCode(client, parent) {
  const { rows } = await client.query(
    `SELECT code FROM chart_of_accounts WHERE code ~ ('^' || $1 || '[0-9]{4}$') ORDER BY code DESC LIMIT 1`,
    [parent],
  );
  return rows[0] ? rows[0].code : null;
}

function labelName(party, id) {
  return party.ref || party.name || party.legal_name || id;
}

async function insertLeaf(client, { code, parent, labelFr, labelEn, entityId }) {
  if (parent.is_postable) await coaRepo.update(client, parent.code, { is_postable: false }); // parent now has a child
  return coaRepo.insert(client, {
    code,
    parent_code: parent.code,
    label_fr: labelFr,
    label_en: labelEn,
    class: parent.class,
    normal_balance: parent.normal_balance,
    requires_analytic: parent.requires_analytic,
    is_postable: true,
    is_system: false,
    is_active: true,
    entity_id: entityId || null,
  });
}

/**
 * A new account of someone's own under a heading, the next code of its
 * sequence: a client's under 4111, a lender's under 162.
 */
async function openAccountUnder(client, { heading, labelFr, labelEn, entityId = null }) {
  const parent = await lockHeading(client, heading);
  const code = nextAuxCode(heading, await maxChildCode(client, heading));
  await insertLeaf(client, { code, parent, labelFr, labelEn, entityId });
  return code;
}

/**
 * Allocate (or return the existing) aux account for an active party. Idempotent:
 * a party that already has `coa_aux_account` is returned unchanged, so calling
 * this on every activation is safe.
 */
async function allocateAux(client, { kind, partyId }) {
  const cfg = PARTY[kind];
  if (!cfg) throw new AppError("BAD_PARTY_KIND", `unknown party kind "${kind}"`, 422);
  const party = await partyRow(client, cfg, partyId, { lock: true });
  if (!party) throw new AppError("NOT_FOUND", `${kind} not found`, 404);
  if (party.coa_aux_account) return { code: party.coa_aux_account, created: false };

  const name = labelName(party, partyId);
  const code = await openAccountUnder(client, {
    heading: cfg.parent, labelFr: `${cfg.labelFr} ${name}`, labelEn: `${cfg.labelEn} ${name}`, entityId: party.entity_id,
  });
  await client.query(
    `UPDATE ${cfg.table} SET coa_aux_account = $1, updated_at = now() WHERE ${cfg.pk} = $2`,
    [code, partyId],
  );
  return { code, created: true };
}

/**
 * Ensure the party's mirror account (ADVANCE) exists, creating it lazily.
 * Allocates the base aux account first if the party does not have one yet, so
 * the suffix the mirror shares is defined.
 */
async function ensureMirror(client, { kind, partyId, mirror }) {
  const cfg = PARTY[kind];
  if (!cfg) throw new AppError("BAD_PARTY_KIND", `unknown party kind "${kind}"`, 422);
  const mirrorParent = cfg.mirrors[mirror];
  if (!mirrorParent) throw new AppError("BAD_MIRROR", `${kind} has no ${mirror} mirror account`, 422);
  const column = cfg.mirrorColumns[mirror];

  const party = await partyRow(client, cfg, partyId, { lock: true });
  if (!party) throw new AppError("NOT_FOUND", `${kind} not found`, 404);
  // Idempotent on the RECORDED link: a stored code is unambiguously this party's
  // mirror account, so a re-call never risks returning another party's.
  if (column && party[column]) return { code: party[column], created: false };

  const aux = party.coa_aux_account || (await allocateAux(client, { kind, partyId })).code;
  const parent = await lockHeading(client, mirrorParent);

  // Prefer the suffix-shared code; on a collision fall back to the mirror
  // parent's own next child (PR3 §12). `maxChildCode` is only queried when the
  // suffix is actually taken, so the common path stays a single lookup.
  const preferred = mirrorCodeFor(aux, mirrorParent);
  const clash = await coaRepo.get(client, preferred);
  const code = chooseMirrorCode({
    auxCode: aux, mirrorParent, suffixTaken: !!clash,
    maxMirrorChild: clash ? await maxChildCode(client, mirrorParent) : null,
  });

  const name = labelName(party, partyId);
  const lbl = MIRROR_LABEL[mirror];
  await insertLeaf(client, {
    code, parent, labelFr: `${lbl.fr} ${name}`, labelEn: `${lbl.en} ${name}`, entityId: party.entity_id,
  });
  // Record the explicit link so the pair is found without relying on the suffix.
  if (column) {
    await client.query(`UPDATE ${cfg.table} SET ${column} = $1, updated_at = now() WHERE ${cfg.pk} = $2`, [code, partyId]);
  }
  return { code, created: true };
}

// ── What an entry posts to (E2E-77) ─────────────────────────────────────────

function kindOf(kind) {
  const cfg = PARTY[kind];
  if (!cfg) throw new AppError("BAD_PARTY_KIND", `unknown party kind "${kind}"`, 422);
  return cfg;
}

/** Refuse, in words a person can act on, an entry that names no party. */
function assertParty(kind, partyId) {
  const cfg = kindOf(kind);
  if (!partyId) throw new AppError(cfg.missing.code, cfg.missing.message, 422, { [cfg.pk]: [cfg.missing.message] });
}

/**
 * The account a new entry uses for this party: its own. One that has none yet,
 * a DRAFT client of a won quotation, is given it here exactly as activation
 * would. Never the general account.
 */
async function ownAccount(client, { kind, partyId }) {
  assertParty(kind, partyId);
  return (await allocateAux(client, { kind, partyId })).code;
}

/** The account an advance from this client, or to this supplier, sits on: its own. */
async function advanceAccount(client, { kind, partyId }) {
  assertParty(kind, partyId);
  return (await ensureMirror(client, { kind, partyId, mirror: "ADVANCE" })).code;
}

/**
 * The account a posted entry used for the party, when it can still take one.
 * Null when there is no entry, or when the account became a heading since:
 * books that posted to the general account before the first client had its own.
 * `mirror` reads the advance side (4191, 4091) in place of the party's own.
 */
async function accountOnEntry(client, { kind, entryId, mirror = null }) {
  const cfg = kindOf(kind);
  if (!entryId) return null;
  const { rows } = await client.query(
    `SELECT jl.account_code FROM journal_line jl JOIN chart_of_accounts coa ON coa.code = jl.account_code
      WHERE jl.entry_id = $1 AND jl.account_code LIKE $2 || '%' AND coa.is_postable
      ORDER BY jl.line_no LIMIT 1`,
    [entryId, mirror ? cfg.mirrors[mirror] : cfg.parent],
  );
  return rows[0] ? rows[0].account_code : null;
}

/**
 * The account that settles a posted document: the one its own entry used, else
 * the party's. An invoice raised on a client merged into another since is still
 * paid, credited and refunded on the account it was posted to.
 */
async function settlingAccount(client, { kind, partyId, entryId, mirror = null }) {
  const used = await accountOnEntry(client, { kind, entryId, mirror });
  if (used) return used;
  return mirror === "ADVANCE" ? advanceAccount(client, { kind, partyId }) : ownAccount(client, { kind, partyId });
}

/**
 * Every account that holds this party's side of the books: its own, and those
 * of the records merged into it, whose documents are now this party's.
 */
async function accountsOf(client, { kind, partyId }) {
  const cfg = kindOf(kind);
  const { rows } = await client.query(
    `WITH RECURSIVE same AS (
       SELECT ${cfg.pk} AS id FROM ${cfg.table} WHERE ${cfg.pk} = $1
       UNION SELECT m.${cfg.pk} FROM ${cfg.table} m JOIN same s ON m.merged_into_id = s.id
     )
     SELECT m.coa_aux_account AS code FROM ${cfg.table} m JOIN same s ON s.id = m.${cfg.pk}
      WHERE m.coa_aux_account IS NOT NULL ORDER BY 1`,
    [partyId],
  );
  return rows.map((r) => r.code);
}

/** Deactivate the aux account on archive — never delete (journal lines ref it). */
async function deactivateAux(client, { kind, partyId }) {
  const cfg = PARTY[kind];
  if (!cfg) throw new AppError("BAD_PARTY_KIND", `unknown party kind "${kind}"`, 422);
  const party = await partyRow(client, cfg, partyId);
  if (!party || !party.coa_aux_account) return { deactivated: false };
  await coaRepo.update(client, party.coa_aux_account, { is_active: false });
  return { deactivated: true, code: party.coa_aux_account };
}

module.exports = {
  PARTY,
  CONTROL_ACCOUNTS,
  nextAuxCode,
  mirrorCodeFor,
  chooseMirrorCode,
  openAccountUnder,
  allocateAux,
  ensureMirror,
  deactivateAux,
  assertParty,
  ownAccount,
  advanceAccount,
  accountOnEntry,
  settlingAccount,
  accountsOf,
};
