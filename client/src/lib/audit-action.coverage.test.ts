/**
 * Every action the server can write to the Audit Log reads as a sentence, in
 * English and in French (lead check of 10/12/2026: "Did disconnected on a
 * mailbox" on LIVE).
 *
 * The list is read from the backend source, not typed here, so a new action
 * is checked the day it lands:
 *
 *   - every `audit()` call in `src`, with the kind of record it is filed under
 *     (test/audit-source.ts): the title is built from both;
 *   - every dotted string value in `src/**\/*.events.js`, and every dotted
 *     literal given as `action:`;
 *   - the actions put together from a word, spelled out in TEMPLATES.
 *
 * English fails when the humaniser fell back to "Did <word>". French fails when
 * a table had no name for what the action is about: until 25/12/2026 it then
 * named the whole record, so cancelling a request for documents read
 * « Annulation d'un employé », and 74 kinds of entry read only « Création ».
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { auditLines } from "../test/audit-source";
import { auditActionEn, auditActionFr, readAuditActionFr } from "./audit-action";

const SRC = path.resolve(__dirname, "../../../src");
const KEY = /^[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+$/;

function files(dir: string, out: string[] = []): string[] {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) {
      if (f.name !== "node_modules") files(p, out);
    } else if (p.endsWith(".js")) out.push(p);
  }
  return out;
}

/** Keys the server can write, with the file each was found in. */
function actionsInSource(): Map<string, string> {
  const found = new Map<string, string>();
  const add = (key: string, file: string) => {
    if (KEY.test(key) && !found.has(key)) found.set(key, path.relative(SRC, file).replace(/\\/g, "/"));
  };
  for (const file of files(SRC)) {
    const text = fs.readFileSync(file, "utf8");
    if (file.endsWith(".events.js")) {
      for (const m of text.matchAll(/:\s*"([^"]+)"/g)) add(m[1], file);
    }
    for (const m of text.matchAll(/\baction\s*:\s*["']([^"']+)["']/g)) add(m[1], file);
  }
  return found;
}

/**
 * The actions whose first or last word is only known when the server runs, with
 * the record each is filed under. `auditLines` gives them back with a "*";
 * PATTERNS below says which of these lines stand for each, so a new one that
 * nobody spelled out here fails the test.
 */
const each = (prefixes: string[], verbs: string[], ref?: string): Array<[string, string]> =>
  prefixes.flatMap((p) => verbs.map((v) => [`${p}.${v}`, ref ?? p] as [string, string]));

const PARTY_PARTS = ["client", "supplier"].flatMap((k) =>
  ["contact", "address", "bank_account", "document", "beneficial_owner"].map((t) => `${k}_${t}`),
);
const ENTITY_PARTS = ["person", "contact", "address", "registration", "establishment", "document", "tax_registration"].map(
  (t) => `entity_${t}`,
);
const NESTED = [...PARTY_PARTS, "party_registration", ...ENTITY_PARTS];

const TEMPLATES: Array<[string, string]> = [
  // master/_shared/nested.js, registry.js and the Trash
  ...each(NESTED, ["created", "updated", "deleted"]),
  ...each(NESTED.filter((n) => /(document|registration|bank_account)$/.test(n)), ["verified", "unverified"]),
  ...each(["client_document", "supplier_document", "entity_document", "treasury_account_document", "employee_document"], ["trashed", "restored"]),
  ...each(["milestone_owner", "client_type", "supplier_type", "party_document_type"], ["created", "updated", "deleted"]),
  // clients and suppliers
  ...each(["client", "supplier"], ["bank_revealed", "compliance_override", "blocked", "unblocked", "verified", "cloned_from_origin", "merged"]),
  ...each(["client", "supplier"], ["change_requested", "change_approved", "change_rejected"], "party_change"),
  ["client.converted_from_supplier", "client"],
  ["supplier.converted_from_client", "supplier"],
  // the two papers of an operations file
  ...each(["transit_order", "delivery_note"], ["submitted", "approval_withdrawn", "approved", "approval_rejected", "sent", "mail_failed", "corrected"]),
  // the papers of what has already happened (fact-papers.js), sent by hand
  ...["payment_receipt", "proforma_advance", "goods_received", "grn", "cycle_count_sheet", "trip_sheet", "work_order"].flatMap((p) => each([p], ["submitted"])),
  // the letters a company writes to a bank or to a late client (company-letter.js)
  ...each(["bank_authorisation", "dunning_letter"], ["submitted", "issued", "rejected"]),
  // a status, spelled as the action's last word
  ...each(["quotation"], ["sent", "accepted", "rejected", "expired", "converted"]),
  ...each(["cash_request"], ["draft", "submitted", "validated", "approved", "rejected", "partially_disbursed", "disbursed", "justified", "closed", "closed_short"]),
  ...each(["costing"], ["submitted_for_approval", "approved_locked", "rejected", "unlock_requested", "unlocked", "unlock_denied"]),
  ...each(["purchase_order"], ["issued_locked", "approved_locked", "rejected", "received", "partial", "paid", "cancelled", "closed", "unlock_requested", "unlocked", "unlock_denied"]),
  ...each(["purchase_request"], ["submitted", "approved", "rejected", "ordered"]),
  ...each(["client_request"], ["accepted", "rejected", "cancelled"]),
  ...each(["contact_enquiry"], ["read", "responded", "closed", "reopened"]),
  ...each(["entity.status"], ["draft", "pending_review", "active", "suspended", "deactivated", "archived"], "corporate_entity"),
  ...each(["dossier.status"], ["open", "in_progress", "on_hold", "completed", "cancelled"], "dossier"),
  ...each(["app_user.status"], ["active", "suspended", "locked"], "app_user"),
  ...each(["approval"], ["approved", "validated", "rejected", "skipped"], "costing"),
  // site_settings.service.js, one factory for the three lists
  ...["partner", "credential", "leader"].flatMap((n) =>
    ["created", "updated", "deleted"].map((v) => [`site.${n}_${v}`, `site_${n}`] as [string, string]),
  ),
  // The AI orchestrator writes `ai.action.<action key>` when a person
  // confirms an action the assistant proposed.
  ["ai.action.create_invoice", "ai_action"],
];

/** Where the server builds an action from a word it holds, and that TEMPLATES spells out. */
const PATTERNS = new Set([
  "commercial/quotation/quotation.service.js",
  "costing/cash_request/cash_request.service.js",
  "costing/costing/costing.service.js",
  "vault/document_signature/fact-papers.js",
  "master/_shared/actions.js",
  "master/_shared/change-request.service.js",
  "master/_shared/nested.js",
  "master/_shared/registry.js",
  "master/compliance/compliance.service.js",
  "master/corporate_entity/corporate_entity.service.js",
  "master/party-lifecycle.service.js",
  "master/party_merge/party_merge.service.js",
  "operations/_shared/paper-approval.js",
  "operations/_shared/paper-correct.js",
  "operations/_shared/paper-send.js",
  "operations/milestone/milestone.service.js",
  "operations/operations_file/operations_file.service.js",
  "portal/portal_client.service.js",
  "procurement/purchase_order/purchase_order.service.js",
  "procurement/purchase_request/purchase_request.service.js",
  "sales/inbound_intake/inbound_intake.service.js",
  "security/app_user/app_user.service.js",
  "site/site_settings/site_settings.service.js",
  "services/documents/company-letter.js",
  "services/workflow/executor.js",
  // The shared record kit: read at each `makeService(…)` that uses it.
  "shared/crud/resource.js",
]);

/**
 * Where a record's new state is written as the action, and where that record
 * lists its states: the text between `from` and the next "}" or "]". TEMPLATES
 * is typed by hand, and "cash_request.draft" was missing from it (26/12/2026).
 */
const STATE_ACTIONS: { prefix: string; rules: string; from: string }[] = [
  { prefix: "quotation", rules: "modules/commercial/quotation/quotation.rules.js", from: "const NEXT = {" },
  { prefix: "cash_request", rules: "modules/costing/cash_request/cash_request.rules.js", from: "const NEXT = {" },
  { prefix: "costing", rules: "modules/costing/costing/costing.service.js", from: "const flow = {" },
  { prefix: "dossier.status", rules: "modules/operations/operations_file/operations_file.rules.js", from: "const ALLOWED = {" },
  { prefix: "purchase_order", rules: "modules/procurement/purchase_order/purchase_order.rules.js", from: "const NEXT = {" },
  { prefix: "purchase_request", rules: "modules/procurement/purchase_request/purchase_request.rules.js", from: "const NEXT = {" },
  { prefix: "contact_enquiry", rules: "modules/sales/inbound_intake/inbound_intake.rules.js", from: "const STATUSES = [" },
  { prefix: "client_request", rules: "modules/portal/portal_client.service.js", from: "const next = { ACCEPT:" },
  { prefix: "entity.status", rules: "../packages/shared/schemas/entity-common.js", from: "const LIFECYCLE_STATES = [" },
  { prefix: "app_user.status", rules: "modules/security/app_user/app_user.service.js", from: "async function setStatus(client, { id, status, actor = {} }) {\n  if (![" },
];

/** A record is created in these, and never moved to them. */
const FIRST_STATES = new Set(["quotation.draft", "purchase_order.draft", "purchase_request.draft", "contact_enquiry.new", "dossier.status.draft"]);

function stateActions(): string[] {
  return STATE_ACTIONS.flatMap(({ prefix, rules, from }) => {
    const text = fs.readFileSync(path.join(SRC, rules), "utf8").replace(/\r\n/g, "\n");
    const at = text.indexOf(from);
    if (at < 0) throw new Error(`${rules} no longer lists its states after "${from}"`);
    const block = text.slice(at, from.endsWith("[") ? text.indexOf("]", at) : text.indexOf("}", at)).replace(/\/\/.*$/gm, "");
    const states = [...block.matchAll(/"([A-Z][A-Z_]+)"|^ {2}([A-Z][A-Z_]+):/gm)].map((m) => m[1] ?? m[2]);
    return [...new Set(states)].map((s) => `${prefix}.${s.toLowerCase()}`).filter((a) => !FIRST_STATES.has(a));
  });
}

const fallsBackEn = (s: string) => /^Did\b/.test(s);

describe("every Audit Log action reads as a sentence", () => {
  const source = actionsInSource();
  const written = auditLines(SRC);
  const spelledOut = new Map(TEMPLATES);
  // Every action with every record it is filed under. An event nobody audits is read by its name alone.
  const rows = new Map<string, { action: string; entity_ref: string | null; file: string }>();
  const put = (action: string, ref: string | null, file: string) =>
    rows.set(`${action}@${ref ?? ""}`, { action, entity_ref: ref ? `${ref}:1` : null, file });
  for (const l of written) if (!l.action.includes("*")) put(l.action, l.ref === "*" ? null : l.ref, l.file);
  for (const [action, ref] of TEMPLATES) put(action, ref, "template");
  for (const [action, file] of source) if (![...rows.values()].some((r) => r.action === action)) put(action, null, file);
  // A signature is filed under the paper that is signed: a title must not name that paper.
  for (const action of new Set(written.map((l) => l.action)))
    if (action.startsWith("document_signature.")) put(action, "quotation", "the paper");
  const all = [...rows.values()];

  it("finds the server's actions (the scan itself still works)", () => {
    expect(source.size).toBeGreaterThan(300);
    expect(source.has("mailbox.disconnected")).toBe(true);
  });

  it("knows every place where an action is put together from a word", () => {
    const unknown = written
      .filter((l) => l.action.includes("*") && ![...PATTERNS].some((p) => l.file.endsWith(p)))
      .map((l) => `${l.action} (${l.file})`);
    expect(unknown, `Spell these out in TEMPLATES:\n${unknown.join("\n")}`).toEqual([]);
    expect(spelledOut.size).toBeGreaterThan(100);
  });

  it("spells out every state a record can be moved to", () => {
    const states = stateActions();
    expect(states).toEqual(expect.arrayContaining(["cash_request.draft", "purchase_order.issued_locked", "app_user.status.suspended"]));
    const missing = states.filter((a) => !spelledOut.has(a));
    expect(missing, `Add these to TEMPLATES:\n${missing.join("\n")}`).toEqual([]);
  });

  // "Locked an issued on a purchase order", "Completed a status".
  it("never reads a state as the thing that was changed", () => {
    const states = stateActions();
    const words = new Set([...states.flatMap((a) => a.split(".").pop()!.split("_")), "status"]);
    words.delete("unlock"); // a thing somebody asks for: "Requested the unlock of a purchase order"
    const bad = states
      .map((action) => [action, auditActionEn({ action, entity_ref: `${spelledOut.get(action)}:1` })] as const)
      .filter(([, en]) => [...en.matchAll(/\b(?:an?|the) ([a-z]+)/g)].some((m) => words.has(m[1])))
      .map((row) => row.join(" -> "));
    expect(bad, bad.join("\n")).toEqual([]);
  });

  it("in English", () => {
    const bad = all
      .map((r) => [r, auditActionEn(r)] as const)
      .filter(([, text]) => fallsBackEn(text))
      .map(([r, text]) => `${r.action} on ${r.entity_ref} (${r.file}) -> ${text}`);
    expect(bad, bad.join("\n")).toEqual([]);
  });

  it("has a French name for everything an action is about", () => {
    const bad = all
      .map((r) => [r, readAuditActionFr(r)] as const)
      .filter(([, said]) => !said.named)
      .map(([r, said]) => `${r.action} on ${r.entity_ref} (${r.file}) -> ${said.text}`);
    expect(bad, `Give these a line in SPECIALS_FR, NOUN_FR or OBJECT_FR (lib/audit-action.ts):\n${bad.join("\n")}`).toEqual([]);
  });

  it("never says only « Création », and never « d'un » with nothing after", () => {
    const bad = all
      .map((r) => [r.action, auditActionFr(r)] as const)
      .filter(([a, text]) => !/^(auth|app_user|attendance)\./.test(a) && !/\s/.test(text));
    expect(bad).toEqual([]);
  });

  it("names the part that was acted on, never the whole record", () => {
    const employee = (action: string) => auditActionFr({ action, entity_ref: "employee:1" });
    expect(employee("employee.documents_request_cancelled")).toBe("Annulation d'une demande de documents à un employé");
    expect(employee("employee.documents_link_created")).toBe("Création d'un lien de dépôt de documents pour un employé");
    expect(employee("leave.adjusted")).toBe("Ajustement d'un solde de congés");
    const entity = (action: string) => auditActionFr({ action, entity_ref: "corporate_entity:1" });
    expect(entity("tax_obligation.assigned")).toBe("Affectation d'une déclaration obligatoire");
    expect(entity("working_calendar.reset")).toBe("Réinitialisation du calendrier de travail");
    // A part nobody named yet: the record changed, which is all that is known.
    expect(employee("employee.something_new_deleted")).toBe("Modification d'un employé");
  });

  it("says a signature and a credit note under their own name, in both languages", () => {
    const signed = { action: "document_signature.voided", entity_ref: "quotation:1" };
    expect(auditActionFr(signed)).toBe("Annulation d'une demande de signature");
    expect(auditActionEn(signed)).toBe("Voided a signature request");
    const credit = { action: "credit_note.posted", entity_ref: "invoice:1" };
    expect(auditActionFr(credit)).toBe("Comptabilisation d'un avoir");
    expect(auditActionEn(credit)).toBe("Posted a credit note");
    const cut = { action: "session.killed", entity_ref: "app_user:1" };
    expect(auditActionFr(cut)).toBe("Fermeture des sessions d'un utilisateur");
    expect(auditActionEn(cut)).toBe("Ended a user's sessions");
    expect(auditActionFr({ ...cut, entity_ref: "session:1" })).toBe("Fermeture d'une session");
  });

  it("reads the mailbox row from LIVE as a sentence", () => {
    const row = { action: "mailbox.disconnected", entity_ref: "email_connection:1" };
    expect(auditActionEn(row)).toBe("Disconnected a mailbox");
    expect(auditActionFr(row)).toBe("Déconnexion d'une boîte aux lettres");
  });

  it("keeps the object of an \"<object>_<verb>\" action in French", () => {
    expect(auditActionFr({ action: "task.watcher_added" })).toBe("Ajout d'un observateur à une tâche");
    expect(auditActionEn({ action: "task.watcher_added" })).toBe("Added a watcher to a task");
  });

  // Every title of this shape said "on": "Removed a member on a channel".
  it("adds to, removes from, and says \"on\" only where it is right", () => {
    const bad = all
      .map((r) => [r.action, auditActionEn(r)] as const)
      .filter(([, en]) =>
        /^(?:Added|Attached|Linked|Uploaded|Appended|Imported|Inserted|Removed|Deleted|Received|Trashed) (?:an?|the) .* on (?:an?|the) |^\S+ an? (?:media (?!file)|feedback )|^\S+ (?:the )?\S+s on an? /.test(en),
      )
      .map((row) => row.join(" -> "));
    expect(bad, bad.join("\n")).toEqual([]);

    const en = (action: string, entity_ref: string | null = null) => auditActionEn({ action, entity_ref });
    expect(en("comms.member_removed", "comms_group:1")).toBe("Removed a member from a channel");
    expect(en("candidate.note_added")).toBe("Added a note to a candidate");
    expect(en("quotation.sections_drafted")).toBe("Drafted the sections of a quotation");
    expect(en("site.page_updated")).toBe("Updated a page on the website");
    expect(en("site.page_deleted")).toBe("Deleted a page from the website");
    expect(en("task.blockage_raised")).toBe("Raised a blockage on a task");
  });

  it("ajoute à, retire de, and says « sur » only where it is right", () => {
    const bad = all
      .map((r) => [r.action, auditActionFr(r)] as const)
      .filter(([, fr]) => !fr.endsWith("une note sur un candidat")) // about them, not given to them
      .filter(([, fr]) => /^(?:Ajout|Retrait|Suppression) d.* sur une? |(?:^| )(?:à les?|de les?|de une?) |^Suppression d'un (?:membre (?!de la direction)|participant|observateur|signataire) /.test(fr))
      .map((row) => row.join(" -> "));
    expect(bad, bad.join("\n")).toEqual([]);

    const fr = (action: string, entity_ref: string | null = null) => auditActionFr({ action, entity_ref });
    expect(fr("training.attendee_added")).toBe("Ajout d'un participant à une formation");
    expect(fr("training.attendee_removed")).toBe("Retrait d'un participant d'une formation");
    expect(fr("quote_request.attachment_removed")).toBe("Suppression d'une pièce jointe d'une demande de devis");
    expect(fr("dossier.draft_saved")).toBe("Enregistrement du brouillon d'un dossier");
    expect(fr("task.blockage_raised")).toBe("Signalement d'un blocage sur une tâche");
  });

  // "Created a channel on a channel": the part, then the record it was read from.
  it("does not name the same record twice", () => {
    const bad = all
      .flatMap((r) => [auditActionEn(r), auditActionFr(r)].map((said) => `${r.action} on ${r.entity_ref} -> ${said}`))
      .filter((said) => /\b(?:an?|the) ([a-z ]+) (?:on|of|to|from|for|in) (?:an?|the) \1$|\bd'une? (.+) (?:sur |à |dans |pour |d')une? \2$/.test(said));
    expect(bad, bad.join("\n")).toEqual([]);
  });

  // White-label: a tenant's own log names people, never the product as somebody who acted.
  it("never names Praxis as the one who acted", () => {
    const bad = all.flatMap((r) => [auditActionEn(r), auditActionFr(r)]).filter((said) => /^Praxis (?!AI)|\bpar Praxis\b/.test(said));
    expect(bad).toEqual([]);
  });

  it("uses the word of the button that was pressed", () => {
    const en = (action: string) => auditActionEn({ action });
    expect(en("client.application_rejected")).toBe("Declined an account opening application");
    expect(en("client.application_returned")).toBe("Sent back an account opening application for correction");
    expect(en("delivery_note.approval_rejected")).toBe("Rejected a delivery note");
    expect(en("costing.unlock_denied")).toBe("Refused to unlock a costing");
    expect(en("purchase_order.unlock_denied")).toBe("Denied the unlock of a purchase order");
    expect(en("payroll.advance_request_cancelled")).toBe("Withdrew a salary advance request");
    expect(en("candidate.access_revoked")).toBe("Ended access to a candidate's file");
  });

  it("says what happened to the paper, not to the record it is filed under", () => {
    const said = (action: string, entity_ref: string) => [auditActionEn({ action, entity_ref }), auditActionFr({ action, entity_ref })];
    expect(said("invoice_bundle.withdrawn", "final_invoice:1")).toEqual([
      "Stopped sharing an invoice's supporting documents",
      "Retrait des pièces justificatives d'une facture du portail",
    ]);
    expect(said("document_signature.amended", "quotation:1")).toEqual(["A document changed while it was being signed", "Document modifié pendant sa signature"]);
    expect(said("comms.call_closed", "comms_call:1")).toEqual(["A call did not go through", "Appel non abouti"]);
    expect(said("cash_request.draft", "cash_request:1")).toEqual(["Sent a payment request back to draft", "Remise en brouillon d'une demande de décaissement"]);
  });

  it("reads a state the system records without \"You\"", () => {
    expect(auditActionEn({ action: "document_vault.expiring" })).toBe("A document is about to expire");
    expect(auditActionEn({ action: "milestone.overdue" })).toBe("A milestone is overdue");
  });

  it("reads \"<field>_set\" as setting that field", () => {
    expect(auditActionEn({ action: "client.account_manager_set" })).toBe("Set a client's account manager");
  });

  it("places the object inside a verb that needs it", () => {
    expect(auditActionEn({ action: "client_document.trashed" })).toBe("Moved a client document to the Trash");
    expect(auditActionEn({ action: "quote_request.won" })).toBe("Marked a quote request as won");
  });
});
