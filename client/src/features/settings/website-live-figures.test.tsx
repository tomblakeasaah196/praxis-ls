import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";

/**
 * The page card's Live Figure list names each figure in words. It printed the
 * server's metric keys ("dossiers.volume_cbm_total") until filming the Settings
 * & Admin video showed them on the Home card (doc/TRAINING_VIDEOS.md §7).
 */
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => () => true };
});

import { FiguresBand } from "./website-card-parts";
import { LIVE_FIGURE_LABEL, liveFigureLabel } from "./website-registry";

const METRICS = [
  "dossiers.volume_cbm_total",
  "dossiers.completed_count",
  "clients.served_count",
  "operations.avg_clearance_hours",
  "dossiers.tonnage_total",
  "coverage.countries_count",
  "company.years_active",
  "services.published_count",
].map((key) => ({ key, unit: null }));

describe("Live Figure", () => {
  it("names every figure the server offers, and never shows its key", () => {
    render(
      <FiguresBand
        value={[{ label: { en: "Files completed", fr: "" }, sublabel: { en: "", fr: "" }, metric_key: "dossiers.completed_count", value: "0", unit: "" } as never]}
        onChange={() => {}}
        metrics={METRICS}
      />,
    );
    const list = screen.getByRole("combobox", { name: "Live Figure" });
    const options = within(list).getAllByRole("option").map((o) => o.textContent);
    expect(options).toContain("Files Completed");
    expect(options).toContain("Volume Handled (m³)");
    for (const o of options) expect(o).not.toMatch(/^[a-z_]+\.[a-z_]+$/);
  });

  it("has a name for each metric the server defines, and a plain fallback", () => {
    for (const { key } of METRICS) expect(LIVE_FIGURE_LABEL[key]).toBeTruthy();
    expect(liveFigureLabel("something.new")).toBe("Live Figure");
  });
});
