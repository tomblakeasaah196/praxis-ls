/**
 * Corporate entities → Documents: the attachment UI, asserted against the real
 * dossier rather than against the component in isolation.
 *
 * WHY SEPARATELY FROM `scan-attachment.test.tsx`. That file proves the control
 * behaves; this one proves the entity register actually MOUNTS it, on the tab
 * where an operator would look for it, and that the row reflects what the file
 * did to the record. A shared component with no call site is exactly the failure
 * mode `check-docs.mjs` exists to prevent, one layer up.
 *
 * It also pins the thing the tab is most often misread for. The attachment lives
 * on the ROW, so an entity with no documents yet shows no upload control at all
 * — the file is attached after the record is created, deliberately (a
 * certificate you are holding must be recordable before it has been scanned).
 * That is a real property of the screen, not an oversight, and the empty state
 * has to say so; if someone deletes that sentence, this fails.
 */
import { describe, it, expect, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";

import {
  apiClientMock,
  authContextMock,
  renderScreen,
} from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import * as apiClient from "@/lib/api-client";
import { EntityDossier } from "./entity-360";

const BASE = {
  entity: {
    entity_id: "e1",
    code: "SLAS",
    legal_name: "Smart Logistics & Services Ltd",
    legal_form: "SARL",
    country_code: "CM",
    registration_status: "ACTIVE",
    is_active: true,
    default_currency: "XAF",
  },
  structure: {
    parent_entity_id: null,
    relationship_type: null,
    ownership_percent: null,
    consolidates: false,
    is_group_parent: true,
    ancestors: [],
    children: [],
  },
  people: [],
  contacts: [],
  addresses: [],
  registrations: [],
  establishments: [
    {
      establishment_id: "es1",
      name: "Siège social",
      kind: "HEAD_OFFICE",
      city: "Douala",
    },
  ],
  documents: [],
  tax_registrations: [],
  tax_obligations: [],
  treasury_accounts: [],
  treasury_is_read_only: true,
  cap_table: {
    as_of: "2026-07-01",
    holder_count: 0,
    total_percent: 0,
    total_shares: 0,
    issued_capital: 0,
    balanced: true,
    findings: [],
  },
  usage: {
    journal_entries: 0,
    employees: 0,
    treasury_accounts: 0,
    subsidiaries: 0,
  },
  readiness: { ready: true, missing: [] },
  expiring_registrations: [],
  can_see_governance: true,
  // PR-01: the write gates read this. These tests exercise the edit surfaces
  // (Add/Edit/Remove/Add role), so the fixture carries the full set rather
  // than the read-only default the component falls back to when absent.
  capabilities: {
    view: true,
    edit: true,
    approve: true,
    public_story: true,
  },
  letterhead_config: null,
  letterhead_source: {},
  letterhead_preview: {
    language: "fr",
    paper_size: "A4",
    logo_position: "LEFT",
    header: {},
    footer: {},
    payment_block: { source: "none", accounts: [] },
    identifiers: [],
    empty_blocks: [],
  },
  renewals: {
    as_of: "2026-07-01",
    items: [],
    counts: { expired: 0, due: 0, approaching: 0 },
  },
};

const PAPER_ONLY = {
  document_id: "d1",
  document_type_id: "dt1",
  document_type_name: "Certificate of incorporation",
  title: "Certificat d'incorporation",
  document_number: "RC/DLA/2021/B/206",
  country_code: "CM",
  expires_on: null,
  physical_ref: "Box A-12",
  scan_status: "PENDING",
  vault_id: null,
  is_active: true,
};
const SCANNED = {
  ...PAPER_ONLY,
  document_id: "d2",
  title: "Attestation de non-redevance",
  scan_status: "SCANNED",
  vault_id: "vault-1",
  physical_ref: null,
};

const routes = (documents: unknown[]) => ({
  "/entities/e1/360": { ...BASE, documents },
  "/party-document-types": [
    {
      document_type_id: "dt1",
      code: "INCORPORATION",
      name: "Certificate of incorporation",
    },
  ],
});

const openDocuments = async (documents: unknown[]) => {
  const user = userEvent.setup();
  renderScreen(<EntityDossier entityId="e1" onEdit={() => {}} />, {
    routes: routes(documents),
  });
  await user.click(await screen.findByRole("button", { name: /^documents$/i }));
  return user;
};

describe("Corporate entities · Documents — attaching a file", () => {
  it("offers a file input on a paper-only row, accepting a PDF or an image", async () => {
    const user = await openDocuments([PAPER_ONLY]);

    // The row shows an `Attach scan` button; it opens the shared upload engine
    // in a modal, which is where the real file input sits.
    await user.click(await screen.findByRole("button", { name: "Attach scan" }));
    const input = await screen.findByLabelText("File");
    expect(input).toHaveAttribute("type", "file");
    // The formats the vault stores a scan as. Anything else is a different kind
    // of document and does not belong on a certificate row.
    expect(input.getAttribute("accept")).toBe(
      "application/pdf,image/png,image/jpeg,image/webp",
    );
  });

  it("offers the file back once one is attached, and stops calling it missing", async () => {
    await openDocuments([SCANNED]);

    expect(
      await screen.findByRole("button", { name: "View" }),
    ).toBeInTheDocument();
    // Replace is now an icon button beside View that opens the same upload
    // modal — the real file input lives inside, not inline in the row.
    expect(
      screen.getByRole("button", { name: "Replace" }),
    ).toBeInTheDocument();
    // The pill follows `scan_status`, which the API advances by itself once
    // `vault_id` lands — no second control, and nothing left saying "Paper".
    const row = screen
      .getByText("Attestation de non-redevance")
      .closest("tr") as HTMLElement;
    expect(within(row).getByText("Scanned")).toBeInTheDocument();
    expect(within(row).queryByText("Paper")).toBeNull();
  });

  it("tells an operator with no documents yet where the file goes", async () => {
    await openDocuments([]);

    // No row yet, so no row-level attachment control — the empty state has to
    // point at where the file goes (the Add document form, or the row later)
    // instead of leaving the tab looking like a dead end.
    expect(screen.queryByLabelText("Attach scan")).toBeNull();
    expect(
      await screen.findByText(/attach it later from the row/i),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /add document/i }),
    ).toBeInTheDocument();
  });
});

describe("Corporate entities · Documents — the Add document form", () => {
  const openForm = async () => {
    const user = await openDocuments([]);
    await user.click(
      await screen.findByRole("button", { name: /add document/i }),
    );
    expect(
      await screen.findByRole("heading", { name: "Add Document" }),
    ).toBeInTheDocument();
    return user;
  };

  it("drops the API jargon and the Scan-due field", async () => {
    await openForm();
    expect(screen.queryByText(/left unset/i)).toBeNull();
    expect(screen.queryByText(/scan due/i)).toBeNull();
  });

  it("system-generates the reference number, shows dates day-first, and takes the file inline", async () => {
    await openForm();

    expect(screen.getByLabelText(/^Reference Number/i)).toHaveValue(
      "Assigned on save",
    );
    expect(screen.getByLabelText(/^Reference Number/i)).toHaveAttribute(
      "readonly",
    );
    // The read-only "Assigned on save" says it; the sentence restating it
    // under the box was deleted (E-16, the prose ladder's first rung).

    // "Issued on" carries no hint, so its label text is exactly the field name.
    expect(screen.getByLabelText("Issued On")).toHaveAttribute(
      "placeholder",
      "dd/mm/yyyy",
    );

    const file = screen.getByLabelText("Document File");
    expect(file).toHaveAttribute("type", "file");
    expect(file.getAttribute("accept")).toBe(
      "application/pdf,image/png,image/jpeg,image/webp",
    );
  });
});

/*
 * ── PR-07 (CE-11): the in-between state, visible ───────────────────────────
 *
 * The attach flow is three requests — create the record, upload the file,
 * PATCH `vault_id` — and for years both "no file picked" and "file uploaded,
 * link PATCH failed" rendered as the same PENDING pill. The register now
 * carries `scan_stored_unlinked` on the row, and this is the state that pill
 * could not name: the bytes exist, the link does not, and the reconciliation
 * will finish it.
 */
describe("Corporate entities · Documents — the stored-but-unlinked scan", () => {
  const WAITING = {
    ...PAPER_ONLY,
    document_id: "d3",
    title: "Licence douanière",
    scan_stored_unlinked: true,
  };

  it("names the state on the row instead of rendering it as 'no scan yet'", async () => {
    await openDocuments([WAITING, PAPER_ONLY]);

    const waitingRow = screen.getByText("Licence douanière").closest("tr") as HTMLElement;
    expect(within(waitingRow).getByText("File stored: link pending")).toBeInTheDocument();
    // The pill is a link-state, not a scan-state: the scan column still says
    // Pending, because no scan is LINKED yet — that is the honest pair.
    expect(within(waitingRow).getByText("Pending")).toBeInTheDocument();

    // A plain paper-only row is NOT waiting on a link, and must not say it is.
    const paperRow = screen.getByText("Certificat d'incorporation").closest("tr") as HTMLElement;
    expect(within(paperRow).queryByText("File stored: link pending")).toBeNull();
  });

  it("explains that the reconciliation finishes the link, so nobody re-uploads", async () => {
    await openDocuments([WAITING]);

    expect(
      screen.getByTitle(/finishes automatically on the next reconciliation/i),
    ).toBeInTheDocument();
  });
});

/*
 * ── E-11: after the first save, the dialog is the created row ──────────────
 *
 * The record is created before its file is uploaded. When the upload failed,
 * the dialog stayed an ADD form, so pressing Save again to retry created a
 * second document. It now becomes the edit of the one it created.
 */
describe("Corporate entities · Documents — a failed upload after the create", () => {
  it("turns the dialog into Edit Document and retries on the same record", async () => {
    const writes: { path: string; method: string }[] = [];
    const readThrough = apiClient.tenant;
    vi.spyOn(apiClient, "tenant").mockImplementation((async (
      path: string,
      init?: { method?: string },
    ) => {
      const method = init?.method || "GET";
      if (method !== "GET") {
        writes.push({ path, method });
        return { ...PAPER_ONLY, document_id: "d9", document_number: "DOC-9" };
      }
      return (readThrough as (p: string, i?: unknown) => Promise<unknown>)(path, init);
    }) as typeof apiClient.tenant);
    vi.spyOn(apiClient, "tenantWithProgress").mockRejectedValue(
      new Error("The storage service refused the file."),
    );
    try {
      const user = await openDocuments([]);
      await user.click(await screen.findByRole("button", { name: /add document/i }));
      await screen.findByRole("heading", { name: "Add Document" });
      choose(
        screen.getByLabelText(/^Document Type/i),
        "dt1",
      );
      await user.upload(
        screen.getByLabelText("Document File"),
        new File(["%PDF-1.4"], "statutes.pdf", { type: "application/pdf" }),
      );
      await user.click(screen.getByRole("button", { name: /^save$/i }));

      expect(
        await screen.findByRole("heading", { name: "Edit Document" }),
      ).toBeInTheDocument();
      expect(writes).toEqual([{ path: "/entities/e1/documents", method: "POST" }]);
      // No "Save & Add Another" once the record exists.
      expect(screen.queryByRole("button", { name: /add another/i })).toBeNull();

      await user.click(screen.getByRole("button", { name: /^save$/i }));
      await waitFor(() => expect(writes).toHaveLength(2));
      expect(writes[1]).toEqual({ path: "/entities/e1/documents/d9", method: "PATCH" });
    } finally {
      vi.restoreAllMocks();
    }
  });
});
