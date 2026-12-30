import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ApiError, platform } from "@/lib/api";
import { ToastProvider } from "@/components/Toast";
import type { CompanyWall } from "@/lib/types";
import { CompanyWallCard } from "./CompanyWallCard";

/** ACC-09: who is on each side is shown before the switch is turned, and it stays off while somebody has no company. */
vi.mock("@/lib/api", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api")>();
  return { ...real, platform: { ...real.platform, companyWall: vi.fn(), setFeature: vi.fn() } };
});

const person = (name: string, more = {}) => ({ name, ceo: false, signs_in: true, ...more });
const ready: CompanyWall = {
  on: false, whole: true, problems: [], no_company: [], departments: [], ceos: ["Cleo"],
  companies: [{ name: "North Freight", people: [person("Ann")] }, { name: "South Freight", people: [person("Cleo", { ceo: true }), person("Sam", { signs_in: false })] }],
};
const show = (wall: CompanyWall, onSaved = () => {}) => {
  vi.mocked(platform.companyWall).mockResolvedValue(wall);
  return render(<ToastProvider><CompanyWallCard slug="demo" onSaved={onSaved} /></ToastProvider>);
};
const theSwitch = async () => (await screen.findByRole("switch")) as HTMLButtonElement;

beforeEach(() => vi.mocked(platform.setFeature).mockResolvedValue({}));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

describe("keeping companies apart", () => {
  it("names who is on each side, and asks once more with the same names before turning on", async () => {
    const onSaved = vi.fn();
    show(ready, onSaved);
    fireEvent.click(await theSwitch());
    expect(platform.setFeature).not.toHaveBeenCalled();
    const box = within(screen.getByRole("dialog"));
    for (const line of ["Ann", "Cleo · CEO, sees both", "Sam · no login"]) expect(box.getByText(line)).toBeTruthy();
    fireEvent.click(box.getByRole("button", { name: "Keep Apart" }));
    await waitFor(() => expect(platform.setFeature).toHaveBeenCalledWith("demo", "company_wall", "on"));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("stays off while somebody has no company, and says who", async () => {
    show({ ...ready, no_company: [person("Lee")], problems: [{ code: "NO_COMPANY", message: "One active person belongs to no company: Lee." }] });
    expect((await theSwitch()).disabled).toBe(true);
    expect(screen.getByText("One active person belongs to no company: Lee.")).toBeTruthy();
  });

  it("names the departments with no company, and may be turned on all the same", async () => {
    show({ ...ready, departments: [{ name: "Operations", companies: ["South Freight"] }, { name: "Shared", companies: ["North Freight", "South Freight"] }, { name: "New", companies: [] }] });
    expect((await theSwitch()).disabled).toBe(false);
    for (const line of ["Operations · counts as South Freight", "Shared · people of both, so both see its name", "New · nobody in it yet"]) expect(screen.getByText(line)).toBeTruthy();
  });

  it("can always be turned off, whatever is wrong", async () => {
    show({ ...ready, on: true, problems: [{ code: "NO_CEO", message: "Nobody holds the CEO role." }] });
    fireEvent.click(await theSwitch());
    fireEvent.click(screen.getByRole("button", { name: "Turn Off" }));
    await waitFor(() => expect(platform.setFeature).toHaveBeenCalledWith("demo", "company_wall", "off"));
  });

  it("offers to finish a change that was interrupted", async () => {
    show({ ...ready, on: true, whole: false });
    fireEvent.click(await screen.findByRole("button", { name: "Finish It" }));
    await waitFor(() => expect(platform.setFeature).toHaveBeenCalledWith("demo", "company_wall", "on"));
  });

  it("is not shown for one company, nor to somebody who may not turn it", async () => {
    const one = show({ ...ready, companies: ready.companies.slice(0, 1) });
    await waitFor(() => expect(one.container.querySelector("[role=switch], .card")).toBeNull());
    cleanup();
    vi.mocked(platform.companyWall).mockRejectedValue(Object.assign(new ApiError("No"), { status: 403 }));
    const { container } = render(<ToastProvider><CompanyWallCard slug="demo" onSaved={() => {}} /></ToastProvider>);
    await waitFor(() => expect(container.querySelector(".card")).toBeNull());
  });
});
