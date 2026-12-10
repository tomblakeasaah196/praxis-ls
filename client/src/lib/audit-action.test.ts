import { describe, expect, it } from "vitest";
import { auditAction, auditRecordNoun, auditWho } from "./audit-action";

const ID = "11111111-1111-4111-8111-111111111111";

describe("audit log actions (USR-12)", () => {
  it("reads as the predicate, never as 'You', in English", () => {
    expect(auditAction({ action: "auth.login_succeeded" }, "en")).toBe("Signed in");
    expect(auditAction({ action: "invoice.created", entity_ref: `invoice:${ID}` }, "en")).toBe(
      "Created an invoice",
    );
    expect(auditAction({ action: "app_user.password_set" }, "en")).toBe("Changed their password");
  });

  it("has its own French, in the nominal style a log reads in", () => {
    expect(auditAction({ action: "auth.login_succeeded" }, "fr")).toBe("Connexion");
    expect(auditAction({ action: "invoice.created", entity_ref: `invoice:${ID}` }, "fr")).toBe(
      "Création d'une facture",
    );
    expect(auditAction({ action: "vehicle.status_changed", entity_ref: `vehicle:${ID}` }, "fr")).toBe(
      "Modification d'un véhicule",
    );
  });

  it("never shows the raw key, even for an action neither table knows", () => {
    const en = auditAction({ action: "dossier.foo_bar_baz" }, "en");
    const fr = auditAction({ action: "dossier.foo_bar_baz" }, "fr");
    for (const s of [en, fr]) expect(s).not.toContain("dossier.foo");
    expect(fr).toBe("Opération sur un dossier (foo bar baz)");
  });

  it("names the kind of record when the server could not name the record", () => {
    expect(auditRecordNoun(`employee:${ID}`, "en")).toBe("Employee");
    expect(auditRecordNoun(`employee:${ID}`, "fr")).toBe("Employé");
    expect(auditRecordNoun("opaque", "en")).toBeNull();
  });

  it("calls a vault row a document, in the action and in the Record column", () => {
    expect(auditAction({ action: "document_vault.created", entity_ref: `document_vault:${ID}` }, "en")).toBe(
      "Created a document",
    );
    expect(auditAction({ action: "document_vault.created", entity_ref: `document_vault:${ID}` }, "fr")).toBe(
      "Création d'un document",
    );
    expect(auditRecordNoun(`document_vault:${ID}`, "en")).toBe("Document");
    expect(auditRecordNoun(`document_vault:${ID}`, "fr")).toBe("Document");
  });

  it("says System for a row no person made, and Someone only for an unnamed person", () => {
    expect(auditWho({ actor_user_id: null })).toBe("System");
    expect(auditWho({ actor_user_id: ID })).toBe("Someone");
    expect(auditWho({ actor_user_id: ID, actor_name: "Ada Mbeki" })).toBe("Ada Mbeki");
    expect(auditWho({ actor_user_id: null, actor_name_snapshot: "Ada Mbeki" })).toBe("Ada Mbeki");
  });
});
