/**
 * The one operations-file picker (13930).
 *
 * ── WHAT IS WORTH ASSERTING HERE ───────────────────────────────────────────
 *
 * Not that a combobox opens — Radix's job. The three things that are THIS
 * component's contract, each of which was a real defect before it existed:
 *
 *   · it never renders a raw uuid. The screens it replaces looked an id up in
 *     a list clamped to fifty files and printed `dossier_id.slice(0, 8)` when
 *     it missed;
 *   · it names its own value from an id alone, so no call site threads a
 *     reference that can fall out of step with the record;
 *   · an id it cannot resolve is a SENTENCE, not an empty control. A deleted
 *     file, or one this reader may not see, must not look like "nothing was
 *     ever chosen" — that reads as a bug in the form and invites the user to
 *     re-pick something that is already correct.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fixtures, apiClientMock } from "@/test/screen-harness";
import { OperationsFilePicker } from "./file-picker";
import { Dialog } from "@/components/ui/dialog";

vi.mock("@/lib/api-client", async () => apiClientMock());

const FILE = {
  dossier_id: "11111111-1111-1111-1111-111111111111",
  ref: "SL-7Z3K9QW2M4XB-SM",
  client_name: "Brasseries du Cameroun",
  title: "Export of Beer",
  bl_mawb: "MAEU123456",
  service_name_en: "Sea Freight Export",
  created_at: "2026-07-27T00:00:00.000Z",
};

function renderPicker(props: Partial<React.ComponentProps<typeof OperationsFilePicker>> = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onSelect = vi.fn();
  render(
    <QueryClientProvider client={qc}>
      <OperationsFilePicker onSelect={onSelect} {...props} />
    </QueryClientProvider>,
  );
  return { onSelect };
}

beforeEach(() => {
  fixtures.current = { routes: { "/operations": [FILE] } };
});

describe("OperationsFilePicker — choosing a file", () => {
  it("is a combobox, not a select, so the whole tenant is reachable", () => {
    renderPicker();
    expect(screen.getByRole("combobox")).toBeInTheDocument();
  });

  it("hands back the id when a row is chosen", async () => {
    const user = userEvent.setup();
    const { onSelect } = renderPicker();
    await user.click(screen.getByRole("combobox"));
    const option = await screen.findByRole("option", { name: /SL-7Z3K9QW2M4XB-SM/ });
    await user.click(option);
    await waitFor(() => expect(onSelect).toHaveBeenCalled());
    expect(onSelect.mock.calls[0][0]).toMatchObject({
      dossier_id: FILE.dossier_id,
      ref: FILE.ref,
    });
  });

  /*
   * In a browser the press that focuses the field reaches the list the moment
   * it opens. The list took it for a press outside itself and closed, so a
   * click showed nothing until somebody typed.
   */
  it("keeps the list a click opened, when the focus and the press land on its own field", async () => {
    const user = userEvent.setup();
    renderPicker();
    const field = screen.getByRole("combobox");
    await user.click(field);
    await screen.findByRole("option", { name: /SL-7Z3K9QW2M4XB-SM/ });
    fireEvent.focusIn(field);
    fireEvent.pointerDown(field);
    expect(field).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("option", { name: /SL-7Z3K9QW2M4XB-SM/ })).toBeInTheDocument();
  });

  it("opens again on a press after Escape, when the field still has the focus", async () => {
    const user = userEvent.setup();
    renderPicker();
    const field = screen.getByRole("combobox");
    await user.click(field);
    await screen.findByRole("option", { name: /SL-7Z3K9QW2M4XB-SM/ });
    await user.keyboard("{Escape}");
    expect(field).toHaveAttribute("aria-expanded", "false");
    await user.click(field);
    expect(await screen.findByRole("option", { name: /SL-7Z3K9QW2M4XB-SM/ })).toBeInTheDocument();
  });

  it("keeps its place in a row of filters as the list opens: the count is heard, the hint and the error are read", async () => {
    renderPicker({ hint: "Sets the service type.", error: "Choose a file." });
    const box = screen.getByRole("combobox");
    expect(box).toHaveAccessibleDescription("Sets the service type. Choose a file.");
    const count = screen.getByRole("status");
    expect(count).toHaveTextContent("");
    await userEvent.click(box);
    await screen.findByRole("option");
    expect(count).toHaveTextContent("1 operations file");
    expect(count).toHaveClass("sr-only");
    expect(screen.getByText("Sets the service type.")).toBeVisible();
  });

  it("shows the client beside the reference, because a reference alone is not recognisable", async () => {
    const user = userEvent.setup();
    renderPicker();
    await user.click(screen.getByRole("combobox"));
    expect(await screen.findByText(/Brasseries du Cameroun/)).toBeInTheDocument();
  });

  // It read "15 files: keep typing to narrow", which said nothing of how many
  // more and gave no way to see them (owner, 30/12/2026).
  it("says when there are more than it shows, and brings them", async () => {
    const page = Array.from({ length: 51 }, (_, i) => ({
      ...FILE,
      dossier_id: `11111111-1111-1111-1111-1111111111${String(i).padStart(2, "0")}`,
      ref: `SL-PAGE-${i}`,
    }));
    fixtures.current = { routes: { "/operations": (path: string) => page.slice(Number(new URLSearchParams(path.split("?")[1]).get("offset") ?? 0)) } };
    const user = userEvent.setup();
    renderPicker();
    await user.click(screen.getByRole("combobox"));
    expect(await screen.findByText("50 operations files, and there are more")).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: /SL-PAGE-50/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Load More" }));
    expect(await screen.findByRole("option", { name: /SL-PAGE-50/ })).toBeInTheDocument();
    expect(screen.getByText("51 operations files")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load More" })).toBeNull();
  });
});

describe("OperationsFilePicker — naming a value it was given", () => {
  it("resolves an id to its reference, so a caller passes no label", async () => {
    renderPicker({ value: FILE.dossier_id });
    expect(await screen.findByText(FILE.ref)).toBeInTheDocument();
    // The thing the clamped lists did instead.
    expect(screen.queryByText(/^11111111/)).not.toBeInTheDocument();
  });

  it("names a file just picked, and one from a list of its own, without asking Operations (CST-20)", async () => {
    // Somebody who works on the file and may not open Operations.
    const { ApiError } = await import("@/lib/api-client");
    const refused = () => { throw new ApiError("FORBIDDEN", "Not yours to open", 403); };
    fixtures.current = { routes: { "/operations": refused, "/payment-requests/mine/files": [FILE] } };
    function Form({ start }: { start: string | null }) {
      const [value, setValue] = React.useState<string | null>(start);
      return <OperationsFilePicker path="/payment-requests/mine/files" value={value} onSelect={(f) => setValue(f.dossier_id)} onClear={() => setValue(null)} />;
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    // A draft brought back: only its id is known.
    render(<QueryClientProvider client={qc}><Form start={FILE.dossier_id} /></QueryClientProvider>);
    expect(await screen.findByText("SL-7Z3K9QW2M4XB-SM")).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Change" }));
    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: /SL-7Z3K9QW2M4XB-SM/ }));
    expect(screen.getByText("SL-7Z3K9QW2M4XB-SM")).toBeInTheDocument();
    expect(screen.queryByText("A file you cannot view")).not.toBeInTheDocument();
  });

  it("shows the B/L and the goods beside the client", async () => {
    fixtures.current = { routes: { "/operations": [{ ...FILE, commodity_desc: "Bottled beer, 40 pallets" }] } };
    renderPicker();
    await userEvent.setup().click(screen.getByRole("combobox"));
    const row = await screen.findByRole("option", { name: /SL-7Z3K9QW2M4XB-SM/ });
    expect(row).toHaveTextContent("Export of Beer · Bottled beer, 40 pallets");
    expect(row).toHaveTextContent("MAEU123456");
  });

  it("says so when an id resolves to nothing, rather than looking empty", async () => {
    fixtures.current = { routes: { "/operations": [] } };
    renderPicker({ value: "99999999-9999-9999-9999-999999999999" });
    expect(await screen.findByText(/cannot view/i)).toBeInTheDocument();
  });

  it("offers a way out only when the caller can take one", async () => {
    const onClear = vi.fn();
    renderPicker({ value: FILE.dossier_id, onClear });
    const change = await screen.findByRole("button", { name: /change/i });
    await userEvent.setup().click(change);
    expect(onClear).toHaveBeenCalled();
  });

  it("renders no Change button on a required field with no way out", async () => {
    renderPicker({ value: FILE.dossier_id });
    await screen.findByText(FILE.ref);
    expect(screen.queryByRole("button", { name: /change/i })).not.toBeInTheDocument();
  });
});

/*
 * Owner report, 08/12/2026: inside a dialog the list could not be scrolled
 * with the mouse wheel. The panel is portaled outside the dialog's content,
 * where a modal Dialog's scroll lock cancels every wheel; the list now replays
 * a cancelled wheel itself.
 */
describe("OperationsFilePicker in a Dialog", () => {
  it("still scrolls its list with the wheel", async () => {
    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Dialog open onClose={() => {}} title="New Invoice">
          <OperationsFilePicker onSelect={vi.fn()} />
        </Dialog>
      </QueryClientProvider>,
    );
    await user.click(screen.getByRole("combobox"));
    const option = await screen.findByRole("option", { name: /SL-7Z3K9QW2M4XB-SM/ });
    const list = screen.getByRole("listbox");
    expect(screen.getByRole("dialog", { name: "New Invoice" }).contains(list)).toBe(false);
    let top = 0;
    // The box around the list scrolls: it holds Load More as well.
    Object.defineProperty(list.parentElement, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        top = v;
      },
    });
    const wheel = new WheelEvent("wheel", { deltaY: 40, bubbles: true, cancelable: true });
    option.dispatchEvent(wheel);
    expect(wheel.defaultPrevented).toBe(true);
    await waitFor(() => expect(top).toBe(40));
  });
});
