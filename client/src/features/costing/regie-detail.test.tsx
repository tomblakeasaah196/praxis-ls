/**
 * Régie retirement — the proof box is a document, not a uuid to paste.
 *
 * THE LAST PASTE-A-UUID PROOF CAPTURE in the finance domain (guide §8.3).
 * It used to be a bare `<Input>` labelled "Proof document id" where the holder
 * pasted a vault uuid they had no way to get; it is now the upload engine
 * (CLAUDE.md rule 3, FRONTEND_GUIDE §3.13): `useUpload({ profile: "document",
 * autoStart: false })` + `<FilePicker>` + `<UploadList>`, uploading on Save.
 *
 * What the vault accepted for this box: `doc_type: "COST_PROOF"`, with the
 * form's own required Operations-file id as `dossier_id`. The dossier is
 * ALWAYS present on this path — RECEIPT demands it (4731 is analytic, and Save
 * is disabled without it), so the server's COST_PROOF widening (15 MB,
 * pdf/image/word/excel, sniffed — document_vault.controller.js, gated on
 * dossier_id) applies cleanly. There is no dossier-less path from this box.
 *
 * Semantics kept: the proof stays OPTIONAL client-side — whether an
 * undocumented receipt is refused is the tenant setting
 * `finance.regie.require_proof_for_receipt`, decided server-side in regie
 * service's retireCore. The form does not re-decide it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { behindDots } from "@/test/behind-dots";
import { choose } from "@/test/choose";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => {
  const mock = await apiClientMock();
  return {
    ...mock,
    // The multipart upload the engine performs on Save — the vault's answer
    // is the id the retirement carries.
    uploadFile: vi.fn(async (_path: string, _file: File, opts: { onProgress?: (p: number) => void } = {}) => {
      opts.onProgress?.(100);
      return { doc_id: "vault-proof-1" };
    }),
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import * as apiClient from "@/lib/api-client";
import { CashAdvance360 } from "./cash-advance-360";

const ADVANCE = {
  regie_advance_id: "r-1",
  ref: "REG-2026-0117",
  doc_number: "REG-2026-0117",
  state: "ISSUED",
  currency: "XAF",
  amount: 100000,
  open_balance: 100000,
  justified_amount: 0,
  returned_amount: 0,
  issued_on: "2026-09-01",
  days_to_window: 29,
  is_aged: false,
  next: ["RECEIPT", "CASH_RETURN", "QUERIED"],
  retirements: [],
};

const routes = (extra: Record<string, unknown> = {}) => ({
  "/regie/r-1": ADVANCE,
  "/operations": [{ dossier_id: "d-1", ref: "SLAS-OPS-2026-0117" }],
  ...extra,
});

/**
 * Pick the file.
 *
 * `OperationsFilePicker` is a combobox input with a portaled popover (13930),
 * not the `<select>` this box used to carry — the old control could only ever
 * offer the first fifty files in the tenant.
 */
async function pickOperationsFile(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("combobox", { name: /operations file/i }));
  await user.click(await screen.findByRole("option", { name: /SLAS-OPS-2026-0117/ }));
}

const pdf = (name = "port-invoice.pdf") =>
  new File([new Uint8Array(1024)], name, { type: "application/pdf" });

async function openRetire(user: ReturnType<typeof userEvent.setup>) {
  renderScreen(<CashAdvance360 id="r-1" />, { routes: routes() });
  await user.click(await screen.findByRole("button", { name: "Justify" }));
  await screen.findByText("Justify With a Receipt");
}

describe("the retirement proof box (guide §8.3)", () => {
  // The uploadFile mock is module-level (inside vi.mock), so its call history
  // would otherwise leak from one test to the next.
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("is the upload engine, not a paste-a-uuid textbox", async () => {
    const user = userEvent.setup();
    await openRetire(user);

    // The old control is gone — no field asks for an id to paste.
    expect(screen.queryByLabelText("Proof document id")).not.toBeInTheDocument();

    // The engine's control is there: a file input behind a named label, the
    // only raw file input in the form (FilePicker is one of the only two in
    // the whole client, by design).
    const picker = screen.getByLabelText("Attach the receipt or invoice");
    expect(picker).toHaveAttribute("type", "file");
    const form = screen.getByRole("dialog");
    const fileInputs = Array.from(form.querySelectorAll("input[type=file]"));
    expect(fileInputs).toHaveLength(1);
    // The hint keeps the tenant-setting semantics the server enforces.
    expect(screen.getByText(/your company's finance settings say whether it is required/i)).toBeInTheDocument();
  });

  it("picks a file, uploads it on Save, and the vault id lands on the retirement", async () => {
    const user = userEvent.setup();
    const uploadFile = apiClient.uploadFile as ReturnType<typeof vi.fn>;
    const postSpy = vi.spyOn(apiClient, "tenant");

    await openRetire(user);

    await user.type(screen.getByLabelText(/^amount/i), "40000");
    await pickOperationsFile(user);
    await user.upload(screen.getByLabelText("Attach the receipt or invoice"), pdf());

    // The file is picked, not yet uploaded — autoStart is false; Save does it.
    expect(uploadFile).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Record retirement" }));

    // The upload went out with the box's own dossier and the COST_PROOF type.
    await waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(1));
    const [uploadPath, , uploadOpts] = uploadFile.mock.calls[0];
    expect(String(uploadPath)).toContain("/tenant/documents");
    expect(uploadOpts?.fields).toMatchObject({
      doc_type: "COST_PROOF",
      dossier_id: "d-1",
      original_name: "port-invoice.pdf",
    });

    // …and the retirement carries the vault's answer, not a pasted uuid.
    await waitFor(() => {
      const call = postSpy.mock.calls.find(
        ([p, o]) => String(p).includes("/regie/r-1/retire") && (o as { method?: string })?.method === "POST",
      );
      expect(call).toBeTruthy();
      expect(call?.[1]).toMatchObject({
        body: {
          kind: "RECEIPT",
          amount: 40000,
          dossier_id: "d-1",
          proof_vault_id: "vault-proof-1",
        },
      });
    });
    postSpy.mockRestore();
  });

  it("stays optional when no file is picked — the server, not the form, decides", async () => {
    const user = userEvent.setup();
    const postSpy = vi.spyOn(apiClient, "tenant");
    const uploadFile = apiClient.uploadFile as ReturnType<typeof vi.fn>;

    await openRetire(user);

    await user.type(screen.getByLabelText(/^amount/i), "40000");
    await pickOperationsFile(user);
    await user.click(screen.getByRole("button", { name: "Record retirement" }));

    expect(uploadFile).not.toHaveBeenCalled();
    await waitFor(() => {
      const call = postSpy.mock.calls.find(
        ([p, o]) => String(p).includes("/regie/r-1/retire") && (o as { method?: string })?.method === "POST",
      );
      expect(call).toBeTruthy();
      expect(call?.[1]).toMatchObject({
        body: { kind: "RECEIPT", amount: 40000, dossier_id: "d-1" },
      });
      // No proof key at all: absent, not null — the server's policy applies.
      expect((call?.[1] as { body: Record<string, unknown> }).body.proof_vault_id).toBeUndefined();
    });
    postSpy.mockRestore();
  });

  it("offers no cash-return kind: unspent cash has its own action (15530)", async () => {
    const user = userEvent.setup();
    await openRetire(user);
    expect(screen.queryByLabelText(/^kind/i)).not.toBeInTheDocument();
  });
});

describe("returning unspent cash (TRX-41)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("asks for the cash box and posts to /return-cash with it", async () => {
    const user = userEvent.setup();
    const postSpy = vi.spyOn(apiClient, "tenant");
    renderScreen(<CashAdvance360 id="r-1" />, {
      routes: routes({
        "/treasury-accounts": [
          { treasury_account_id: "box-1", label: "Petty cash Douala", kind: "PETTY_CASH", coa_code: "571101" },
        ],
      }),
    });
    await behindDots(user, "Cash advance actions", "Return Unspent Cash");
    const save = await screen.findByRole("button", { name: "Return cash" });
    // No box, no return: the box decides the account debited.
    expect(save).toBeDisabled();
    choose(await screen.findByLabelText(/^cash box/i), "box-1");
    await user.type(screen.getByLabelText(/^amount/i), "25000");
    await user.click(save);
    await waitFor(() => {
      const call = postSpy.mock.calls.find(
        ([p, o]) => String(p).includes("/regie/r-1/return-cash") && (o as { method?: string })?.method === "POST",
      );
      expect(call?.[1]).toMatchObject({ body: { amount: 25000, treasury_account_id: "box-1" } });
    });
    postSpy.mockRestore();
  });
});

describe("a window about money opens with what is left typed in (CST-24)", () => {
  it.each([
    ["Justify", {}],
    ["Return Unspent Cash", {}],
    ["Write Off", { state: "QUERIED", next: ["WRITE_OFF"] }],
  ])("%s", async (button, over) => {
    const user = userEvent.setup();
    renderScreen(<CashAdvance360 id="r-1" />, { routes: routes({ "/regie/r-1": { ...ADVANCE, ...over, open_balance: 65000 } }) });
    if (button === "Justify") await user.click(await screen.findByRole("button", { name: button }));
    else await behindDots(user, "Cash advance actions", button);
    const amount = within(await screen.findByRole("dialog")).getByRole("textbox", { name: /^amount/i });
    expect(amount).toHaveValue("65,000");
    // A click in the box and what is typed takes its place.
    await user.type(amount, "40000");
    await user.tab();
    expect(amount).toHaveValue("40,000");
  });
});

describe("euros handed back into a cash box kept in francs (E2E-95)", () => {
  it("says what arrives in the box, and sends another amount when one is typed", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(apiClient, "tenant");
    renderScreen(<CashAdvance360 id="r-1" />, {
      routes: routes({
        "/regie/r-1": { ...ADVANCE, currency: "EUR", amount: 300, open_balance: 300 },
        "/treasury-accounts": [{ treasury_account_id: "box-1", label: "Petty cash Douala", kind: "PETTY_CASH", coa_code: "571101", currency: "XAF" }],
        "/treasury-accounts/box-1/exchange": { on: "2026-12-25", amount: 100, currency: "EUR", rate: 655.957, account_amount: 65596, account_currency: "XAF", account_rate: 1 },
      }),
    });
    await behindDots(user, "Cash advance actions", "Return Unspent Cash");
    choose(await screen.findByLabelText(/^cash box/i), "box-1");
    await user.type(screen.getByRole("textbox", { name: /^amount \(EUR\)/i }), "100");
    const arrives = await screen.findByRole("textbox", { name: /amount that arrives \(XAF\)/i });
    await waitFor(() => expect(arrives).toHaveValue("65,596"));
    await user.clear(arrives);
    await user.type(arrives, "65000");
    await user.click(screen.getByRole("button", { name: "Return cash" }));
    await waitFor(() => {
      const call = spy.mock.calls.find(([p, o]) => String(p).includes("/regie/r-1/return-cash") && (o as { method?: string })?.method === "POST");
      expect(call?.[1]).toMatchObject({ body: { amount: 100, account_amount: 65000, treasury_account_id: "box-1" } });
    });
    spy.mockRestore();
  });

  // 65,000 francs typed for one box went in as 65,000 dollars of the next.
  it("forgets the amount typed for one box when another is chosen", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(apiClient, "tenant");
    const box = (treasury_account_id: string, label: string, currency: string) => ({ treasury_account_id, label, kind: "PETTY_CASH", coa_code: "571101", currency });
    const worth = (account_amount: number, account_currency: string, account_rate: number) => ({ on: "2026-12-25", amount: 100, currency: "EUR", rate: 655.957, account_amount, account_currency, account_rate });
    renderScreen(<CashAdvance360 id="r-1" />, {
      routes: routes({
        "/regie/r-1": { ...ADVANCE, currency: "EUR", amount: 300, open_balance: 300 },
        "/treasury-accounts": [box("box-1", "Petty cash Douala", "XAF"), box("box-2", "Dollar box", "USD")],
        "/treasury-accounts/box-1/exchange": worth(65596, "XAF", 1),
        "/treasury-accounts/box-2/exchange": worth(107.5, "USD", 610),
      }),
    });
    await behindDots(user, "Cash advance actions", "Return Unspent Cash");
    choose(await screen.findByLabelText(/^cash box/i), "box-1");
    await user.type(screen.getByRole("textbox", { name: /^amount \(EUR\)/i }), "100");
    const francs = await screen.findByRole("textbox", { name: /amount that arrives \(XAF\)/i });
    await waitFor(() => expect(francs).toHaveValue("65,596"));
    await user.clear(francs);
    await user.type(francs, "65000");

    choose(screen.getByLabelText(/^cash box/i), "box-2");
    const dollars = await screen.findByRole("textbox", { name: /amount that arrives \(USD\)/i });
    await waitFor(() => expect(dollars).toHaveValue("107.5"));
    await user.click(screen.getByRole("button", { name: "Return cash" }));
    await waitFor(() => {
      const call = spy.mock.calls.find(([p, o]) => String(p).includes("/regie/r-1/return-cash") && (o as { method?: string })?.method === "POST");
      const body = (call?.[1] as { body: Record<string, unknown> }).body;
      expect(body).toMatchObject({ amount: 100, treasury_account_id: "box-2" });
      expect(body.account_amount).toBeUndefined(); // the server works it out
    });
    spy.mockRestore();
  });
});

describe("checking what a holder declared (15570)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const claim = {
    regie_claim_id: "c-1",
    regie_advance_id: "r-1",
    kind: "RECEIPT",
    amount: 20000,
    dossier_id: "d-1",
    proof_vault_id: "vault-1",
    status: "PENDING",
    submitted_by: "u-holder",
    submitted_by_name: "Awa Holder",
    submitted_at: "2026-12-10T09:00:00Z",
  };

  it("offers Finance Confirm and Send Back, and sends back with the reason", async () => {
    const user = userEvent.setup();
    const spy = vi.spyOn(apiClient, "tenant");
    renderScreen(<CashAdvance360 id="r-1" />, {
      routes: routes({ "/regie/r-1": { ...ADVANCE, claims: [claim] } }),
    });
    expect(await screen.findByText("Waiting for Finance")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Confirm" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Receipt" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Send Back" }));
    await user.type(await screen.findByLabelText(/^reason/i), "Wrong file");
    const dialogs = await screen.findAllByRole("dialog");
    const ask = dialogs[dialogs.length - 1];
    const buttons = Array.from(ask.querySelectorAll("button")).filter((b) => b.textContent === "Send Back");
    await user.click(buttons[buttons.length - 1]);
    await waitFor(() => {
      const call = spy.mock.calls.find(
        ([p, o]) => String(p) === "/regie/claims/c-1/return" && (o as { method?: string })?.method === "POST",
      );
      expect(call?.[1]).toMatchObject({ body: { reason: "Wrong file" } });
    });
    spy.mockRestore();
  });

  it("offers nothing to decide once a declaration is confirmed", async () => {
    renderScreen(<CashAdvance360 id="r-1" />, {
      routes: routes({ "/regie/r-1": { ...ADVANCE, claims: [{ ...claim, status: "CONFIRMED" }] } }),
    });
    expect(await screen.findByText("Confirmed")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send Back" })).not.toBeInTheDocument();
  });
});
