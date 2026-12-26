import { describe, it, expect, vi, beforeEach } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";
import { MemoryRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

/**
 * Settings › Document Templates (audit 15/12/2026).
 *
 * Pinned: the controls show what prints, not fixed values (DT-08); the preview
 * names the company it shows (DT-04); an entity saves its own edits and can go
 * back to the default (DT-07); Generate PDF downloads the preview and never
 * vaults (DT-01, DT-09); a view-only role is offered no Save (DT-10); leaving
 * unsaved edits asks first and Save says so (DT-14).
 */

type Body = Record<string, unknown>;
const ENTITY = "11111111-1111-4111-8111-111111111111";
const calls: { path: string; method?: string; body?: Body }[] = [];
const downloads: { path: string; body: Body }[] = [];
let mayEdit = true;
let override: Body | null = null;
/** What the admin console allows, by document type (LAN-01). */
let languages: Record<string, string[]> = {};
const success = vi.fn();

vi.mock("@/lib/api-client", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api-client")>("@/lib/api-client");
  return {
    ...actual,
    tenant: vi.fn(async (path: string, opts?: { method?: string; body?: Body }) => {
      calls.push({ path, method: opts?.method, body: opts?.body });
      if (path === "/document-templates/languages") return { types: languages, families: {} };
      if (path === "/document-templates") {
        return [
          { docType: "FINAL_INVOICE", title: { en: "Invoice" }, module: "finance", fields: [] },
          { docType: "QUOTATION", title: { en: "Quotation" }, module: "commercial", fields: [] },
        ];
      }
      if (path.includes("/config") && opts?.method === "PUT") return { ok: true };
      if (path.includes("/config")) {
        return {
          tenant_default: { footer_text: "Thanks" },
          entity_override: path.includes("entity_id") ? override : null,
          inherited: { accent: "#1a7f37", paper: "Letter", margin_mm: 18, logo: { show: true }, show: { bank: false } },
          language_rule: null,
        };
      }
      if (path.includes("/records")) return [{ id: "rec-1", label: "FCT-2026-0042" }];
      if (path.includes("/preview")) {
        return { html: "<p>doc</p>", sample: false, entity: { entity_id: ENTITY, legal_name: "Record Co" }, entity_source: "record" };
      }
      return null;
    }),
    tenantDownloadPost: vi.fn(async (path: string, body: Body) => {
      downloads.push({ path, body });
    }),
  };
});
vi.mock("@/lib/use-resource", async () => {
  const actual = await vi.importActual<typeof import("@/lib/use-resource")>("@/lib/use-resource");
  return { ...actual, useList: () => ({ rows: [{ entity_id: ENTITY, legal_name: "Record Co" }] }) };
});
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return { ...actual, useCan: () => (action: string) => (action === "view" ? true : mayEdit) };
});
vi.mock("@/components/tabbed-hub", () => ({ HubCrumb: () => null, HubTabs: () => null }));
vi.mock("@/components/ui/toast", () => ({ useToast: () => ({ success, error: vi.fn() }) }));

import { TemplateStudioPage } from "./document-templates-page";

beforeEach(() => {
  calls.length = 0;
  downloads.length = 0;
  mayEdit = true;
  override = null;
  languages = {};
  success.mockReset();
});

const mount = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>
        <TemplateStudioPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );

const loaded = () => waitFor(() => expect(screen.getByLabelText("Paper")).toHaveAttribute("value", "Letter"));

describe("the Document Templates screen", () => {
  it("shows the values that print and names the company in the preview", async () => {
    mount();
    await loaded();
    expect(screen.getByLabelText("Accent Colour")).toHaveValue("#1a7f37");
    expect(screen.getByRole("checkbox", { name: "Bank Details" })).not.toBeChecked();
    expect(await screen.findByText("Shows Record Co, the record's own company.")).toBeInTheDocument();
    // Tax breakdown and Logo Align printed nothing and are gone (DT-06).
    expect(screen.queryByText(/Tax breakdown/i)).toBeNull();
    expect(screen.queryByText(/Logo Align/i)).toBeNull();
  });

  it("asks for a language only where the company is allowed two (LAN-01)", async () => {
    mount();
    await loaded();
    expect(screen.getByLabelText("Language")).toBeInTheDocument();
    cleanup();
    languages = { FINAL_INVOICE: ["en"] };
    mount();
    await loaded();
    await waitFor(() => expect(screen.queryByLabelText("Language")).toBeNull());
  });

  it("names the Margin box, which read as its value (\"16\") to a screen reader", async () => {
    mount();
    await loaded();
    expect(screen.getByRole("spinbutton", { name: "Margin (mm)" })).toBeInTheDocument();
  });

  it("downloads the preview from the studio route and never vaults it", async () => {
    mount();
    await loaded();
    await userEvent.click(screen.getByRole("button", { name: "Generate PDF" }));
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0].path).toBe("/document-templates/FINAL_INVOICE/studio-pdf");
    expect(calls.some((c) => c.path.endsWith("/generate"))).toBe(false);
  });

  it("an entity saves its own edits, and Use the Default clears them", async () => {
    override = { paper: "A4" };
    mount();
    await loaded();
    choose(screen.getByLabelText("Preview as entity"), ENTITY);
    await waitFor(() => expect(screen.getByLabelText("Paper")).toHaveAttribute("value", "A4"));
    choose(screen.getByLabelText("Paper"), "Letter");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(success).toHaveBeenCalledWith("Template saved"));
    const put = calls.find((c) => c.method === "PUT");
    expect(put?.body).toEqual({ entity_id: ENTITY, config: { paper: "Letter" } });

    await userEvent.click(screen.getByRole("button", { name: "Use the Default" }));
    await screen.findByText("Use the default for this entity?");
    const buttons = screen.getAllByRole("button", { name: "Use the Default" });
    await userEvent.click(buttons[buttons.length - 1]);
    await waitFor(() => expect(calls.filter((c) => c.method === "PUT")).toHaveLength(2));
    expect(calls.filter((c) => c.method === "PUT")[1].body).toEqual({ entity_id: ENTITY, config: {} });
  });

  it("a view-only role is offered no Save and cannot edit", async () => {
    mayEdit = false;
    mount();
    await loaded();
    expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
    expect(screen.getByLabelText("Paper")).toBeDisabled();
  });

  it("leaving unsaved edits asks first", async () => {
    mount();
    await loaded();
    choose(screen.getByLabelText("Paper"), "A4");
    choose(screen.getByLabelText("Document"), "QUOTATION");
    expect(await screen.findByText("Discard unsaved changes?")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Keep Editing" }));
    expect(screen.getByLabelText("Document")).toHaveAttribute("value", "FINAL_INVOICE");
  });
});
