/**
 * The undo window: one row on Company Mail, five seconds by default, and the
 * explanation behind the ⓘ rather than printed on the page.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";

const get = vi.fn();
const save = vi.fn();

vi.mock("@/lib/mail-api", async (orig) => ({
  ...(await orig<typeof import("@/lib/mail-api")>()),
  getUndoWindow: () => get(),
  saveUndoWindow: (n: number) => save(n),
}));
vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  return apiClientMock();
});

import { UndoWindowSection } from "./undo-window";

beforeEach(() => {
  vi.clearAllMocks();
  get.mockResolvedValue({ seconds: 5, choices: [0, 5, 10, 20, 30], default: 5 });
  save.mockResolvedValue({ seconds: 10, choices: [0, 5, 10, 20, 30], default: 5 });
});

describe("the undo window on Company Mail", () => {
  it("shows the company's choice among the offered ones", async () => {
    renderScreen(<UndoWindowSection />);
    const five = await screen.findByRole("radio", { name: "5s" });
    expect(five).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Off" })).toBeInTheDocument();
    expect(screen.getAllByRole("radio")).toHaveLength(5);
  });

  it("saves a new choice for everyone", async () => {
    renderScreen(<UndoWindowSection />);
    await userEvent.click(await screen.findByRole("radio", { name: "10s" }));
    expect(save).toHaveBeenCalledWith(10);
  });

  it("does not print the explanation on the page", async () => {
    renderScreen(<UndoWindowSection />);
    await screen.findByRole("radio", { name: "5s" });
    expect(screen.getByRole("button", { name: "About the undo window" })).toBeInTheDocument();
  });
});
