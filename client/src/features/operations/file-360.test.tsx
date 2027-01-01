/**
 * The operations file 360 — one body, two shells.
 *
 * WHAT THESE PIN, and why each one is a defect waiting to happen.
 *
 * 1. THE PAGE NAMES THE FILE FROM THE RESPONSE ALONE. The 360 used to be handed
 *    the list row it was opened from, which is how it knew the client name and
 *    the service label. A page reached from a pasted link has no row. If the
 *    `/360` response ever stops carrying the display fields, the regression is
 *    silent — a header reading "SBX-2026-0001 · undefined" still renders — so it
 *    is asserted here rather than left to be noticed in Douala.
 *
 * 2. THE TAB IS IN THE URL. The point of the route is that a colleague can be
 *    sent to a file's Money tab. A `useState` tab would still pass a test that
 *    only clicked, so the deep link is tested from the URL in.
 *
 * 3. THE TAB COUNTS ARE THE TRUE COUNTS. `document_rows` is capped at 20 by the
 *    API. Counting it is a number that is right until a busy file makes it
 *    quietly wrong, so the strip reads the counts the response carries.
 *
 * 4. THE PHONE GETS THE SHEET. `useIsDesktop` answers TRUE when `matchMedia` is
 *    absent, so the desktop branch is the default in jsdom and the mobile branch
 *    has to be asked for explicitly, by stubbing `matchMedia` — which the hook
 *    reads on its first render, exactly as a real phone's does.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useLocation } from "react-router-dom";

import {
  apiClientMock,
  authContextMock,
  fixtures,
  renderScreen,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import * as operationsApi from "@/lib/operations-api";
import type { DossierOverview } from "@/lib/operations-api";
import { OperationFile360, OperationFile360Page } from "./file-360";
import { DossierDocuments } from "./components";
import { FileDocumentsTab } from "./file-documents-tab";
import { OperationsFilesPage } from "./operation-files";

/** Renders the router's current location, so a test can assert a navigation
 *  rather than a rendered side effect of one. */
function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="loc">{loc.pathname + loc.search}</output>;
}

const ID = "d-1";

/** The 360 response, carrying the display fields the header renders from. */
const OVERVIEW = {
  dossier: {
    dossier_id: ID,
    ref: "SBX-2026-0001",
    status: "IN_PROGRESS",
    client_id: "cl-9",
    service_type_id: "st-1",
    title: "Export of beer",
    incoterm: "CIF",
    bl_mawb: "MAEU123456",
    pol: "Antwerp",
    pod: "Douala",
    eta: "2026-08-14",
    client_name: "Brasseries du Cameroun SA",
    service_key: "SEA",
    service_name_en: "Sea Freight Import",
    rate_provider_name: "Maersk",
    milestone_total: 10,
    milestone_done: 4,
    current_milestone: "Arrivée port",
  },
  readiness: null,
  costing: { count: 1, planned_cost: 1_000_000 },
  costs: { actual_cost: 900_000, gl_entries: 7 },
  invoicing: {
    count: 2,
    billed_ttc: 95_700_000,
    outstanding: 12_300_000,
  },
  receivables: {
    invoices: [
      { invoice_id: "i-1", ref: "INV-2026-0007", issued_on: "2026-08-02", due_on: "2026-09-01", billed: 119_250, received: 60_000, from_deposits: 50_000, credited: 11_925, left_to_pay: 47_325 },
      { invoice_id: "i-2", ref: "INV-2026-0008", issued_on: "2026-08-09", due_on: null, billed: 40_000, received: 40_000, from_deposits: 0, credited: 0, left_to_pay: 0 },
    ],
    unused_deposits: 25_000,
    refund_waiting: 0,
    paid_too_much: 0,
  },
  money: {
    service_ht: 1,
    planned_cost: 1_000_000,
    actual_cost: 900_000,
    dossier_margin: 100_000,
    margin_percent: 10,
    budget: { budget: 1_000_000, actual: 900_000, variance: 100_000 },
  },
  people: null,
  milestones: { DONE: 4, PENDING: 6 },
  procurement: { po_count: 0, po_total: 0 },
  // 24 documents in total, but `document_rows` below holds one of each: the
  // strip must read THESE, not the arrays.
  documents: {
    transit_orders: 3,
    delivery_notes: 5,
    vault: 12,
    invoices: 4,
  },
  queries: { count: 2, open: 1 },
  document_rows: { invoices: [], transit: [], delivery: [], vault: [] },
};

const FILE_ROW = {
  dossier_id: ID,
  ref: "SBX-2026-0001",
  status: "IN_PROGRESS",
  entity_id: "e-1",
};

const SHIPMENT = {
  dossier: { dossier_id: ID, ref: "SBX-2026-0001", status: "IN_PROGRESS" },
  field_set: null,
  facets: {},
  facet_order: [],
  route_label: "Antwerp → Douala",
  groups: [],
  containers: { enabled: false, mode: "NONE", lines: [] },
  completeness: {
    total: 0,
    filled: 0,
    percent: 0,
    required_total: 0,
    required_filled: 0,
    missing_required: [],
    is_complete: true,
  },
};

const routes = {
  [`/operations/${ID}`]: FILE_ROW,
  [`/operations/${ID}/360`]: OVERVIEW,
  [`/operations/${ID}/shipment-details`]: SHIPMENT,
};

const renderPage = (path = `/operations/files/${ID}`) =>
  renderScreen(<OperationFile360Page />, {
    routes,
    path,
    pattern: "/operations/files/:fileId",
  });

afterEach(() => {
  fixtures.current = {};
});

describe("Operations File 360 · the page", () => {
  it("names the file from the 360 response alone — no list row in hand", async () => {
    renderPage();

    // The reference is the page's h1: this IS the record, so it carries the
    // document outline rather than a generic screen title.
    expect(
      await screen.findByRole("heading", { level: 1, name: "SBX-2026-0001" }),
    ).toBeInTheDocument();
    // Client, route, ETA and BL all come from the response, not from a row the
    // caller passed in — one meta line, asserted whole. This is what fails if
    // the header ever goes back to carrying ids only. The transport-document
    // word is derived from `service_key` (sea → BL, air → MAWB, road → Waybill,
    // rail → CIM); the legacy hard-coded "BL / MAWB" said "we did not care".
    expect(
      screen.getByText(
        "Brasseries du Cameroun SA · Antwerp → Douala · ETA 14 Aug 2026 · BL MAEU123456",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Export of beer")).toBeInTheDocument();
    expect(screen.getByText("Sea Freight Import")).toBeInTheDocument();
  });

  it("says nothing about a dossier anywhere the operator can read it", async () => {
    const { container } = renderPage();
    await screen.findByRole("heading", { level: 1, name: "SBX-2026-0001" });
    // The tenants asked for the word to go from the English UI. It is still the
    // column name, the event key and the French translation — none of which a
    // reader of this page ever sees.
    expect(container.textContent).not.toMatch(/dossier/i);
  });

  it("opens the tab the URL asks for, not the first one", async () => {
    renderPage(`/operations/files/${ID}?tab=money`);

    // A tab held in React state would pass a click-driven test and fail this
    // one, which is the whole point of putting it in the URL.
    expect(await screen.findByText("Budget and Actual")).toBeInTheDocument();
    // The section strip is a `<nav>` of buttons (section-tabs.tsx), not the
    // `<Segmented>` radio group it used to be — nine sections were never a
    // segmented control. The active one says so with `aria-current`.
    expect(
      screen.getByRole("button", { name: /^Money$/ }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("drills from a KPI tile into the tab that explains the figure", async () => {
    const user = userEvent.setup();
    renderPage();

    const tile = await screen.findByRole("button", {
      name: /Outstanding: see what was paid on each invoice/,
    });
    await user.click(tile);

    expect(await screen.findByText("Budget and Actual")).toBeInTheDocument();
  });

  describe("Paid and Outstanding (OPS-14)", () => {
    const spaced = (text: string | null) => (text || "").replace(/[\u00a0\u202f]/g, " ");

    it("says invoice by invoice what was billed, received, credited and is left, and the unused deposits", async () => {
      renderPage(`/operations/files/${ID}?tab=money`);
      expect(await screen.findByRole("heading", { name: "Paid and Outstanding" })).toBeInTheDocument();
      const row = spaced(screen.getByRole("row", { name: /INV-2026-0007/ }).textContent);
      for (const figure of ["119 250", "60 000", "deposits: 50 000", "11 925", "47 325"]) expect(row.replace(/,/g, " ")).toContain(figure);
      expect(screen.getByRole("row", { name: /INV-2026-0008/ })).toBeInTheDocument();
      expect(spaced(screen.getByText("Unused Deposits").parentElement!.textContent).replace(/,/g, " ")).toContain("25 000");
      // Nothing is going back and nothing was paid too much, so neither is said.
      expect(screen.queryByText("Deposits Being Given Back")).toBeNull();
      expect(screen.queryByText("Paid on an Invoice Credited Since")).toBeNull();
    });

    it("says it when no invoice was issued yet", async () => {
      renderScreen(<OperationFile360Page />, {
        routes: { ...routes, [`/operations/${ID}/360`]: { ...OVERVIEW, receivables: { invoices: [], unused_deposits: 25_000, refund_waiting: 10_000, paid_too_much: 0 } } },
        path: `/operations/files/${ID}?tab=money`,
        pattern: "/operations/files/:fileId",
      });
      expect(await screen.findByText("No invoice issued on this file yet")).toBeInTheDocument();
      expect(screen.getByText("Unused Deposits")).toBeInTheDocument();
      expect(screen.getByText("Deposits Being Given Back")).toBeInTheDocument();
    });

    it("warns on a phone only while something is owed: at 0 the tile has the colour of the others", async () => {
      vi.stubGlobal("matchMedia", (query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} }) as unknown as MediaQueryList);
      const drawn = async (outstanding: number) => {
        renderScreen(<OperationFile360 fileId={ID} variant="modal" />, {
          routes: { ...routes, [`/operations/${ID}/360`]: { ...OVERVIEW, invoicing: { ...OVERVIEW.invoicing, outstanding } } },
          path: `/operations/files?focus=${ID}`,
          pattern: "/operations/files",
        });
        const colours = { owed: (await screen.findByRole("button", { name: /^Outstanding/ })).className, plain: screen.getByRole("button", { name: /^Planned cost/ }).className };
        cleanup();
        return colours;
      };
      try {
        const owing = await drawn(12_300_000);
        expect(owing.owed).not.toBe(owing.plain);
        const settled = await drawn(0);
        expect(settled.owed).toBe(settled.plain);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  it("says that the port of loading is missing, in the words of its service (OPS-13)", async () => {
    const without = (over: object) => ({ ...OVERVIEW, dossier: { ...OVERVIEW.dossier, pol: null, origin_missing: true, ...over } });
    const show = (over: object) =>
      renderScreen(<OperationFile360Page />, {
        routes: { ...routes, [`/operations/${ID}/360`]: without(over) },
        path: `/operations/files/${ID}`,
        pattern: "/operations/files/:fileId",
      });
    show({});
    expect(await screen.findByText("Port of loading missing")).toBeInTheDocument();
    cleanup();
    show({ service_key: "AIR_FREIGHT_IMPORT" });
    expect(await screen.findByText("Departure airport missing")).toBeInTheDocument();
    cleanup();
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "SBX-2026-0001" });
    expect(screen.queryByText("Port of loading missing")).toBeNull();
  });

  it("says that a paper they may not open exists, and nothing else of it (INV-45)", async () => {
    const mine = { doc_id: "v-1", doc_type: "BILL_OF_LADING", original_name: "bill.pdf", created_at: "2026-12-10" };
    renderScreen(
      <>
        <FileDocumentsTab d={{ ...OVERVIEW, document_rows: { ...OVERVIEW.document_rows, vault: [mine, { closed_to_reader: true }] }, documents: { ...OVERVIEW.documents, delivery_notes: 0, vault: 2 } } as unknown as DossierOverview} onChanged={() => {}} />
        <DossierDocuments dossierId={ID} />
      </>,
      { routes: { [`/operations/${ID}/documents`]: [{ closed_to_reader: true }] } },
    );
    await waitFor(() => expect(screen.getAllByText("1 document is not open to you.")).toHaveLength(2));
    expect(screen.getByText("bill.pdf")).toBeInTheDocument();
    expect(screen.queryByText("Nothing is attached to this file yet.")).toBeNull();
    expect(screen.queryByText("The 1 latest are shown.")).toBeNull();
  });

  it("counts tabs from the response, not from the capped row lists", async () => {
    renderPage();

    // 4 invoices + 3 transit + 5 delivery + 12 vault = 24, while every
    // `document_rows` array is empty. Counting the arrays would say "0" and the
    // tab would carry no count at all.
    expect(
      await screen.findByRole("button", { name: "Documents 24" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Milestones 4/10" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Queries 2" }),
    ).toBeInTheDocument();
  });

  it("gives the proofs of its costs a tab of their own, counted, for whoever reads its money (BIL-04)", async () => {
    fixtures.current = {};
    renderScreen(<OperationFile360Page />, {
      routes: {
        ...routes,
        [`/operations/${ID}/360`]: { ...OVERVIEW, documents: { ...OVERVIEW.documents, supporting: 7 } },
        [`/operations/${ID}/supporting-documents`]: {
          count: 1,
          closed_to_reader: 0,
          groups: [{ label: "Port Dues", documents: [{ doc_id: "p-1", name: "Port receipt", source: "SHEET", can_open: true }] }],
        },
      },
      path: `/operations/files/${ID}?tab=supporting-documents`,
      pattern: "/operations/files/:fileId",
    });
    expect(await screen.findByRole("button", { name: /^Supporting Documents\s*7$/ })).toHaveAttribute("aria-current", "page");
    expect(await screen.findByText("Port receipt")).toBeInTheDocument();
    // The Documents tab beside it keeps its own count.
    expect(screen.getByRole("button", { name: /^Documents\s*24$/ })).toBeInTheDocument();
  });

  it("shows a Containers tab, gated on equipment and badged with the box count", async () => {
    const overview = {
      ...OVERVIEW,
      dossier: {
        ...OVERVIEW.dossier,
        captures_containers: true,
        container_boxes: 5,
      },
    };
    const shipment = {
      ...SHIPMENT,
      containers: {
        enabled: true,
        lines: [
          {
            dossier_container_line_id: "l-1",
            container_type_ref_id: "t-1",
            qty: 5,
            container_type_en: "40' High Cube",
            units: [],
          },
        ],
        summary: { lines: 1, boxes: 5, teu: 10, identified: 0 },
      },
    };
    renderScreen(<OperationFile360Page />, {
      routes: {
        ...routes,
        [`/operations/${ID}/360`]: overview,
        [`/operations/${ID}/shipment-details`]: shipment,
      },
      path: `/operations/files/${ID}?tab=containers`,
      pattern: "/operations/files/:fileId",
    });

    // The tab is present and carries the true box count; deep-linked to it, the
    // file's equipment renders rather than a blank panel.
    expect(
      await screen.findByRole("button", { name: "Containers 5" }),
    ).toBeInTheDocument();
    expect(await screen.findByText("40' High Cube")).toBeInTheDocument();
  });

  it("hides the Containers tab when the service type carries no equipment", async () => {
    renderPage();
    await screen.findByRole("heading", { level: 1, name: "SBX-2026-0001" });
    // The default fixture does not capture containers — no tab, no dead click.
    expect(screen.queryByRole("button", { name: /Containers/ })).toBeNull();
  });

  it("says when the cargo is ready and who to call, each number in full (E2E-37)", async () => {
    const answered = {
      ...OVERVIEW.dossier,
      cargo_ready_date: "2027-01-12",
      pickup_contact_name: "Awa Ndiaye",
      pickup_contact_phone: "+237 6 90 00 00 01",
      delivery_contact_name: "Paul Essomba",
      delivery_contact_phone: "+237 6 90 00 00 02",
    };
    renderScreen(<OperationFile360Page />, {
      routes: { ...routes, [`/operations/${ID}/360`]: { ...OVERVIEW, dossier: answered } },
      path: `/operations/files/${ID}`,
      pattern: "/operations/files/:fileId",
    });
    expect(await screen.findByText("Cargo Ready")).toBeInTheDocument();
    expect(screen.getByText(/Awa Ndiaye/)).toBeInTheDocument();
    // A link a phone can dial, never a line cut off before the number ends.
    expect(screen.getByRole("link", { name: "+237 6 90 00 00 01" })).toHaveAttribute("href", "tel:+237690000001");
    expect(screen.getByRole("link", { name: "+237 6 90 00 00 02" })).toHaveAttribute("href", "tel:+237690000002");
  });

  it("offers the lifecycle step the file is actually at", async () => {
    renderPage();
    // IN_PROGRESS advances to COMPLETED, so the control says Complete. Acting on
    // the file you are reading is the reason the header carries actions at all.
    expect(
      await screen.findByRole("button", { name: /Complete/ }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Start$/ })).toBeNull();
  });

  it("leaves an open file to start by itself: its first milestone does it", async () => {
    renderScreen(<OperationFile360Page />, {
      routes: { ...routes, [`/operations/${ID}/360`]: { ...OVERVIEW, dossier: { ...OVERVIEW.dossier, status: "OPEN", milestone_done: 0, milestone_left: 10 } } },
      path: `/operations/files/${ID}`,
      pattern: "/operations/files/:fileId",
    });
    expect(await screen.findByRole("button", { name: "Edit" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Start the File|Complete the File/ })).toBeNull();
    await userEvent.setup().click(screen.getByRole("button", { name: "Operations file actions" }));
    expect(await screen.findByRole("menuitem", { name: "Cancel File" })).toBeInTheDocument();
  });

  /** Owner, 26/12/2026: a file has one transit order. Once it has it, no second one is offered. */
  it.each([
    ["none yet", [], true],
    ["one", [{ transit_order_id: "to-1", ref: "TRO-1", status: "SIGNED" }], false],
    ["only a cancelled one", [{ transit_order_id: "to-1", ref: "TRO-1", status: "CANCELLED" }], true],
  ])("offers a new transit order when the file has %s: %s", async (_has, transit, offered) => {
    renderScreen(<OperationFile360Page />, {
      routes: { ...routes, [`/operations/${ID}/360`]: { ...OVERVIEW, document_rows: { ...OVERVIEW.document_rows, transit } } },
      path: `/operations/files/${ID}?tab=documents`,
      pattern: "/operations/files/:fileId",
    });
    expect(await screen.findByRole("button", { name: "New Note" })).toBeInTheDocument();
    expect(Boolean(screen.queryByRole("button", { name: "New Order" }))).toBe(offered);
  });

  /** Owner, 24/12/2026: who follows the file, shown on it and handed over from it. */
  describe("the person in charge", () => {
    const page = (dossier: Record<string, unknown>, tab = "") =>
      renderScreen(<OperationFile360Page />, {
        routes: {
          ...routes,
          [`/operations/${ID}/360`]: { ...OVERVIEW, dossier: { ...OVERVIEW.dossier, ...dossier } },
          "/operations/in-charge-candidates": [{ user_id: "u-9", name: "Brice Mbarga", job_title: "Transit Officer" }],
        },
        path: `/operations/files/${ID}${tab}`,
        pattern: "/operations/files/:fileId",
      });
    const HELD = { owner_ops_id: "u-1", in_charge_name: "Ama Koffi", in_charge_active: true };

    it("is named on the file, and gives it to a colleague from there", async () => {
      const save = vi.spyOn(operationsApi, "updateDossier").mockResolvedValue({} as never);
      const user = userEvent.setup();
      page(HELD);
      await user.click(await screen.findByRole("button", { name: /Person in Charge.*Ama Koffi/ }));
      const box = await screen.findByRole("dialog", { name: "Who Is in Charge of This File?" });
      await user.click(within(box).getByRole("button", { name: "Person in Charge" }));
      await user.click(await screen.findByRole("option", { name: /Brice Mbarga/ }, { timeout: 3000 }));
      await user.click(within(box).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(save).toHaveBeenCalledWith(ID, { owner_ops_id: "u-9" }));
    });

    it("suggests the reader where the file has nobody", async () => {
      const save = vi.spyOn(operationsApi, "updateDossier").mockResolvedValue({} as never);
      const user = userEvent.setup();
      page({ owner_ops_id: null, in_charge_name: null }, "?tab=people");
      expect(await screen.findByText("Nobody is in charge of this file.")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Choose" }));
      await user.click(within(await screen.findByRole("dialog", { name: "Who Is in Charge of This File?" })).getByRole("button", { name: "Save" }));
      await waitFor(() => expect(save).toHaveBeenCalledWith(ID, { owner_ops_id: "u-test" }));
    });

    it("says when nobody can be told any more", async () => {
      page({ ...HELD, in_charge_active: false }, "?tab=people");
      expect(await screen.findByText("Ama Koffi")).toBeInTheDocument();
      expect(screen.getByText("Their login is no longer active: nobody is told about this file.")).toBeInTheDocument();
    });

    it("only says who, on a closed file", async () => {
      page({ ...HELD, status: "COMPLETED" }, "?tab=people");
      expect(await screen.findByText("Ama Koffi")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Change" })).toBeNull();
    });
  });

  /** Owner, 23/12/2026: a file says how it was closed, and what was left. */
  describe("a closed file", () => {
    const closed = (closing: unknown, status = "COMPLETED") =>
      renderScreen(<OperationFile360Page />, {
        routes: {
          ...routes,
          [`/operations/${ID}/360`]: { ...OVERVIEW, dossier: { ...OVERVIEW.dossier, status, milestone_left: 6 }, closing },
        },
        path: `/operations/files/${ID}`,
        pattern: "/operations/files/:fileId",
      });
    const WITH = {
      milestones: [{ code: "POD", label_fr: "Livraison", label_en: "Delivery" }], milestones_total: 10,
      documents: [], papers: [{ kind: "TRANSIT_ORDER_NOT_SIGNED", ref: "TO-7" }], money: 2, tasks: 3, events: 0, queries: 0,
    };

    it("says when, by whom, why, and what was still open", async () => {
      const user = userEvent.setup();
      closed({ closed_at: "2026-12-23T10:00:00Z", closed_by_name: "Awa Njoya", reason: "The client took over the clearance.", with: WITH });
      const record = await screen.findByRole("region", { name: "How this file was closed" });
      expect(record).toHaveTextContent("File completed on 23 Dec 2026 by Awa Njoya");
      expect(record).toHaveTextContent("The client took over the clearance.");
      expect(record).not.toHaveTextContent("Delivery");
      await user.click(screen.getByRole("button", { name: "See What Was Open" }));
      expect(record).toHaveTextContent("1 of 10");
      expect(record).toHaveTextContent("Delivery");
      expect(record).toHaveTextContent("Transit order TO-7: not signed by the client");
      expect(record).toHaveTextContent("Some of its money was not settled");
      expect(record).toHaveTextContent("3 tasks were closed");
      // A record: nothing on it leads anywhere or changes anything.
      expect(record.querySelector("a")).toBeNull();
      for (const name of ["Edit", "Complete the File", "Cancel File"]) expect(screen.queryByRole("button", { name })).toBeNull();
    });

    it("says it was all done when it was, and nothing when it was closed before files kept it", async () => {
      closed({ closed_at: "2026-12-23T10:00:00Z", closed_by_name: null, reason: null, with: { ...WITH, milestones: [], papers: [], money: 0, tasks: 0 } });
      const record = await screen.findByRole("region", { name: "How this file was closed" });
      expect(record).toHaveTextContent("File completed on 23 Dec 2026");
      expect(record).toHaveTextContent("Everything on it was done.");
      expect(screen.queryByRole("button", { name: "See What Was Open" })).toBeNull();
    });
  });

  /**
   * The costing card (12766). Before this, the one screen that told you a file
   * HAD a costing was the one place you could not open it: the reference was
   * plain text, and the status was the raw enum printed at the operator.
   */
  describe("the costing card", () => {
    const withCosting = {
      ...OVERVIEW,
      costing: {
        count: 1,
        planned_cost: 1_000_000,
        costing_id: "c-1",
        doc_number: "CST-2026-0043",
        status: "APPROVED_LOCKED",
      },
      people: {
        costing: {
          costing_id: "c-1",
          doc_number: "CST-2026-0043",
          status: "APPROVED_LOCKED",
          validator: { user_id: "u-2", name: "Jean Mballa" },
          // Somebody stood in. Crediting `validator` for their decision is a
          // Separation-of-Duties record that lies.
          validated_by: { user_id: "u-7", name: "Awa Njoya" },
          approver: { user_id: "u-3", name: "Paul Etoa" },
        },
        invoice: null,
      },
    };

    const renderPeople = () =>
      renderScreen(<OperationFile360Page />, {
        routes: { ...routes, [`/operations/${ID}/360`]: withCosting },
        path: `/operations/files/${ID}?tab=people`,
        pattern: "/operations/files/:fileId",
      });

    it("links the sheet, and says its status in words", async () => {
      renderPeople();
      const link = await screen.findByRole("link", { name: "CST-2026-0043" });
      expect(link).toHaveAttribute("href", "/costing/costing/c-1");
      // "Approved", never `APPROVED_LOCKED` — a machine status is not shown raw
      // anywhere an operator can read it (FRONTEND_GUIDE §5).
      expect(screen.getByText("Approved")).toBeInTheDocument();
      expect(screen.queryByText("APPROVED_LOCKED")).toBeNull();
    });

    it("keeps the way to a sheet that waits for its approval, and so for its number", async () => {
      const waits = { doc_number: null, status: "SUBMITTED_FOR_APPROVAL" };
      renderScreen(<OperationFile360Page />, {
        routes: {
          ...routes,
          [`/operations/${ID}/360`]: {
            ...withCosting,
            costing: { ...withCosting.costing, ...waits },
            people: { ...withCosting.people, costing: { ...withCosting.people.costing, ...waits } },
          },
        },
        path: `/operations/files/${ID}?tab=people`,
        pattern: "/operations/files/:fileId",
      });
      expect(await screen.findByRole("link", { name: "Draft costing" })).toHaveAttribute("href", "/costing/costing/c-1");
    });

    it("credits whoever actually validated, not only whoever was asked to", async () => {
      renderPeople();
      await screen.findByRole("link", { name: "CST-2026-0043" });
      expect(screen.getByText("Validator")).toBeInTheDocument();
      expect(screen.getByText("Jean Mballa")).toBeInTheDocument();
      expect(screen.getByText("Validated By")).toBeInTheDocument();
      expect(screen.getByText("Awa Njoya")).toBeInTheDocument();
    });

    it("has no Validator line when no sheet had one: that step is gone (OPS-16)", async () => {
      renderScreen(<OperationFile360Page />, {
        routes: {
          ...routes,
          [`/operations/${ID}/360`]: {
            ...withCosting,
            people: {
              costing: { ...withCosting.people.costing, validator: null, validated_by: null },
              invoice: { doc_number: "INV-2026-0007", status: "APPROVED_LOCKED", issuer: { user_id: "u-1", name: "Awa Njoya" }, validator: null, approver: null },
            },
          },
        },
        path: `/operations/files/${ID}?tab=people`,
        pattern: "/operations/files/:fileId",
      });
      await screen.findByText("INV-2026-0007");
      expect(screen.queryByText("Validator")).toBeNull();
      expect(screen.getAllByText("Approver")).toHaveLength(2);
    });

    it("stays silent about the stand-in when there was none", async () => {
      renderScreen(<OperationFile360Page />, {
        routes: {
          ...routes,
          [`/operations/${ID}/360`]: {
            ...withCosting,
            people: {
              ...withCosting.people,
              costing: {
                ...withCosting.people.costing,
                validated_by: { user_id: "u-2", name: "Jean Mballa" },
              },
            },
          },
        },
        path: `/operations/files/${ID}?tab=people`,
        pattern: "/operations/files/:fileId",
      });
      await screen.findByRole("link", { name: "CST-2026-0043" });
      // The row is a DIFFERENCE, not a field. Rendering it when the validator
      // validated their own sheet is a duplicate line that reads as two people.
      expect(screen.queryByText("Validated By")).toBeNull();
    });
  });
});

describe("Operations File 360 · the phone", () => {
  beforeEach(() => {
    // Below `lg` the detail view is a sheet over the list, not a page — a
    // full-page drill-in on a 390px viewport is a navigation dead end.
    vi.stubGlobal(
      "matchMedia",
      (query: string) =>
        ({
          matches: false,
          media: query,
          addEventListener: () => {},
          removeEventListener: () => {},
        }) as unknown as MediaQueryList,
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("hands a shared desktop link to the list, which opens it as a sheet", async () => {
    renderPage();

    // The address survives the hand-off; only the container changes. The page
    // body must never paint, so this is a redirect rather than an effect.
    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { level: 1, name: "SBX-2026-0001" }),
      ).toBeNull();
    });
  });
});

/**
 * The list's half of the branch. The 360 is one component either way; what
 * changes is how you get to it, and that decision lives in the list.
 */
describe("Operations Files list · how the 360 opens", () => {
  const LIST = [
    {
      dossier_id: ID,
      ref: "SBX-2026-0001",
      status: "IN_PROGRESS",
      client_name: "Brasseries du Cameroun SA",
      service_name_en: "Sea Freight Import",
      pol: "Antwerp",
      pod: "Douala",
      milestone_total: 10,
      milestone_done: 4,
    },
  ];
  const listRoutes = { ...routes, "/operations": LIST, "/service-types": [] };

  const renderList = (path = "/operations/files", more: Record<string, unknown> = {}) =>
    renderScreen(
      <>
        <OperationsFilesPage />
        <LocationProbe />
      </>,
      { routes: { ...listRoutes, ...more }, path, pattern: "/operations/*" },
    );

  it("sends a desktop click to the file's own page", async () => {
    const user = userEvent.setup();
    renderList();

    await user.click(
      (await screen.findAllByRole("button", { name: /SBX-2026-0001/ }))[0],
    );

    // The address IS the deliverable here: a modal opened in local state would
    // leave this unchanged, and "look at SBX-2026-0001" would still not be a
    // link anyone could send.
    await waitFor(() =>
      expect(screen.getByTestId("loc")).toHaveTextContent(
        `/operations/files/${ID}`,
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("exchanges a desktop ?focus= for the route, so every old deep link lands", async () => {
    // The client 360's drill-in, a notification, the back arrow — they all
    // still write `?focus=`, and on a desktop that has to mean the page.
    renderList(`/operations/files?focus=${ID}`);

    await waitFor(() =>
      expect(screen.getByTestId("loc")).toHaveTextContent(
        `/operations/files/${ID}`,
      ),
    );
  });

  describe("on a phone", () => {
    beforeEach(() => {
      vi.stubGlobal(
        "matchMedia",
        (query: string) =>
          ({
            matches: false,
            media: query,
            addEventListener: () => {},
            removeEventListener: () => {},
          }) as unknown as MediaQueryList,
      );
    });
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("opens the sheet over the list, and keeps it in the URL", async () => {
      const user = userEvent.setup();
      renderList();

      await user.click(
        (await screen.findAllByRole("button", { name: /SBX-2026-0001/ }))[0],
      );

      const dialog = await screen.findByRole("dialog");
      // The reference alone: with a word in front of it a phone cut its end off.
      expect(dialog).toHaveAccessibleName("SBX-2026-0001");
      // Still a step the back arrow can reach — the sheet is in the URL, it is
      // just not a route.
      expect(screen.getByTestId("loc")).toHaveTextContent(
        `/operations/files?focus=${ID}`,
      );
    });

    it("opens a file its list does not hold, from a link in an email or an alert", async () => {
      // The list has its first 25 files; the link leads to an older one.
      renderList(`/operations/files?focus=${ID}`, { "/operations": [] });
      expect(await screen.findByRole("dialog", { name: "SBX-2026-0001" })).toHaveTextContent("Brasseries du Cameroun SA");
    });
  });
});
