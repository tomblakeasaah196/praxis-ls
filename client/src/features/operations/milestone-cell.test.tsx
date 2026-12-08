/**
 * The Files list's Milestone column names the current stage in the reader's
 * language (live QA-3, 08/12/2026).
 *
 * `current_milestone` is the chain's French name and `current_milestone_en`
 * its English one; the column printed the French to an English reader
 * ("Déclaration en douane déposée") while the New Task dialog said the English.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";

import i18n from "@/lib/i18n";
import type { Dossier } from "@/lib/operations-api";
import { MilestoneCell } from "./components";

const ROW = {
  dossier_id: "d-1",
  ref: "SL3213P44RG55ZSM",
  milestone_total: 10,
  milestone_done: 6,
  current_milestone: "Déclaration en douane déposée",
  current_milestone_en: "Customs declaration filed",
} as unknown as Dossier;

afterEach(async () => {
  await i18n.changeLanguage("en");
});

describe("the Files list's Milestone column (QA-3)", () => {
  it("names the current stage in English for an English reader", async () => {
    await i18n.changeLanguage("en");
    render(<MilestoneCell row={ROW} />);
    expect(screen.getByText("Customs declaration filed")).toBeInTheDocument();
    expect(screen.queryByText("Déclaration en douane déposée")).toBeNull();
  });

  it("keeps the French name for a French reader", async () => {
    await i18n.changeLanguage("fr");
    render(<MilestoneCell row={ROW} />);
    expect(screen.getByText("Déclaration en douane déposée")).toBeInTheDocument();
  });

  it("falls back to the French name when the stage has no English one", async () => {
    await i18n.changeLanguage("en");
    render(<MilestoneCell row={{ ...ROW, current_milestone_en: null }} />);
    expect(screen.getByText("Déclaration en douane déposée")).toBeInTheDocument();
  });
});
