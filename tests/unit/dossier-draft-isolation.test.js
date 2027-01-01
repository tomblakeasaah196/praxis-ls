"use strict";
/**
 * A DRAFT must not leak into anything that enumerates operations files.
 *
 * WHY THIS IS A BUILD GATE AND NOT A CODE-REVIEW ITEM
 *
 * The creation wizard opens a DRAFT dossier so that documents can be attached
 * before the file is finished — uploads need a real `dossier_id`, and the
 * alternative (legacy's) is that nobody uploads anything at creation. The cost
 * is that a half-typed form is now a row in `dossier`, and forty-three queries
 * across nineteen files read that table: lists, the Control Tower, dashboards,
 * KPI counts, the client portal, milestone SLA sweeps, AI knowledge cards.
 *
 * Auditing those once would have worked on the day it was done and rotted on
 * the first query written afterwards — and the failure is silent. Nobody
 * notices a board report counting four phantom files; they notice it a quarter
 * later and cannot explain it.
 *
 * So the exclusion is a VIEW (`dossier_visible`, migration 0671) and this test
 * inverts the burden: reading the BASE table is the thing that has to be
 * justified, one entry at a time, with a reason. A new enumerating query that
 * forgets fails here, at the moment it is written, with the fix in the message.
 *
 * WHAT COUNTS AS A LEGITIMATE BASE-TABLE READ
 *
 * Fetching a KNOWN dossier_id. You cannot reach a draft you were not given the
 * id of, and the wizard has to be able to read and write its own. Everything
 * else — anything that could return a row the caller did not already name — is
 * an enumeration, and belongs on the view.
 */
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const SRC = path.join(ROOT, "src");

/**
 * Base-table reads that are correct, and why.
 *
 * Every one of these fetches a row whose id the caller already holds. Adding an
 * entry is a deliberate act: if you cannot write the reason, the query probably
 * belongs on the view.
 */
const ALLOW_BASE_TABLE = {
  "modules/operations/door_place/door_place.repo.js":
    "Who the driver asks for at the places of ONE known file, read and written " +
    "by its id. The creation wizard asks for them while the file is a draft. " +
    "The client's places are listed from `dossier_visible`.",
  "services/platform/purge/types.js":
    "The purge console (PRG-01). A Praxis admin finds a record to DELETE for " +
    "good, and a half-finished draft file is exactly the kind of thing a tenant " +
    "asks to have removed; hiding drafts would make them unpurgeable. Never " +
    "shown to a tenant.",
  "services/platform/purge/papers.js":
    "The purge console (PRG-09). Says which file a paper to DELETE hangs on, a " +
    "draft file included, so the admin removes the right one. It reads the file " +
    "of a paper it already found, and is never shown to a tenant.",
  "services/platform/purge/everyday.js":
    "The purge console (PRG-10). As papers.js: names the file a simulation, a " +
    "task or a dispatch to DELETE hangs on, a draft file included. It never " +
    "lists files, and is never shown to a tenant.",
  "services/platform/purge/numbers.js":
    "The purge's numbers (PRG-02): the company of ONE known costing's file, by " +
    "dossier_id, so its number is handed back to that company's series.",
  "modules/security/numbering_setting/numbering_setting.renumber.js":
    "Renumbering client codes (NUM-02) keeps a code that an issued costing " +
    "already prints. It joins that costing to its file to know the client; a " +
    "paper sent out counts whatever state its file is in, and no file is listed.",
  "modules/vault/document_vault/document_vault.repo.js":
    "Attaching a document (E2E-105): the ONE file the upload names, by " +
    "dossier_id, to know whose right it asks. The new-file window attaches to " +
    "its own draft. Nothing of the file is shown.",
  "modules/vault/document_vault/document_vault.library.js":
    "Names ONE known document from the file it is filed against (its client, " +
    "its entity) by dossier_id. A draft's documents are the uploader's and " +
    "are named like any other; nothing here enumerates dossiers.",
  "modules/operations/operations_file/operations_file.service.js":
    "Owns the draft lifecycle. `sweepDrafts` enumerates drafts ON PURPOSE — it " +
    "is the one query in the codebase whose job is to find them — and the " +
    "delete is scoped to status = 'DRAFT'. The view would return nothing.",
  "modules/operations/operations_file/operations_file.report.repo.js":
    "The head of one KNOWN file's report (`head`, by dossier_id). It needs the " +
    "closing (15758), and the view's columns stopped at 0671. The query leaves " +
    "a DRAFT out itself.",
  "modules/operations/operations_file/operations_file.repo.js":
    "`headerJoins(dossierId)` only — what the ids on ONE known file mean (client " +
    "name, service-type names, milestone progress) for the 360's header. It has " +
    "to agree with `get`, which reads the base table through the query helper, " +
    "or a DRAFT the wizard is still filling in would render a header with a " +
    "reference and no client. `listPaged` — the enumeration in this same file — " +
    "reads `dossier_visible`, and must keep doing so.",
  "modules/operations/_shared/file-marks.js":
    "Marks & Numbers of a KNOWN file (`refreshMarks`, by dossier_id), and of " +
    "every open file of ONE service when its container switch is turned " +
    "(`refreshMarksOfService`). A draft carries marks too, and would be created " +
    "with the old text if the switch passed it over. Nothing is shown to anyone.",
  "modules/operations/dossier_container/dossier_container.service.js":
    "By dossier_id. The wizard edits its own draft's containers before promotion.",
  "modules/operations/shipment_details/shipment_details.repo.js":
    "dossierFor(dossierId) — the projection the wizard reads its own draft through.",
  "modules/operations/itinerary/itinerary.repo.js":
    "baseContexts(dossierIds) — by known dossier_id, the file's own places and its " +
    "service type's template, which the itinerary's base route is derived from. " +
    "A DRAFT is read while the wizard is still building it, and the view would " +
    "hand it a route-less itinerary.",
  "modules/finance/final_invoice/final_invoice.repo.js":
    "Decorates an invoice with its file's ref, by the invoice's own dossier_id.",
  "modules/commercial/extra_charge_simulation/extra_charge_simulation.repo.js":
    "fileFacts(dossierId): the extra charges of ONE file, by its id. portsInUse " +
    "reads only which ports files with containers arrive at, never a file.",
  "modules/operations/transit_order/transit_order.document.js":
    "The file's ref and client of ONE known transit order, by its id, as it prints.",
  "modules/operations/delivery_note/delivery_note.document.js":
    "The file's ref and client of ONE known delivery note, by its id, as it prints.",
  "modules/documents/template/template.service.js":
    "Recipient lookup from a delivery note / transit order id. Neither exists on a draft.",
  "orchestration/handlers/dossier-created-instantiate-milestones.js":
    "By dossier_id. Runs AT promotion, which is the moment milestones are generated.",
  "modules/master/client_master/client_master.discard.repo.js":
    "`history(clientId)` COUNTS a client's files before a draft client may be " +
    "discarded (meeting 6, 3.6). A DRAFT file is still a file of that client — " +
    "and its FK would refuse the delete — so it must be counted, which the view " +
    "would hide. A count by client_id, never an enumeration of rows.",
  "modules/costing/dossier_reconciliation/dossier_reconciliation.repo.js":
    "`dossierEntityId` reads `dossier.entity_id` by a KNOWN dossier_id from " +
    "settle/reopen (the caller has already loaded the reconciliation, whose " +
    "dossier_id points at one file). `stampDossier` similarly updates one file " +
    "by id, and that file must be APPROVED_LOCKED (Q11) when settlement runs " +
    "— but reopen can fire on a file whose costing is in flight, and the stamp " +
    "must still land. Neither enumerates.",
};

/** Every .js under src/, so a new module cannot be added outside the scan. */
function walk(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (name.endsWith(".js") && !name.endsWith(".test.js")) out.push(p);
  }
  return out;
}

/**
 * `FROM dossier` / `JOIN dossier` — but NOT dossier_visible, dossier_container,
 * dossier_id or any other identifier that merely starts with the same eleven
 * letters. The negative lookahead is the whole trick.
 *
 * Built fresh on every call, never shared. A `/g` regex carries `lastIndex`
 * between `.test()` calls, so a single shared instance answers false for every
 * other file it is asked about — which in a test that scans a tree means half
 * the offenders go unreported and the suite passes.
 */
const baseRead = () => /\b(FROM|JOIN)\s+dossier\b(?!_)/gi;

describe("DRAFT files are invisible to everything that enumerates", () => {
  const offenders = [];
  for (const file of walk(SRC)) {
    const rel = path.relative(SRC, file).split(path.sep).join("/");
    const hits = (fs.readFileSync(file, "utf8").match(baseRead()) || []).length;
    if (hits && !ALLOW_BASE_TABLE[rel]) offenders.push({ rel, hits });
  }

  it("no module reads `dossier` directly without a documented reason", () => {
    const msg =
      "These read the dossier BASE table, which includes DRAFT rows:\n\n" +
      offenders.map((o) => `  ${o.rel}  (${o.hits} occurrence(s))`).join("\n") +
      "\n\nA draft is half-finished wizard state, not a file. If the query " +
      "enumerates — a list, a count, a dashboard, the portal — read from " +
      "`dossier_visible` instead. If it fetches a KNOWN dossier_id and must " +
      "see drafts, add it to ALLOW_BASE_TABLE in this test with the reason.";
    expect(offenders.length ? msg : "").toBe("");
  });

  it("every allow-list entry still points at a file that reads the base table", () => {
    // A stale exemption is how an allow-list stops meaning anything: the entry
    // outlives the query, and the next person reads it as permission.
    const stale = Object.keys(ALLOW_BASE_TABLE).filter((rel) => {
      const p = path.join(SRC, rel);
      if (!fs.existsSync(p)) return true;
      return !baseRead().test(fs.readFileSync(p, "utf8"));
    });
    expect(stale).toEqual([]);
  });

  it("the view exists and excludes exactly the draft state", () => {
    const sql = fs.readFileSync(
      path.join(ROOT, "migrations", "tenant", "0671_dossier_draft.sql"),
      "utf8",
    );
    expect(sql).toMatch(/CREATE OR REPLACE VIEW dossier_visible AS/);
    expect(sql).toMatch(/SELECT \* FROM dossier WHERE status <> 'DRAFT'/);
    // `SELECT *`, not a column list: the view has to gain a column the moment
    // `dossier` does, or the next migration silently breaks every reader.
    expect(sql).not.toMatch(
      /CREATE OR REPLACE VIEW dossier_visible AS\s*SELECT\s+[a-z_]+,/,
    );
  });

  it("a draft cannot hold a real ref, and a real file cannot hold a placeholder", () => {
    const sql = fs.readFileSync(
      path.join(ROOT, "migrations", "tenant", "0671_dossier_draft.sql"),
      "utf8",
    );
    // Sequential refs are reconciled by humans; burning one per abandoned draft
    // would leave gaps somebody has to explain.
    expect(sql).toMatch(/chk_dossier_draft_ref/);
    expect(sql).toMatch(/status = 'DRAFT' AND ref LIKE 'DRAFT-%'/);
    expect(sql).toMatch(/status <> 'DRAFT' AND ref NOT LIKE 'DRAFT-%'/);
  });
});
