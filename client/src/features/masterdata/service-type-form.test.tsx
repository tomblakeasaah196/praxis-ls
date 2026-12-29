/**
 * How long a service usually takes, in its own form (owner, 23/12/2026): 25
 * working days for a sea import, 12 months for a mandate. No screen could change
 * it, and it dates every new file nobody typed a date on.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { choose, optionsOf } from "@/test/choose";
import { ToastProvider } from "@/components/ui/toast";
import type { ServiceType } from "@/lib/operations-api";

const save = vi.fn();
const create = vi.fn();
vi.mock("@/lib/operations-api", async () => ({
  ...(await vi.importActual<typeof import("@/lib/operations-api")>("@/lib/operations-api")),
  createServiceType: (...a: unknown[]) => create(...a),
  updateServiceType: (...a: unknown[]) => save(...a),
}));

import { ServiceTypeForm } from "./service-type-form";

const SEA = {
  service_type_id: "st1", key: "SEA_FREIGHT_IMPORT", name_fr: "Fret maritime import", name_en: "Sea freight import",
  is_system: true, default_duration_days: 25, duration_basis: "WORKING_DAYS",
} as ServiceType;

const show = (row: ServiceType | null) => {
  render(<QueryClientProvider client={new QueryClient()}><ToastProvider><ServiceTypeForm row={row} onClose={() => {}} onSaved={() => {}} /></ToastProvider></QueryClientProvider>);
  const group = within(screen.getByRole("group", { name: /^Usual Duration/ }));
  return { user: userEvent.setup(), count: group.getByRole("textbox"), unit: group.getByRole("combobox"), press: (name: string) => screen.getByRole("button", { name }) };
};

beforeEach(() => {
  save.mockReset().mockResolvedValue({});
  create.mockReset().mockResolvedValue({});
});

describe("the usual duration", () => {
  it("is changed with what it is counted in", async () => {
    const { user, count, unit, press } = show(SEA);
    expect(count).toHaveValue("25");
    await user.clear(count);
    await user.type(count, "30 days");
    choose(unit, "CALENDAR_DAYS");
    await user.click(press("Save"));
    await waitFor(() => expect(save).toHaveBeenCalledWith("st1", expect.objectContaining({ default_duration_days: 30, duration_basis: "CALENDAR_DAYS" })));
  });

  it("is said only when it changed: a new name moves no date", async () => {
    const { user, press } = show(SEA);
    await user.type(screen.getByDisplayValue("Sea freight import"), " by box");
    await user.click(press("Save"));
    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][1]).not.toHaveProperty("default_duration_days");
  });

  it("is never taken off, nor set past a year", async () => {
    const { user, count, press } = show(SEA);
    await user.clear(count);
    expect(press("Save")).toBeDisabled();
    await user.type(count, "366");
    expect(screen.getByText("365 at most.")).toBeInTheDocument();
    expect(press("Save")).toBeDisabled();
  });

  it("of a service we ship stays in days, or in months for an agreement", () => {
    expect(optionsOf(show(SEA).unit)).toEqual(["Working Days", "Calendar Days"]);
  });

  it("of a mandate is in months only", () => {
    const { unit } = show({ ...SEA, key: "BUSINESS_REPRESENTATION", default_duration_days: 12, duration_basis: "MONTHS" });
    // Nothing to choose: it says the one unit there is, and cannot be opened.
    expect(unit).toHaveTextContent("Months");
    expect(unit).toBeDisabled();
  });

  it("is asked of a new service, in any of the three", async () => {
    const { user, count, unit, press } = show(null);
    await user.type(screen.getByPlaceholderText("SEA_FREIGHT_IMPORT"), "COLD_CHAIN");
    await user.type(screen.getByPlaceholderText("Fret maritime import"), "Chaîne du froid");
    expect(press("Create")).toBeDisabled();
    expect(optionsOf(unit)).toEqual(["Working Days", "Calendar Days", "Months"]);
    await user.type(count, "9");
    await user.click(press("Create"));
    await waitFor(() => expect(create).toHaveBeenCalledWith(expect.objectContaining({ key: "COLD_CHAIN", default_duration_days: 9, duration_basis: "WORKING_DAYS" })));
  });

  it("does not hold back a service that never had one", () => {
    const { press } = show({ ...SEA, is_system: false, default_duration_days: null });
    expect(press("Save")).toBeEnabled();
  });
});
