/**
 * The delivery note 360 — one body, two shells.
 *
 * WHAT THESE PIN, beyond the shape the other two 360s share:
 *
 *   · CONTAINERS LEFT IS ABOUT THE FILE, NOT THE NOTE, and goes down when the
 *     client signs: a container on the road is still left (DEL-08). The same
 *     figure stands above the tabs and on the Progress tab.
 *   · It is ABSENT WHEN THERE IS NOTHING TO COUNT. A customs-brokerage file is
 *     not "0 of 0 left". Asserted in both directions, because "renders nothing"
 *     is the half that rots.
 *   · Both signatures are in sight, with no tab to open (DEL-03).
 *   · The header names the note from the response, the tab is in the URL, and
 *     the desktop/phone branch works in both directions.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { screen, waitFor } from "@testing-library/react";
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

import { DeliveryNote360Page } from "./delivery-note-360";
import { DeliveryNotesPage } from "./delivery-notes";

/** Renders the router's current location, so a test can assert a navigation
 *  rather than a rendered side effect of one. */
function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="loc">{loc.pathname + loc.search}</output>;
}

const ID = "dn-1";

const SHIPMENT = {
  dossier: { dossier_id: "d-1", ref: "SBX-2026-0001" }, field_set: null, facets: {}, facet_order: [], route_label: "Antwerp to Douala", groups: [],
  containers: { enabled: false, lines: [] }, completeness: { total: 0, filled: 0, missing_required: [], is_complete: false },
};
const NOTE = {
  delivery_note_id: ID,
  ref: "DN-2026-0231",
  dossier_id: "d-1",
  dossier_ref: "SBX-2026-0001",
  status: "ISSUED",
  consignee: "Brasseries du Cameroun SA",
  address: "Zone Industrielle, Rue 4321, Douala",
  contact_person: "M. Ateba",
  phone: "+237 6 99 00 11 22",
  delivery_date: "2026-08-22",
  received_by_name: null,
  received_at: null,
  reservations: null,
  cancel_reason: null,
  allowed_transitions: ["DELIVERED", "CANCELLED"],
  issue_blockers: [],
  containers: [
    {
      delivery_note_container_id: "c-1",
      container_no: "TCLU1234567",
      container_type_code: "40HC",
      seal_no: "SL-99812",
    },
    {
      delivery_note_container_id: "c-2",
      container_no: "MSKU7654321",
      container_type_code: "20DV",
      seal_no: null,
    },
  ],
  lines: [{ delivery_note_line_id: "gl-1", label: "2 pallets, unlisted spares", qty: 2 }],
};

/** The FILE's boxes: twelve in all, four signed for, two on the road. */
const PROGRESS = {
  total: 12,
  delivered: 4,
  in_transit: 2,
  outstanding: 6,
  complete: false,
  containerised: true,
  captures_containers: true,
  boxes: [
    {
      kind: "unit",
      id: "b-1",
      container_no: "TCLU1234567",
      seal_no: "SL-99812",
      container_type_code: "40HC",
      state: "IN_TRANSIT",
      delivered_on_note: null,
      delivered_at: null,
      issued_on_note: "DN-2026-0231",
    },
  ],
  groups: [],
};

/** A file whose service type captures no containers at all. */
const NO_BOXES = { ...PROGRESS, total: 0, delivered: 0, in_transit: 0, outstanding: 0, captures_containers: false, boxes: [] };

const routes = {
  [`/delivery-notes/${ID}`]: NOTE,
  "/delivery-notes/progress": PROGRESS,
  "/operations/d-1/shipment-details": SHIPMENT,
  "/delivery-notes/summary": { DRAFT: 0, ISSUED: 1, DELIVERED: 0, CANCELLED: 0 },
  "/delivery-notes": [NOTE],
  "/operations": [{ dossier_id: "d-1", ref: "SBX-2026-0001", status: "OPEN" }],
};

const renderPage = (path = `/operations/delivery-notes/${ID}`, extra = {}) =>
  renderScreen(<DeliveryNote360Page />, {
    routes: { ...routes, ...extra },
    path,
    pattern: "/operations/delivery-notes/:noteId",
  });

afterEach(() => {
  fixtures.current = {};
});

describe("Delivery note 360 · the page", () => {
  it("names the note from the response alone — no list row in hand", async () => {
    renderPage();

    expect(
      await screen.findByRole("heading", { level: 1, name: "DN-2026-0231" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Brasseries du Cameroun SA · File SBX-2026-0001 · Planned for 22 Aug 2026 · Delivered: 4 of 12 containers",
      ),
    ).toBeInTheDocument();
  });

  it("has the three tabs of a transit order, in its order, with the documents and the shipment of its file (APP-50)", async () => {
    const user = userEvent.setup();
    renderPage(undefined, {
      [`/delivery-notes/${ID}`]: {
        ...NOTE, client_name: "Brasseries SA", shipment_details_source: "SNAPSHOT",
        shipment_details: SHIPMENT,
      },
      "/operations/d-1/documents": [{ doc_id: "v-1", doc_type: "BILL_OF_LADING", original_name: "bl.pdf", version_no: 1 }],
    });
    expect(await screen.findByText("Antwerp to Douala")).toBeInTheDocument();
    // The client is named first, as on the two other pages, then who receives the goods.
    expect(screen.getByText(/^Brasseries SA · Brasseries du Cameroun SA · File SBX-2026-0001/)).toBeInTheDocument();
    const tabs = ["Details", "Cargo", "Documents", "Progress"].map((name) => screen.getByRole("button", { name: new RegExp(`^${name}\\s*\\d*$`) }));
    for (let i = 1; i < tabs.length; i += 1) expect(tabs[i - 1].compareDocumentPosition(tabs[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await user.click(tabs[2]);
    expect(await screen.findByText("bl.pdf")).toBeInTheDocument();
  });

  it("says how many containers the FILE has left, and the same on its Progress tab", async () => {
    renderPage(`/operations/delivery-notes/${ID}?tab=progress`);

    // Twelve on the file, four signed for: eight left, the two on the road
    // included. This note's own two are not the file's figure.
    expect(await screen.findByText(/Containers Left: 8 of 12/)).toHaveTextContent("out with a driver: 2");
    expect(screen.getByText("Containers Left: 8")).toBeInTheDocument();
  });

  it("counts no containers on a file that has none", async () => {
    renderPage(`/operations/delivery-notes/${ID}`, { "/delivery-notes/progress": NO_BOXES });

    await screen.findByRole("heading", { level: 1, name: "DN-2026-0231" });
    expect(screen.queryByText(/Containers Left/)).toBeNull();
    expect(screen.queryByText(/Delivered: /)).toBeNull();
  });

  it("says when it was sent for signature and to whom, and not that nobody was sent it", async () => {
    renderPage(undefined, {
      [`/delivery-notes/${ID}`]: { ...NOTE, sent_at: null, out_for_signature: { names: "Awa Ndiaye", at: "2026-08-21T09:00:00Z" } },
    });
    expect(await screen.findByText("Sent to Awa Ndiaye for signature on 21 Aug 2026. Not signed yet.")).toBeInTheDocument();
    expect(screen.queryByText("Issued, but not sent to the client yet.")).toBeNull();
  });

  it("still says so of one that went to nobody", async () => {
    renderPage();
    expect(await screen.findByText("Issued, but not sent to the client yet.")).toBeInTheDocument();
  });

  it("says what each container weighs, where the file knows", async () => {
    renderPage(`/operations/delivery-notes/${ID}?tab=cargo`, {
      [`/delivery-notes/${ID}`]: { ...NOTE, containers: [{ ...NOTE.containers[0], gross_weight_kg: "18250.000" }, NOTE.containers[1]] },
    });
    expect(await screen.findByText(/18,250 kg/)).toHaveTextContent("Seal SL-99812");
    expect(screen.getAllByText(/ kg/)).toHaveLength(1);
  });

  it("shows who signed it for us and for the client, and what they noted, on every tab", async () => {
    renderPage(`/operations/delivery-notes/${ID}?tab=cargo`, {
      [`/delivery-notes/${ID}`]: {
        ...NOTE,
        status: "DELIVERED",
        allowed_transitions: [],
        our_signature: { name: "Ada Test", title: "General Manager", signed_at: "2026-08-21T09:00:00Z" },
        received_by_name: "Awa Ndiaye",
        received_at: "2026-08-22T12:00:00Z",
        reservations: "One carton torn",
      },
    });
    const sides = (await screen.findAllByRole("definition")).map((d) => d.textContent);
    expect(sides[0]).toMatch(/Ada Test/);
    expect(sides[1]).toMatch(/Awa Ndiaye.*22 Aug 2026/);
    expect(screen.getByText("One carton torn")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Signatures" })).toBeNull();
  });

  it("has no Progress tab on such a file, and a link to it lands on Details", async () => {
    renderPage(`/operations/delivery-notes/${ID}?tab=progress`, {
      "/delivery-notes/progress": NO_BOXES,
    });

    expect(await screen.findByRole("button", { name: "Details" })).toHaveAttribute("aria-current", "page");
    expect(screen.queryByRole("button", { name: "Progress" })).toBeNull();
  });

  it("opens the tab the URL asks for, not the first one", async () => {
    renderPage(`/operations/delivery-notes/${ID}?tab=cargo`);

    expect(await screen.findByText("TCLU1234567")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /^Cargo/ }),
    ).toHaveAttribute("aria-current", "page");
  });

  it("counts the cargo tab from the containers on the note", async () => {
    renderPage();
    expect(
      await screen.findByRole("button", { name: "Cargo 2" }),
    ).toBeInTheDocument();
  });

  it("offers the lifecycle step the note is actually at", async () => {
    renderPage();
    // Issued and not sent yet: sending it is the step, and the handover waits
    // behind the dots for the driver's copy.
    expect(await screen.findByRole("button", { name: "Send to Client" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send for Approval" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Confirm Delivery" })).toBeNull();
  });
});

describe("Delivery notes list · how the 360 opens", () => {
  const renderList = (path = "/operations/delivery-notes", more: Record<string, unknown> = {}) =>
    renderScreen(
      <>
        <DeliveryNotesPage />
        <LocationProbe />
      </>,
      { routes: { ...routes, ...more }, path, pattern: "/operations/*" },
    );

  it("sends a desktop click to the note's own page", async () => {
    const user = userEvent.setup();
    renderList();

    await user.click(
      (await screen.findAllByRole("button", { name: /DN-2026-0231/ }))[0],
    );

    await waitFor(() =>
      expect(screen.getByTestId("loc")).toHaveTextContent(
        `/operations/delivery-notes/${ID}`,
      ),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("says how many of the file's containers are delivered, and nothing on a file without any", async () => {
    renderList(undefined, {
      "/delivery-notes": [
        { ...NOTE, containers_delivered: { delivered: 2, total: 4 } },
        { ...NOTE, delivery_note_id: "dn-2", ref: "DN-2026-0232", containers_delivered: null },
      ],
    });
    expect((await screen.findAllByText("Containers Delivered")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("2 of 4").length).toBeGreaterThan(0);
    expect(screen.queryByText("0 of 0")).toBeNull();
  });

  it("exchanges a desktop ?focus= for the route, so old deep links land", async () => {
    renderList(`/operations/delivery-notes?focus=${ID}`);

    await waitFor(() =>
      expect(screen.getByTestId("loc")).toHaveTextContent(
        `/operations/delivery-notes/${ID}`,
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
        (await screen.findAllByRole("button", { name: /DN-2026-0231/ }))[0],
      );

      const dialog = await screen.findByRole("dialog");
      expect(dialog).toHaveTextContent("DN-2026-0231");
      expect(screen.getByTestId("loc")).toHaveTextContent(
        `/operations/delivery-notes?focus=${ID}`,
      );
    });

    it("opens one its list does not hold, under its own number", async () => {
      renderList(`/operations/delivery-notes?focus=${ID}`, { "/delivery-notes": [] });
      expect(await screen.findByRole("dialog", { name: "DN-2026-0231" })).toBeInTheDocument();
    });

    it("hands a shared desktop link to the sheet", async () => {
      renderPage();
      await waitFor(() => {
        expect(
          screen.queryByRole("heading", { level: 1, name: "DN-2026-0231" }),
        ).toBeNull();
      });
    });
  });
});
