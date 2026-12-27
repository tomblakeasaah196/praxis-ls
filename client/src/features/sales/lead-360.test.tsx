/**
 * The Lead 360 screens (doc/SALES_CRM_LEAN_REVAMP_GUIDE.md §3.2, PR 3).
 *
 * What is pinned here, because none of it fails anywhere else when it breaks:
 *
 *   THE LOOP     Done sends what happened and what is next in ONE write; it
 *                offers "nothing next" only where the API says the company owes
 *                no step, and otherwise points at Archive.
 *   DUPLICATES   Capture Lead checks as you type, and Open It opens the company
 *                already on file instead of creating a second.
 *   STAGE BAR    a click moves the stage; Lost asks why, then asks to be sure;
 *                Mark Won says it opens the operations file; Won is never a
 *                button on the bar.
 *   DEEP LINKS   `?done=<task_id>` (My Workspace) opens Done for that task;
 *                `?request=<id>` opens the request; an old request or
 *                opportunity link resolves to the request on its company; a
 *                lead's step completed in My Workspace goes to the lead.
 */
import * as React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, fireEvent, within } from "@testing-library/react";
import { axe } from "jest-axe";
import { Route, Routes, useLocation } from "react-router-dom";
import { entityRoute } from "@shared";
import { authContextMock, renderScreen } from "@/test/screen-harness";

type Call = { path: string; method: string; body: unknown };
const calls: Call[] = [];
const routes: { current: Record<string, unknown> } = { current: {} };
/** Paths the server refuses, with its code, for the screens that act on one. */
const refuse: { current: Record<string, { status: number; code: string; message: string }> } = { current: {} };

function answer(path: string): unknown {
  const bare = path.split("?")[0];
  let best: string | null = null;
  for (const k of Object.keys(routes.current)) {
    if ((bare === k || bare.startsWith(k)) && (best === null || k.length > best.length)) best = k;
  }
  return best === null ? [] : routes.current[best];
}

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  const tenant = async (path: string, o: { method?: string; body?: unknown } = {}) => {
    calls.push({ path, method: o.method || "GET", body: o.body });
    const no = refuse.current[path.split("?")[0]];
    if (no) throw new actual.ApiError(no.code, no.message, no.status);
    return answer(path);
  };
  return {
    ...actual,
    tenant,
    api: tenant,
    tenantWithProgress: async (p: string) => answer(p),
    tenantPaged: async (p: string) => ({ data: await tenant(p), total: null, limit: null, offset: null, hasMore: false, meta: null }),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { DoneDialog, ScheduleMeetingDialog } from "./lead-dialogs";
import { CaptureLeadDialog } from "./lead-capture";
import { RequestSheet, StageBar } from "./request-sheet";
import { LeadRecordView } from "./lead-360";
import { LeadsPage } from "./leads";
import { OpportunityLinkPage, RequestLinkPage } from "./old-links";
import { leadDoneUrl } from "@/features/workspace/lead-step";
import { seedBody } from "./new-quotation";
import type { LeadDossier, LeadRecord } from "@/lib/lead-api";
import type { CostingRequest } from "@/lib/costing-request-api";

const LEAD: LeadRecord = {
  lead_id: "l1",
  company_name: "Cimencam",
  status: "OPEN",
  is_client: false,
  client_id: null,
};

const DOSSIER: LeadDossier = {
  lead: LEAD,
  next_step: { task_id: "t1", action: "Call back", due_at: "2026-07-03T08:00:00Z" },
  next_step_required: true,
  counts: { activity: 0, requests: 1, quotations: 0 },
  activity: [],
  requests: [{ quote_request_id: "q1", public_ref: "SQ-2026-0042", stage: "CONTACTED" }],
  quotations: [],
  kpis: { money_visible: true },
  client: null,
};

const REQUEST = {
  quote_request_id: "q1",
  lead_id: "l1",
  lead_company_name: "Cimencam",
  public_ref: "SQ-2026-0042",
  stage: "CONTACTED",
  intake_channel: "WEBSITE",
};

const writes = (suffix: string) => calls.filter((c) => c.method !== "GET" && c.path.endsWith(suffix));

beforeEach(() => {
  calls.length = 0;
  routes.current = {};
  refuse.current = {};
});

/* ═════════════════════════ a lead nobody has yet ═════════════════════════ */

describe("a new lead sent to the team (LED-09)", () => {
  const record = (over: Partial<LeadDossier>) => {
    routes.current = { "/leads/l1": { ...DOSSIER, ...over }, "/workspace/tasks/t1/take": { assigned_to: "u-test", assigned_to_name: "Test Operator" } };
    return renderScreen(<LeadRecordView leadId="l1" />, { path: "/sales/leads/l1" });
  };
  const step = { task_id: "t1", action: "Answer the website request from Cimencam", due_at: "2026-07-03T08:00:00Z" };

  it("says it has no owner, and Take It takes the task and reads the lead again", async () => {
    record({ next_step: { ...step, offered_to: ["u-test", "u-2"] } });
    expect(await screen.findByText("No Owner Yet")).toBeInTheDocument();
    const reads = () => calls.filter((c) => c.method === "GET" && c.path.startsWith("/leads/l1")).length;
    const before = reads();
    fireEvent.click(screen.getByRole("button", { name: "Take It" }));
    await waitFor(() => expect(writes("/workspace/tasks/t1/take")).toHaveLength(1));
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
  });

  it("offers it to nobody it was not sent to", async () => {
    record({ next_step: { ...step, offered_to: ["u-2"] }, lead: { ...LEAD, owner_name: "Bruno Next" } });
    expect(await screen.findByText("Bruno Next")).toBeInTheDocument();
    expect(screen.queryByText("No Owner Yet")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Take It" })).not.toBeInTheDocument();
  });
});

/* ═══════════════════════════════ the loop ═══════════════════════════════ */

describe("Done: what happened and what is next, in one write", () => {
  it("sends the activity and the new step together, with the task it completes", async () => {
    const onSaved = vi.fn();
    renderScreen(
      <DoneDialog open lead={LEAD} step={DOSSIER.next_step} taskId="9a1b2c3d-0000-4000-8000-000000000009" nextStepRequired onClose={() => {}} onSaved={onSaved} onArchive={() => {}} />,
    );
    fireEvent.change(screen.getByLabelText("What happened, in one line"), { target: { value: "Wants a rate to Bangui" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes("/leads/l1/next-step/done")).toHaveLength(1));
    const body = writes("/leads/l1/next-step/done")[0].body as Record<string, any>;
    expect(body.task_id).toBe("9a1b2c3d-0000-4000-8000-000000000009");
    expect(body.activity).toEqual({ kind: "CALL", body: "Wants a rate to Bangui" });
    expect(body.next_step.action).toBe("Call back");
    expect(body.next_step.due_at).toMatch(/^\d{4}-\d{2}-\d{2}T09:00$/);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("a company that owes a step is offered Archive, never 'nothing next'", () => {
    const onArchive = vi.fn();
    renderScreen(<DoneDialog open lead={LEAD} step={null} nextStepRequired onClose={() => {}} onSaved={() => {}} onArchive={onArchive} />);
    expect(screen.queryByText("Nothing next for now")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Archive Instead" }));
    expect(onArchive).toHaveBeenCalled();
  });

  it("a client with nothing open may finish with no next step", async () => {
    renderScreen(<DoneDialog open lead={LEAD} step={null} nextStepRequired={false} onClose={() => {}} onSaved={() => {}} onArchive={() => {}} />);
    fireEvent.click(screen.getByLabelText("Nothing next for now"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes("/next-step/done")).toHaveLength(1));
    expect((writes("/next-step/done")[0].body as Record<string, unknown>).next_step).toBeNull();
  });
});

/* ═══════════════════════════ the duplicate check ════════════════════════ */

describe("Capture Lead checks for the company as you type", () => {
  it("says the company is already here, and Open It opens it without creating one", async () => {
    routes.current = {
      "/leads/duplicates": {
        exact: [{ lead_id: "l1", client_id: "c1", company_name: "Cimencam", is_client: true, matched_on: ["company"], exact: true }],
        similar: [],
      },
      "/quote-requests/services": [],
    };
    const onOpenLead = vi.fn();
    renderScreen(<CaptureLeadDialog open onClose={() => {}} onOpenLead={onOpenLead} />);
    fireEvent.change(screen.getByLabelText(/Company or Person/), { target: { value: "Cimencam" } });
    expect(await screen.findByText("Already here: Cimencam", {}, { timeout: 2000 })).toBeTruthy();
    expect(calls.some((c) => c.path.startsWith("/leads/duplicates?") && c.path.includes("company_name=Cimencam"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Open It" }));
    await waitFor(() => expect(onOpenLead).toHaveBeenCalledWith("l1"));
    expect(calls.filter((c) => c.method === "POST" && c.path === "/leads")).toHaveLength(0);
  });

  it("asks for a company and one way to reach them, and nothing else", () => {
    routes.current = { "/leads/duplicates": { exact: [], similar: [] } };
    renderScreen(<CaptureLeadDialog open onClose={() => {}} onOpenLead={() => {}} />);
    const save = () => screen.getAllByRole("button", { name: "Capture Lead" }).at(-1)! as HTMLButtonElement;
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Company or Person/), { target: { value: "Tema Shipping" } });
    expect(save().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Phone or Email/), { target: { value: "ops@tema.example" } });
    expect(save().disabled).toBe(false);
    // More Details stays shut until asked for.
    expect(screen.queryByLabelText("RCCM")).toBeNull();
  });
});

/* ═══════════════════ the request and its costing ════════════════════════ */

describe("a request leads to the quotation Operations priced", () => {
  const ASK = { costing_request_id: "cr1", quote_request_id: "q1", status: "PRICED", costing_id: "k1", created_at: "2026-12-11T09:00:00Z", due_at: "2026-12-12T16:00:00Z" } as CostingRequest;
  const mount = (over: Partial<React.ComponentProps<typeof RequestSheet>> = {}) => {
    routes.current = { "/quote-requests/q1": REQUEST };
    const onCreateQuotation = vi.fn();
    const onRequestCosting = vi.fn();
    renderScreen(
      <RequestSheet
        requestId="q1"
        leadId="l1"
        quotations={[]}
        onClose={() => {}}
        onChanged={() => {}}
        onCreateQuotation={onCreateQuotation}
        onRequestCosting={onRequestCosting}
        {...over}
      />,
    );
    return { onCreateQuotation, onRequestCosting };
  };

  it("costing ready: Create Quotation, from that costing, and no blank one beside it", async () => {
    const { onCreateQuotation } = mount({ asks: [ASK] });
    fireEvent.click(await screen.findByRole("button", { name: "Create Quotation" }));
    expect(onCreateQuotation).toHaveBeenCalledWith("k1");
    expect(screen.queryByRole("button", { name: "New Quotation" })).toBeNull();
    expect(screen.getByText("Priced")).toBeTruthy();
  });

  it("nothing asked yet: Request Costing, for this request", async () => {
    const { onRequestCosting } = mount();
    fireEvent.click(await screen.findByRole("button", { name: "Request Costing" }));
    expect(onRequestCosting).toHaveBeenCalledWith("q1");
  });

  it("being priced: says so and when it is due, and asks for nothing twice", async () => {
    mount({ asks: [{ ...ASK, status: "IN_PROGRESS" }] });
    expect(await screen.findByText("Being Priced")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Create Quotation|Request Costing/ })).toBeNull();
  });

  it("reads the request again once its costing is asked, and shows what was answered (CST-05)", async () => {
    routes.current = { "/quote-requests/q1": { ...REQUEST, stage: "NEW", incoterm: "TBD" } };
    const props = { requestId: "q1", leadId: "l1", quotations: [], onClose: () => {}, onChanged: () => {} };
    const Page = () => {
      const [asks, setAsks] = React.useState<(typeof ASK)[]>([]);
      return (
        <>
          <button onClick={() => setAsks([{ ...ASK, status: "OPEN" }])}>asked</button>
          <RequestSheet {...props} asks={asks} />
        </>
      );
    };
    renderScreen(<Page />);
    expect(await screen.findByText("To be determined")).toBeTruthy();
    routes.current = {
      "/quote-requests/q1": { ...REQUEST, stage: "CONTACTED", incoterm: "CIF", origin_location: "Antwerp", destination_location: "Douala" },
    };
    fireEvent.click(screen.getByText("asked"));
    expect(await screen.findByText("Antwerp → Douala")).toBeTruthy();
    expect(screen.queryByText("To be determined")).toBeNull();
  });

  it("quoted: the quotation is one click away, by its number and where it stands", async () => {
    mount({ asks: [ASK], quotations: [{ quotation_id: "qt1", doc_number: "QTE-2026-0007", status: "SENT", total_ttc: 1, quote_request_id: "q1" }] });
    const link = await screen.findByRole("link", { name: "QTE-2026-0007 (Sent)" });
    expect(link.getAttribute("href")).toBe("/sales/quotations/qt1");
    expect(screen.queryByRole("button", { name: "Create Quotation" })).toBeNull();
  });
});

/* ═══════════════════════════ the stage bar ══════════════════════════════ */

describe("which of our companies answers a request (27/12/2026)", () => {
  const facts = async (over: Record<string, unknown>) => {
    routes.current = { "/quote-requests/q1": { ...REQUEST, ...over } };
    renderScreen(<RequestSheet requestId="q1" leadId="l1" quotations={[]} onClose={() => {}} onChanged={() => {}} />);
    await screen.findByText("Company");
    const read = (label: string) => screen.queryByText(label)?.nextElementSibling?.textContent ?? null;
    return { asked: read("Office Asked For"), company: read("Corporate Entity") };
  };

  it("says the office the client asked for, and the company the request is under", async () => {
    expect(await facts({ office_choice: "EUROPE", entity_name: "Atlas Europe 1", several_companies: true })).toEqual({ asked: "European Office", company: "Atlas Europe 1" });
  });

  it("says so when they left it to the team", async () => {
    expect(await facts({ office_choice: "TEAM", entity_name: "Atlas 1", several_companies: true })).toEqual({ asked: "Left to the team to choose", company: "Atlas 1" });
  });

  it("says nothing of an office when nobody was asked, and nothing of the company when there is only one", async () => {
    expect(await facts({ office_choice: null, entity_name: "Atlas 1", several_companies: false })).toEqual({ asked: null, company: null });
  });
});

describe("the stage bar", () => {
  it("moves a working stage on a click", async () => {
    routes.current = { "/quote-requests/q1": REQUEST };
    renderScreen(<RequestSheet requestId="q1" leadId="l1" quotations={[]} onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Meeting" }));
    await waitFor(() => expect(writes("/quote-requests/q1/stage")).toHaveLength(1));
    expect(writes("/quote-requests/q1/stage")[0].body).toEqual({ stage: "MEETING" });
  });

  it("Lost asks why, then asks to be sure, and sends the reason", async () => {
    routes.current = { "/quote-requests/q1": REQUEST };
    renderScreen(<RequestSheet requestId="q1" leadId="l1" quotations={[]} onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Lost" }));
    const markLost = () => screen.getAllByRole("button", { name: "Mark Lost" }).at(-1)! as HTMLButtonElement;
    expect(markLost().disabled).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: "Competitor" }));
    fireEvent.change(screen.getByLabelText("In One Line"), { target: { value: "Went with their usual agent" } });
    fireEvent.click(markLost());
    const confirm = await screen.findByRole("alertdialog").catch(() => screen.findByText("Mark SQ-2026-0042 Lost?"));
    expect(confirm).toBeTruthy();
    expect(writes("/stage")).toHaveLength(0);
    fireEvent.click(markLost());
    await waitFor(() => expect(writes("/quote-requests/q1/stage")).toHaveLength(1));
    expect(writes("/quote-requests/q1/stage")[0].body).toEqual({
      stage: "LOST",
      lost_reason_code: "COMPETITOR",
      lost_reason: "Went with their usual agent",
    });
  });

  it("Mark Won says it opens the operations file before it does", async () => {
    routes.current = { "/quote-requests/q1": REQUEST };
    renderScreen(<RequestSheet requestId="q1" leadId="l1" quotations={[]} onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark Won" }));
    expect(await screen.findByText("Mark SQ-2026-0042 Won?")).toBeTruthy();
    expect(screen.getByText(/Opens an operations file for Cimencam\. Makes Cimencam a client\./)).toBeTruthy();
    expect(writes("/mark-won")).toHaveLength(0);
    fireEvent.click(screen.getAllByRole("button", { name: "Mark Won" }).at(-1)!);
    await waitFor(() => expect(writes("/quote-requests/q1/mark-won")).toHaveLength(1));
  });

  it("says which file opened, and says so when it could not (E2E-42)", async () => {
    routes.current = {
      "/quote-requests/q1": REQUEST,
      "/quote-requests/q1/mark-won": { dossier_id: null, file_pending: { code: "COMPLIANCE_BLOCKED", message: "This client is blocked by Compliance." } },
    };
    renderScreen(<RequestSheet requestId="q1" leadId="l1" quotations={[]} onClose={() => {}} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole("button", { name: "Mark Won" }));
    await screen.findByText("Mark SQ-2026-0042 Won?");
    fireEvent.click(screen.getAllByRole("button", { name: "Mark Won" }).at(-1)!);
    expect(await screen.findByText("This client is blocked by Compliance.")).toBeTruthy();
  });

  it("a won request with no file offers Open File, and asks for the company only when the server must know (E2E-42)", async () => {
    routes.current = { "/quote-requests/q1": { ...REQUEST, stage: "WON", dossier_id: null } };
    refuse.current = { "/quote-requests/q1/open-file": { status: 422, code: "ENTITY_REQUIRED", message: "Choose the company" } };
    renderScreen(<RequestSheet requestId="q1" leadId="l1" quotations={[]} onClose={() => {}} onChanged={() => {}} />);
    expect(await screen.findByText("This request is won, and its operations file is not open yet.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Open File" }));
    await waitFor(() => expect(writes("/quote-requests/q1/open-file")).toHaveLength(1));
    expect(writes("/quote-requests/q1/open-file")[0].body).toEqual({});
    expect(await screen.findByRole("combobox", { name: /Corporate Entity/ })).toBeTruthy();
  });

  it("a won request whose file is open goes to the file instead", async () => {
    routes.current = { "/quote-requests/q1": { ...REQUEST, stage: "WON", dossier_id: "d1" } };
    renderScreen(<RequestSheet requestId="q1" leadId="l1" quotations={[]} onClose={() => {}} onChanged={() => {}} />);
    await screen.findByRole("list", { name: "Stage" });
    expect(screen.queryByRole("button", { name: "Open File" })).toBeNull();
    expect(screen.queryByText("This request is won, and its operations file is not open yet.")).toBeNull();
  });

  it("Won is a state the bar shows, never a button on it; a settled request reads only", () => {
    const onMove = vi.fn();
    renderScreen(<StageBar stage="WON" onMove={onMove} onLost={() => {}} />);
    const bar = screen.getByRole("list", { name: "Stage" });
    expect(within(bar).queryByRole("button", { name: "Won" })).toBeNull();
    for (const b of within(bar).getAllByRole("button")) expect((b as HTMLButtonElement).disabled).toBe(true);
  });

  it("Lost needs the approve grant: without it the bar still moves but cannot lose", () => {
    renderScreen(<StageBar stage="NEW" onMove={() => {}} onLost={() => {}} canLose={false} />);
    expect((screen.getByRole("button", { name: "Lost" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Contacted" }) as HTMLButtonElement).disabled).toBe(false);
  });
});

/* ═══════════════════════════ deep links ═════════════════════════════════ */

function Where() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}

describe("deep links", () => {
  it("?done=<task_id> opens Done for that task, and the parameter goes", async () => {
    routes.current = { "/leads/l1/360": DOSSIER };
    renderScreen(
      <>
        <LeadRecordView leadId="l1" />
        <Where />
      </>,
      { path: "/sales/leads/l1?done=9a1b2c3d-0000-4000-8000-000000000009" },
    );
    expect(await screen.findByText("What Happened?", { selector: "legend" })).toBeTruthy();
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/sales/leads/l1"));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(writes("/leads/l1/next-step/done")).toHaveLength(1));
    expect((writes("/leads/l1/next-step/done")[0].body as Record<string, unknown>).task_id).toBe("9a1b2c3d-0000-4000-8000-000000000009");
  });

  it("?request=<id> opens the request over the company", async () => {
    routes.current = { "/leads/l1/360": DOSSIER, "/quote-requests/q1": REQUEST };
    renderScreen(<LeadRecordView leadId="l1" />, { path: "/sales/leads/l1?request=q1" });
    expect(await screen.findByRole("list", { name: "Stage" })).toBeTruthy();
    expect(screen.getAllByText("SQ-2026-0042").length).toBeGreaterThan(0);
  });

  it("names and sends the REQUEST's company, never the one open beside it (E2E-45)", async () => {
    routes.current = {
      "/quote-requests/q1": { ...REQUEST, lead_id: "l2", lead_company_name: "Kribi Timber", lead_client_id: "c2" },
      "/quotations": { quotation_id: "qt1" },
    };
    const onOtherCompany = vi.fn();
    renderScreen(
      <RequestSheet requestId="q1" leadId="l1" quotations={[]} onClose={() => {}} onChanged={() => {}} onOtherCompany={onOtherCompany} />,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Mark Won" }));
    expect(await screen.findByText(/Opens an operations file for Kribi Timber\.$/)).toBeTruthy();
    expect(screen.queryByText(/Cimencam/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(onOtherCompany).toHaveBeenCalledWith({ lead_id: "l2", company_name: "Kribi Timber" }));
    fireEvent.click(screen.getByRole("button", { name: "New Quotation" }));
    await waitFor(() => expect(writes("/quotations")).toHaveLength(1));
    expect(writes("/quotations")[0].body).toEqual({ lead_id: "l2", client_id: "c2", quote_request_id: "q1" });
  });

  it("?request=<id> with no company opens the request's own company, not the first of the list (E2E-45)", async () => {
    const other = { ...LEAD, lead_id: "l2", company_name: "Kribi Timber" };
    routes.current = {
      "/leads": [LEAD, { ...LEAD, lead_id: "l3", company_name: "Third Company" }],
      "/leads/l1/360": DOSSIER,
      "/leads/l2/360": { ...DOSSIER, lead: other },
      "/quote-requests/q1": { ...REQUEST, lead_id: "l2", lead_company_name: "Kribi Timber" },
    };
    renderScreen(
      <>
        <LeadsPage />
        <Where />
      </>,
      { path: "/sales/leads?request=q1" },
    );
    // Not on this page of the list, and opened all the same. (`hidden`: the
    // request's own panel is a modal, so the record behind it is out of reach.)
    expect(await screen.findByRole("heading", { name: "Kribi Timber", hidden: true })).toBeTruthy();
    expect(calls.some((c) => c.path === "/leads/l1/360")).toBe(false);
    expect(await screen.findByRole("button", { name: "Mark Won" })).toBeTruthy();
  });

  it("with no request in the address, the list still opens its first company", async () => {
    routes.current = { "/leads": [LEAD], "/leads/l1/360": DOSSIER };
    renderScreen(<LeadsPage />, { path: "/sales/leads" });
    expect(await screen.findByRole("heading", { name: "Cimencam" })).toBeTruthy();
    expect(calls.some((c) => c.path.startsWith("/quote-requests/"))).toBe(false);
  });

  it("an old request link opens the request on its company", async () => {
    routes.current = { "/quote-requests/q1": REQUEST };
    renderScreen(
      <Routes>
        <Route path="/sales/quote-requests/:quoteRequestId" element={<RequestLinkPage />} />
        <Route path="*" element={<Where />} />
      </Routes>,
      { path: "/sales/quote-requests/q1" },
    );
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/sales/leads/l1?request=q1"));
  });

  it("an old opportunity link opens the request it became", async () => {
    routes.current = { "/quote-requests": { rows: [REQUEST], total: 1 } };
    renderScreen(
      <Routes>
        <Route path="/sales/opportunities/:opportunityId" element={<OpportunityLinkPage />} />
        <Route path="*" element={<Where />} />
      </Routes>,
      { path: "/sales/opportunities/op1" },
    );
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/sales/leads/l1?request=q1"));
    expect(calls.some((c) => c.path.includes("converted_opportunity_id=op1"))).toBe(true);
  });

  it("old notification refs resolve through the shared route map", () => {
    expect(entityRoute.urlFor("opportunity:op1")).toBe("/sales/opportunities/op1");
    expect(entityRoute.urlFor("quote_request:q1")).toBe("/sales/quote-requests/q1");
    expect(entityRoute.urlFor("lead:l1")).toBe("/sales/leads/l1");
  });

  it("a lead's step completed in My Workspace goes to the lead's Done", () => {
    expect(leadDoneUrl({ task_id: "t9", entity_type: "lead", entity_id: "l1" }, "DONE")).toBe("/sales/leads/l1?done=t9");
    expect(leadDoneUrl({ task_id: "t9", entity_type: "lead", entity_id: "l1" }, "IN_PROGRESS")).toBeNull();
    expect(leadDoneUrl({ task_id: "t9", entity_type: "dossier", entity_id: "d1" }, "DONE")).toBeNull();
  });

  it("New Quotation makes a draft for a prospect too, from the company row and the request", () => {
    expect(seedBody({ leadId: "l1", requestId: "q1" })).toEqual({ lead_id: "l1", client_id: null, quote_request_id: "q1" });
    expect(seedBody({ leadId: "l1", clientId: "c1" })).toEqual({ lead_id: "l1", client_id: "c1", quote_request_id: null });
  });
});

/* ═══════════════════════════ axe, for the dialogs ═══════════════════════ */

/**
 * The request sheet and the three dialogs portal outside a screen's container,
 * which is all `screens.axe.test.tsx` scans; so they are scanned here, against
 * the whole document, open and populated.
 */
describe("the Lead 360's dialogs are axe-clean", () => {
  const scanDoc = async () => expect(await axe(document.body)).toHaveNoViolations();

  it("Capture Lead, with More Details open and a duplicate showing", async () => {
    routes.current = {
      "/leads/duplicates": { exact: [{ lead_id: "l1", client_id: null, company_name: "Cimencam", is_client: false, matched_on: ["company"], exact: true }], similar: [] },
    };
    renderScreen(<CaptureLeadDialog open onClose={() => {}} onOpenLead={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: "More Details" }));
    fireEvent.change(screen.getByLabelText(/Company or Person/), { target: { value: "Cimencam" } });
    await screen.findByText("Already here: Cimencam", {}, { timeout: 2000 });
    await scanDoc();
  });

  it("Done", async () => {
    renderScreen(<DoneDialog open lead={LEAD} step={DOSSIER.next_step} nextStepRequired onClose={() => {}} onSaved={() => {}} onArchive={() => {}} />);
    await scanDoc();
  });

  it("Schedule Meeting", async () => {
    renderScreen(<ScheduleMeetingDialog open lead={LEAD} requests={DOSSIER.requests} onClose={() => {}} onSaved={() => {}} />);
    await scanDoc();
  });

  it("the request sheet, with its stage bar", async () => {
    routes.current = { "/quote-requests/q1": REQUEST, "/quote-requests/q1/attachments": [] };
    renderScreen(<RequestSheet requestId="q1" leadId="l1" quotations={[]} onClose={() => {}} onChanged={() => {}} />);
    await screen.findByRole("list", { name: "Stage" });
    await scanDoc();
  });
});

/* ═══════════════════ the header: one main button, the rest behind ⋯ ═════════ */

describe("the record's header", () => {
  it("shows no avatar, the mail icon, one Next Move and the rest behind ⋯", async () => {
    routes.current = { "/leads/l1/360": { ...DOSSIER, lead: { ...LEAD, email: "ops@cimencam.test" } }, "/costing-requests/for-lead/l1": [] };
    const { container } = renderScreen(<LeadRecordView leadId="l1" />, { path: "/sales/leads/l1" });
    await screen.findByRole("heading", { name: "Cimencam" });
    // An open request with nothing asked: the move is to have it priced.
    expect(await screen.findByRole("button", { name: "Request Costing" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Email" })).toBeTruthy();
    for (const name of ["New Request", "Log Activity", "Schedule Meeting", "New Quotation"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(screen.getByRole("button", { name: "Company Actions" })).toBeTruthy();
    // No initials circle: a company has no picture.
    expect(container.querySelector("[data-avatar]")).toBeNull();
    expect(screen.queryByText("C", { selector: "span" })).toBeNull();
  });

  describe("a costing on the timeline (LED-07)", () => {
    const line = (over: Record<string, unknown> = {}) => ({
      type: "costing", kind: "REQUESTED", at: "2026-12-10T09:00:00Z", author_name: "Ama", quote_request_id: "q1",
      ref: { type: "costing_request", id: "cr1" },
      notice: { at: "2026-12-10T09:00:00Z", told: ["Ben", "Carla", "Didi", "Eva", "Fred"], missed: [] },
      remind: { last_at: null, last_by: null, from: null },
      ...over,
    });
    let reminder: Record<string, unknown> = {};
    beforeEach(() => (reminder = { reminded: 1, reminded_names: ["Ben"], you: false }));
    const show = (item: Record<string, unknown>) => {
      routes.current = { "/leads/l1/360": { ...DOSSIER, activity: [item] }, "/costing-requests/for-lead/l1": [], "/costing-requests/cr1/remind": reminder };
      renderScreen(<LeadRecordView leadId="l1" />);
    };

    it("one line says who asked, who was told and when, and Remind chases whoever has it", async () => {
      show(line());
      expect(await screen.findByText(/^Asked by Ama · Told Ben, Carla, Didi and 2 more on 10 Dec 2026, \d\d:\d\d · SQ-2026-0042$/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: "Remind" }));
      await waitFor(() => expect(writes("/costing-requests/cr1/remind")).toHaveLength(1));
      expect(await screen.findByText("Reminder sent to Ben.")).toBeInTheDocument();
    });

    it("whoever presses and may price it too hears that they get none of their own (REQ-2)", async () => {
      reminder = { reminded: 1, reminded_names: ["Ben"], you: true };
      show(line());
      fireEvent.click(await screen.findByRole("button", { name: "Remind" }));
      expect(await screen.findByText(/Reminder sent to Ben\. You can price it too/)).toBeInTheDocument();
    });

    it("a reminder that reached nobody is not announced as sent", async () => {
      reminder = { reminded: 0, reminded_names: [], you: false };
      show(line());
      fireEvent.click(await screen.findByRole("button", { name: "Remind" }));
      expect(await screen.findByText(/The reminder reached nobody/)).toBeInTheDocument();
    });

    it("says when it was last used and from when it works again", async () => {
      const soon = new Date(Date.now() + 3600000).toISOString();
      show(line({ remind: { last_at: "2026-12-10T11:00:00Z", last_by: "Ben", from: soon } }));
      expect(await screen.findByText(/^Last reminded 10 Dec 2026, \d\d:\d\d by Ben · Again from /)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Remind" })).toBeDisabled();
    });

    it("names anyone nobody could reach, and a priced costing has no Remind", async () => {
      show(line({ kind: "PRICED", author_name: "Ben", notice: { at: "2026-12-10T09:00:00Z", told: ["Ama"], missed: ["Carla"] }, remind: null }));
      expect(await screen.findByText(/^Priced by Ben · Told Ama on /)).toBeInTheDocument();
      expect(screen.getByText("Not reached: Carla")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Remind" })).toBeNull();
    });
  });

  it("a priced costing makes the move Create Quotation", async () => {
    routes.current = {
      "/leads/l1/360": DOSSIER,
      "/costing-requests/for-lead/l1": [
        { costing_request_id: "cr1", quote_request_id: "q1", status: "PRICED", costing_id: "k1", created_at: "2026-12-11T09:00:00Z", due_at: "2026-12-12T16:00:00Z" },
      ],
    };
    renderScreen(<LeadRecordView leadId="l1" />, { path: "/sales/leads/l1?tab=Requests" });
    expect(await screen.findByRole("button", { name: "Create Quotation" })).toBeTruthy();
    expect(await screen.findByText("Priced")).toBeTruthy();
  });
});

describe("Request Costing", () => {
  it("sends the request, the deadline and the file fields to Operations in one write", async () => {
    routes.current = { "/costing-requests/file-form": { form: null, values: { incoterm: "FOB" } }, "/costing-requests/officers": [] };
    const { RequestCostingDialog } = await import("./request-costing-dialog");
    const onSaved = vi.fn();
    const QID = "5f0c2a8e-1d3b-4c6a-9e7f-0a1b2c3d4e5f";
    renderScreen(<RequestCostingDialog open requests={[{ quote_request_id: QID, public_ref: "SQ-2026-0042", stage: "NEW" }]} onClose={() => {}} onSaved={onSaved} />);
    await screen.findByText("This service asks for no file details.");
    fireEvent.click(screen.getByRole("button", { name: "Send to Operations" }));
    await waitFor(() => expect(writes("/costing-requests")).toHaveLength(1));
    const body = writes("/costing-requests")[0].body as Record<string, unknown>;
    expect(body.quote_request_id).toBe(QID);
    expect(String(body.due_at)).toMatch(/^\d{4}-\d{2}-\d{2}T17:00$/);
    expect(body.assigned_to).toBeNull();
    expect(body.file_details).toEqual({ incoterm: "FOB" });
  });
});
