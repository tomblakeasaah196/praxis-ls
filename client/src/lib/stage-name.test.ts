/**
 * A file stage's name in the reader's language (live QA 08/12/2026, OUT-3).
 *
 * `milestone_instance.label` is French and `label_en` English. The Control
 * Tower, a client's 360, a service type's recent files and Q-Tickets printed
 * the French alone in the English app.
 */
import { afterEach, describe, expect, it } from "vitest";
import i18n from "i18next";
import "@/lib/i18n";
import { stageLabel } from "./stage-name";
import { toLiveShipment } from "@/features/dashboard/model";

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("stageLabel", () => {
  it("gives an English reader the English name", async () => {
    await i18n.changeLanguage("en");
    expect(stageLabel("Déclaration en douane déposée", "Customs declaration filed")).toBe(
      "Customs declaration filed",
    );
  });
  it("gives a French reader the French name", async () => {
    await i18n.changeLanguage("fr");
    expect(stageLabel("Déclaration en douane déposée", "Customs declaration filed")).toBe(
      "Déclaration en douane déposée",
    );
  });
  it("falls back to the other when a tenant's own stage has one name only", async () => {
    await i18n.changeLanguage("en");
    expect(stageLabel("Étape maison", null)).toBe("Étape maison");
    expect(stageLabel(null, undefined)).toBe("");
  });
});

describe("Control Tower row", () => {
  it("shows the stage in English for an English reader", async () => {
    await i18n.changeLanguage("en");
    const row = toLiveShipment({
      dossier_id: "d1",
      ref: "SL-1",
      status: "IN_PROGRESS",
      current_milestone: "Déclaration en douane déposée",
      current_milestone_en: "Customs declaration filed",
    });
    expect(row.stage).toBe("Customs declaration filed");
  });
});
