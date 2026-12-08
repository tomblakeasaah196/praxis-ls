/**
 * Step 3 of New Operations File says what containers were saved.
 *
 * Live QA, 08/12/2026 (OUT-5): after Save in the containers dialog the step
 * showed nothing, so the operator could not tell whether the boxes were on the
 * file. The owner's decision: a count by size first ("3 containers: 2 × 40'
 * High Cube, 1 × 20' Dry"), then each container number and seal underneath.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const getDossierContainers = vi.fn();

vi.mock("@/lib/operations-api", () => ({
  getDossierContainers: (...a: unknown[]) => getDossierContainers(...a),
}));
// The editor is pinned by its own tests; here it only has to report a save.
vi.mock("./container-editor", () => ({
  ContainerEditor: ({ onSaved, onClose }: { onSaved?: () => void; onClose: () => void }) => (
    <button
      type="button"
      onClick={() => {
        onSaved?.();
        onClose();
      }}
    >
      Fake save
    </button>
  ),
}));

import { WizardEquipment } from "./wizard-equipment";
import { containerHeadline } from "./container-headline";

const EMPTY = { enabled: true, mode: "PER_BOX", lines: [] };
const SAVED = {
  enabled: true,
  mode: "PER_BOX",
  lines: [
    {
      container_type_ref_id: "t-40hc",
      container_type_en: "40' High Cube",
      qty: 2,
      units: [
        { container_no: "MSKU1234565", seal_no: "SL-001" },
        { container_no: "MSKU7654321", seal_no: "SL-002" },
      ],
    },
    {
      container_type_ref_id: "t-20dv",
      container_type_en: "20' Dry",
      qty: 1,
      units: [{ container_no: "TGHU5550001", seal_no: null }],
    },
  ],
  summary: { lines: 2, boxes: 3, teu: 5, identified: 3 },
};

const renderIt = () =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <WizardEquipment dossierId="d-1" mode="PER_BOX" />
    </QueryClientProvider>,
  );

beforeEach(() => getDossierContainers.mockReset());

describe("containerHeadline", () => {
  it("counts by size, in the order the lines were entered", () => {
    expect(containerHeadline(SAVED as never)).toBe(
      "3 containers: 2 × 40' High Cube, 1 × 20' Dry",
    );
  });
  it("adds up two lines of the same size and says one container in the singular", () => {
    expect(
      containerHeadline({
        enabled: true,
        mode: "GROUPED",
        lines: [{ container_type_ref_id: "a", container_type_en: "20' Dry", qty: 1 }],
      } as never),
    ).toBe("1 container: 1 × 20' Dry");
  });
});

describe("Step 3 equipment", () => {
  it("shows the count by size and each number and seal after Save", async () => {
    const user = userEvent.setup();
    getDossierContainers.mockResolvedValueOnce(EMPTY).mockResolvedValue(SAVED);
    renderIt();

    await user.click(await screen.findByRole("button", { name: /containers/i }));
    await user.click(screen.getByRole("button", { name: "Fake save" }));

    expect(
      await screen.findByText("3 containers: 2 × 40' High Cube, 1 × 20' Dry"),
    ).toBeTruthy();
    expect(screen.getByText("MSKU1234565")).toBeTruthy();
    expect(screen.getByText(/SL-002/)).toBeTruthy();
    expect(screen.getByText("TGHU5550001")).toBeTruthy();
    // Saved once, the button edits what is there.
    expect(screen.getByRole("button", { name: "Edit Containers" })).toBeTruthy();
  });
});
