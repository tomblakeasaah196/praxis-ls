import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { SWITCH_DEFAULTS } from "./website-options-model";
import { LanguagesField } from "./website-options";

/** LAN-03: the company chooses its website's languages only where the admin console leaves it a choice. */
vi.mock("@/lib/route-access", () => ({ useCan: () => () => true }));
afterEach(cleanup);

describe("the languages on the Site Options card", () => {
  it("both allowed: the company chooses, as it always did", async () => {
    const onChange = vi.fn();
    render(<LanguagesField value={SWITCH_DEFAULTS} onChange={onChange} />);
    fireEvent.click(screen.getByLabelText("Languages Offered"));
    fireEvent.click(await screen.findByRole("option", { name: "English and French" }));
    expect(onChange).toHaveBeenCalledWith({ ...SWITCH_DEFAULTS, languages: ["en", "fr"] });
  });

  it.each([["fr", /in French only/], ["en", /in English only/]] as const)("%s only: the card says so and offers nothing", (only, said) => {
    render(<LanguagesField value={{ ...SWITCH_DEFAULTS, languages: [only], languages_allowed: [only] }} onChange={() => {}} />);
    expect(screen.getByText(said)).toBeTruthy();
    expect(screen.queryByLabelText("Languages Offered")).toBeNull();
  });
});
