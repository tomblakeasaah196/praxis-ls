/**
 * The banner about two services sharing one place can be closed, and stays
 * closed for those services for that person (FIL-07).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";
import * as preferences from "@/lib/preferences";
import { ServiceClashNotice } from "./service-clash-notice";

const clash = { mode: "SEA", flow: "IMPORT", ids: ["b", "a"] } as never;
const other = { mode: "AIR", flow: "IMPORT", ids: ["c", "d"] } as never;
const read = (dismissedNotices: string[] | null) =>
  vi.spyOn(preferences, "fetchShellPrefs").mockResolvedValue({ ...preferences.EMPTY_SHELL_PREFS, dismissedNotices });
const show = (clashes: never[]) => renderScreen(<ServiceClashNotice clashes={clashes} nameOf={(id) => `Service ${id}`} />, { routes: {} });

beforeEach(() => vi.restoreAllMocks());

describe("the clashing services banner", () => {
  it("closes, and saves the choice for those services", async () => {
    read(null);
    const save = vi.spyOn(preferences, "saveShellPrefs").mockResolvedValue(preferences.EMPTY_SHELL_PREFS);
    show([clash]);
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByText(/Service a/)).toBeNull());
    expect(save).toHaveBeenCalledWith({ dismissedNotices: ["service-clash:a,b"] });
  });

  it("stays closed for that pair and still shows another", async () => {
    read(["service-clash:a,b"]);
    show([clash, other]);
    expect(await screen.findByText(/Service c/)).toBeInTheDocument();
    expect(screen.queryByText(/Service a/)).toBeNull();
  });
});
