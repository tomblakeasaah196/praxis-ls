import { afterEach, describe, expect, it } from "vitest";
import i18n from "./i18n";
import { auditAction, auditRecordName, auditRecordNoun, auditWho } from "./audit-action";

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
      "Changement de statut d'un véhicule",
    );
  });

  it("never shows the raw key, even for an action neither table knows", () => {
    const en = auditAction({ action: "dossier.foo_bar_baz" }, "en");
    const fr = auditAction({ action: "dossier.foo_bar_baz" }, "fr");
    for (const s of [en, fr]) expect(s).not.toContain("dossier.foo");
    expect(fr).toBe("Modification d'un dossier");
  });

  it("names the kind of record when the server could not name the record", () => {
    expect(auditRecordNoun(`employee:${ID}`, "en")).toBe("Employee");
    expect(auditRecordNoun(`employee:${ID}`, "fr")).toBe("Employé");
    expect(auditRecordNoun(`working_calendar:${ID}`, "fr")).toBe("Calendrier de travail");
    expect(auditRecordNoun(`auth:${ID}`, "fr")).toBe("Authentification");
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

describe("the record an audit row is about", () => {
  const change = { entity_ref: `party_change:${ID}`, entity_label: "Client · Société des Brasseries · Credit limit: None to 1,500,000" };
  const plain = (text: string | null) => (text ?? "").replace(/[\u00a0\u202f]/g, " ");
  afterEach(async () => {
    await i18n.changeLanguage("en");
  });

  it("says a change waiting for approval in the reader's language, as Approvals does", async () => {
    expect(auditRecordName(change, "en")).toBe(change.entity_label);
    await i18n.changeLanguage("fr");
    const kept = "Client · Société des Brasseries · Plafond de crédit : 1 500 000 XAF (avant : aucun)";
    expect(auditRecordName({ ...change, entity_label_fr: kept }, "fr")).toBe(kept);
    // One asked for before the server kept its French reads the same.
    expect(plain(auditRecordName(change, "fr"))).toBe(kept);
  });

  it("leaves a name as it was typed, even one the app has a word for", async () => {
    await i18n.changeLanguage("fr");
    expect(auditRecordName({ entity_ref: `client:${ID}`, entity_label: "Driver" }, "fr")).toBe("Driver");
    // A paper that has no number yet: the server names it in both languages.
    const note = { entity_ref: `delivery_note:${ID}`, entity_label: "Delivery note for F-1, 2 containers", entity_label_fr: "Bon de livraison pour F-1, 2 conteneurs" };
    expect([auditRecordName(note, "en"), auditRecordName(note, "fr")]).toEqual([note.entity_label, note.entity_label_fr]);
    expect(auditRecordName({ entity_ref: `employee:${ID}`, entity_label: null }, "fr")).toBe("Employé");
  });
});
