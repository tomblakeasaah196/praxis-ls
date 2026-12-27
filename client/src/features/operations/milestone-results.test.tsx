/** Every file at once: promised against delivered, and the time each stage takes. */
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import i18n from "i18next";
import { choose, optionsOf } from "@/test/choose";
import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";
import { ShellContext } from "@/app/layout/shell-context";
import { EMPTY_SHELL_PREFS } from "@/lib/preferences";
import * as api from "@/lib/operations-api";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import "@/lib/i18n";
import { MilestoneResults } from "./milestone-results";

const file = (id: string, more: Partial<api.FileResult>): api.FileResult => ({
  dossier_id: id, ref: `OPS-${id}`, client_name: "A client", service_fr: "Import maritime", service_en: "Sea import",
  promised_on: "2027-01-15", first_promised_on: null, delivered_on: "2027-01-15", days_late: 0, ...more,
});
const FILES = [
  file("1", { delivered_on: null, days_late: 4 }),
  file("2", { delivered_on: "2027-01-17", days_late: 2 }),
  file("3", { first_promised_on: "2027-01-10" }),
  file("4", { promised_on: null, days_late: null }),
];
const stage = (code: string, en: string, more = {}) => ({ code, label_fr: `${en} (fr)`, label_en: en, files: 3, took_hours: 19, planned_hours: 9.5, ...more });
const SERVICES = [
  { service_type_id: "air", service_fr: "Import aérien", service_en: "Air import", stages: [stage("A", "Flight landed", { files: 1 })] },
  { service_type_id: "sea", service_fr: "Import maritime", service_en: "Sea import", stages: [stage("O", "File opened"), stage("X", "Customs inspection", { planned_hours: null, took_hours: 4 })] },
];

let read: MockInstance<typeof api.milestoneResults>;
function show(data: { files: api.FileResult[]; services: api.ServiceTimes[]; capped?: boolean }) {
  read = vi.spyOn(api, "milestoneResults").mockResolvedValue({ capped: false, ...data });
  return renderScreen(
    <ShellContext.Provider
      value={{
        access: { modules: ["MOD-31", "MOD-30"], groups: [], byGroup: {}, isCeo: true, version: "v", actions: {} },
        ready: true, resolved: true, prefs: EMPTY_SHELL_PREFS, setPrefs: () => {}, grantNotice: null, dismissGrantNotice: () => {},
      } as never}
    >
      <MilestoneResults />
    </ShellContext.Provider>,
    { routes: { "/milestones/attribution": { by_tier: [], by_stage: [] } } },
  );
}
afterEach(async () => {
  vi.restoreAllMocks();
  await i18n.changeLanguage("en");
});
const row = async (ref: string) => (await screen.findByText(ref)).closest("tr") as HTMLElement;

describe("promised and delivered", () => {
  it("says of each file whether the promise was kept, and by how much not", async () => {
    show({ files: FILES, services: [] });
    expect(await row("OPS-1")).toHaveTextContent("Not yet");
    expect(await row("OPS-1")).toHaveTextContent("Late by 4 days");
    expect(await row("OPS-2")).toHaveTextContent("Late by 2 days");
    expect(await row("OPS-3")).toHaveTextContent("On Time");
    expect(await row("OPS-3")).toHaveTextContent("First 10 Jan 2027");
    // An estimate is not a promise.
    expect(await row("OPS-4")).toHaveTextContent("No Date Promised");
  });

  it("counts only what was promised", async () => {
    show({ files: FILES, services: [] });
    await row("OPS-1");
    expect(screen.getByText("33 %")).toBeInTheDocument();
    expect(screen.getByText("1 of 3 promises kept")).toBeInTheDocument();
    expect(screen.getByText("3 days")).toBeInTheDocument();
  });

  it("opens the file from its number", async () => {
    show({ files: FILES, services: [] });
    expect(within(await row("OPS-2")).getByRole("link", { name: "OPS-2" })).toHaveAttribute("href", "/operations/files/2");
  });

  it("is empty until the first file, and says why", async () => {
    show({ files: [], services: [] });
    expect(await screen.findByText("Nothing to compare yet")).toBeInTheDocument();
    expect(screen.queryByText("On Time")).toBeNull();
  });

  it("asks again for another period, and says when files were left out", async () => {
    show({ files: FILES, services: [], capped: true });
    expect(await screen.findByText(/Only the 500 most recent files/)).toBeInTheDocument();
    expect(read.mock.lastCall?.[0]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    choose(screen.getByLabelText("Period"), "Since the Start");
    await waitFor(() => expect(read).toHaveBeenLastCalledWith(null));
  });
});

describe("the time each stage takes", () => {
  it("starts on the service used most, beside the time its share gives", async () => {
    show({ files: FILES, services: SERVICES });
    const opened = (await screen.findByText("File opened")).closest("tr") as HTMLElement;
    expect(opened).toHaveTextContent(/1 day.*2 days/);
    expect((screen.getByText("Customs inspection").closest("tr") as HTMLElement)).toHaveTextContent(/—.*4h/);
    const service = screen.getByLabelText("Service Type");
    expect(optionsOf(service)).toEqual(["Sea import", "Air import"]);
    choose(service, "Air import");
    expect(await screen.findByText("Flight landed")).toBeInTheDocument();
  });

  it("reads in French", async () => {
    await i18n.changeLanguage("fr");
    show({ files: FILES, services: SERVICES });
    expect(await screen.findByText("File opened (fr)")).toBeInTheDocument();
    expect(await row("OPS-1")).toHaveTextContent("En retard de 4 jours");
  });
});
