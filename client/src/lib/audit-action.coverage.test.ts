/**
 * Every action the server can write to the Audit Log reads as a sentence, in
 * English and in French (lead check of 10/12/2026: "Did disconnected on a
 * mailbox" on LIVE).
 *
 * The list is read from the backend source, not typed here, so a new action
 * added to a `*.events.js` file or written straight into an `audit()` call is
 * checked the day it lands:
 *
 *   - every dotted string value in `src/**\/*.events.js`;
 *   - every dotted string literal given as `action:` anywhere in `src`;
 *   - the template actions, expanded below by hand (their variable part is a
 *     record kind or one of a few known verbs).
 *
 * "Falls back" means the last resort of the humaniser: English "Did <word>",
 * French "Opération (<word>)". Those are never wrong, but they read like a
 * debug log, which is what this test exists to stop.
 */
import { describe, it, expect } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { auditActionEn, auditActionFr } from "./audit-action";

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

/** The template actions, with their variable part filled in as the code fills it. */
const TEMPLATES = [
  "client.compliance_override",
  "client.blocked",
  "client.unblocked",
  "client.verified",
  "client.converted_from_supplier",
  "supplier.converted_from_client",
  "client.cloned_from_origin",
  "client.merged",
  "client.bank_revealed",
  "client.change_requested",
  "client.change_approved",
  "client.change_rejected",
  "client_document.verified",
  "client_document.unverified",
  "client_document.created",
  "client_document.updated",
  "client_document.deleted",
  "client_document.trashed",
  "client_document.restored",
  "client_request.accepted",
  "client_request.rejected",
  "client_request.cancelled",
  "mail.sla_policy.created",
  "mail.sla_policy.updated",
  "appraisal_review.acknowledged",
  "appraisal_review.disputed",
  // The approval engine writes `approval.<decision>` for every decision
  // (Control audit A-07, 15/12/2026).
  "approval.approved",
  "approval.validated",
  "approval.rejected",
  "approval.skipped",
  // The AI orchestrator writes `ai.action.<action key>` when a person
  // confirms an action the assistant proposed.
  "ai.action.create_invoice",
];

const fallsBackEn = (s: string) => /^Did\b/.test(s);
const fallsBackFr = (s: string) => /^Opération\b/.test(s);

describe("every Audit Log action reads as a sentence", () => {
  const source = actionsInSource();
  const all = [...new Set([...source.keys(), ...TEMPLATES])];

  it("finds the server's actions (the scan itself still works)", () => {
    expect(source.size).toBeGreaterThan(300);
    expect(source.has("mailbox.disconnected")).toBe(true);
  });

  it("in English", () => {
    const bad = all
      .map((action) => [action, auditActionEn({ action })] as const)
      .filter(([, text]) => fallsBackEn(text))
      .map(([action, text]) => `${action}  (${source.get(action) ?? "template"}) -> ${text}`);
    expect(bad, bad.join("\n")).toEqual([]);
  });

  it("in French", () => {
    const bad = all
      .map((action) => [action, auditActionFr({ action })] as const)
      .filter(([, text]) => fallsBackFr(text))
      .map(([action, text]) => `${action}  (${source.get(action) ?? "template"}) -> ${text}`);
    expect(bad, bad.join("\n")).toEqual([]);
  });

  it("reads the mailbox row from LIVE as a sentence", () => {
    const row = { action: "mailbox.disconnected", entity_ref: "email_connection:1" };
    expect(auditActionEn(row)).toBe("Disconnected a mailbox");
    expect(auditActionFr(row)).toBe("Déconnexion d'une boîte aux lettres");
  });

  it("keeps the object of an \"<object>_<verb>\" action in French", () => {
    expect(auditActionFr({ action: "task.watcher_added" })).toBe("Ajout d'un observateur sur une tâche");
    expect(auditActionEn({ action: "task.watcher_added" })).toBe("Added a watcher on a task");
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
