/** The Certified Copy window: what is ticked is what is asked for, and each copy issued says where it stands. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "jest-axe";
import { renderScreen } from "@/test/screen-harness";
import type { CertifiedCopy, Message } from "@/lib/mail-api";

const { listed, issue, retry, withdraw, download } = vi.hoisted(() => ({
  listed: { current: [] as unknown[] }, issue: vi.fn(), retry: vi.fn(), withdraw: vi.fn(), download: vi.fn(),
}));
vi.mock("@/lib/api-client", async () => (await import("@/test/screen-harness")).apiClientMock());
vi.mock("@/lib/mail-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/mail-api")>()),
  listCertifiedCopies: async () => listed.current,
  issueCertifiedCopy: issue,
  retryCertifiedCopy: retry,
  withdrawCertifiedCopy: withdraw,
  downloadCertifiedCopy: download,
}));

const { granted } = vi.hoisted(() => ({ granted: new Set<string>() }));
vi.mock("@/lib/route-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/route-access")>()),
  useCan: () => (action: string) => granted.has(action),
}));

import { CertifiedCopyDialog } from "./certified-copy";

const message = (n: number, from: string): Message => ({
  email_message_id: `m${n}`, email_thread_id: "t1", email_connection_id: "c1", direction: "IN", folder: "INBOX",
  from_address: `${from.toLowerCase()}@client.cm`, from_name: from, to_address: [], cc_address: [], subject: "Customs duties",
  body_preview: `Words of ${from}`, has_attachment: false, received_at: `2026-11-0${n}T08:00:00Z`, is_read: true, is_starred: false,
});
const messages = [message(1, "Paul"), message(2, "Marie"), message(3, "Jean")];
const copy = (over: Partial<CertifiedCopy> = {}): CertifiedCopy => ({
  email_certified_copy_id: "k1", code: "HJ4M-7KN7-QYD1", status: "READY", failure: null, can_retry: false, language: "en", emails: 2, emails_done: 2, emails_total: 3, page_count: 2,
  document_vault_id: "d1", issued_by_name: "Nadege Mbarga", issued_at: "2026-12-24T22:22:00Z", withdrawn_at: null, withdrawn_reason: null, ...over,
});
const open = (props: Partial<React.ComponentProps<typeof CertifiedCopyDialog>> = {}) =>
  renderScreen(<CertifiedCopyDialog threadId="t1" messages={messages} onClose={vi.fn()} onSend={vi.fn()} {...props} />);

beforeEach(() => {
  listed.current = [];
  granted.clear();
  granted.add("export").add("create");
  for (const f of [issue, retry, withdraw, download]) f.mockReset().mockResolvedValue({});
});

describe("CertifiedCopyDialog", () => {
  it("starts with the whole conversation, says what is left out, and asks for exactly what is ticked", async () => {
    const user = userEvent.setup();
    open();
    expect(screen.getByText("Emails chosen: 3 of 3")).toBeInTheDocument();
    expect(screen.queryByText(/left out/)).toBeNull();
    await user.click(screen.getByRole("checkbox", { name: /Marie/ }));
    expect(screen.getByText("The copy will say that 1 email was left out.")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Français" }));
    await user.click(screen.getByRole("button", { name: "Issue Copy" }));
    expect(issue).toHaveBeenCalledTimes(1);
    const [thread, body] = issue.mock.calls[0];
    expect(thread).toBe("t1");
    expect([...body.message_ids].sort()).toEqual(["m1", "m3"]);
    expect(body.language).toBe("fr");
  });

  it("opened from one email holds that one, and nothing can be issued with none", async () => {
    const user = userEvent.setup();
    open({ startWith: "m2" });
    expect(screen.getByRole("checkbox", { name: /Marie/ })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Paul/ })).not.toBeChecked();
    await user.click(screen.getByRole("checkbox", { name: /Marie/ }));
    expect(screen.getByRole("button", { name: "Issue Copy" })).toBeDisabled();
  });

  it("says how many emails of a copy are done, then that the PDF is being made, and waits for it", async () => {
    listed.current = [copy({ status: "PREPARING", document_vault_id: null, emails: 10, emails_done: 4 })];
    const { unmount } = open();
    const words = "Checking the emails: 4 of 10";
    expect(await screen.findByText(words)).toBeInTheDocument();
    const bar = screen.getByRole("progressbar", { name: "Copy HJ4M-7KN7-QYD1" });
    expect(bar).toHaveAttribute("aria-valuenow", "4");
    expect(bar).toHaveAttribute("aria-valuetext", words);
    expect(screen.queryByRole("button", { name: "Download" })).toBeNull();
    expect(screen.getByRole("button", { name: "Issue Copy" })).toBeDisabled();
    unmount();

    // Every email is done and the copy is not: the bar is not full.
    listed.current = [copy({ status: "PREPARING", document_vault_id: null, emails: 10, emails_done: 10 })];
    open();
    expect(await screen.findByText("Making the PDF…")).toBeInTheDocument();
    const last = screen.getByRole("progressbar");
    expect(Number(last.getAttribute("aria-valuenow"))).toBeLessThan(Number(last.getAttribute("aria-valuemax")));
  });

  it("says why a copy could not be prepared, and tries the same one again", async () => {
    const user = userEvent.setup();
    const failure = "This copy could not be prepared. Try again in a few minutes.";
    listed.current = [copy({ status: "FAILED", failure, can_retry: true, document_vault_id: null })];
    const { container } = open();
    expect(await screen.findByText(failure)).toBeInTheDocument();
    expect(await axe(container.ownerDocument.body, { rules: { region: { enabled: false } } })).toHaveNoViolations();
    retry.mockImplementation(async () => { listed.current = [copy({ status: "PREPARING", emails: 10, emails_done: 0, document_vault_id: null })]; });
    await user.click(screen.getByRole("button", { name: "Try Again" }));
    expect(retry).toHaveBeenCalledWith("t1", "k1");
    expect(issue).not.toHaveBeenCalled();
    expect(await screen.findByText("Checking the emails: 0 of 10")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
  });

  it("does not offer to try again what would end the same way", async () => {
    listed.current = [copy({ status: "FAILED", failure: "These emails are too long to print as one copy. Choose fewer of them and try again.", document_vault_id: null })];
    open();
    expect(await screen.findByText(/Choose fewer of them/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Try Again" })).toBeNull();
  });

  it("offers Send by Email only to someone who may write", async () => {
    granted.delete("create");
    listed.current = [copy()];
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Copy actions" }));
    expect(await screen.findByRole("menuitem", { name: "Withdraw" })).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Send by Email" })).toBeNull();
  });

  it("downloads, sends and withdraws a copy; one withdrawn is still kept, and no longer sent", async () => {
    const user = userEvent.setup();
    listed.current = [copy()];
    const onSend = vi.fn();
    const { container } = open({ onSend });
    await user.click(await screen.findByRole("button", { name: "Download" }));
    expect(download).toHaveBeenCalledWith("t1", expect.objectContaining({ code: "HJ4M-7KN7-QYD1" }));
    await user.click(screen.getByRole("button", { name: "Copy actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Send by Email" }));
    expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ document_vault_id: "d1" }));

    await user.click(screen.getByRole("button", { name: "Copy actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Withdraw" }));
    const ask = (await screen.findAllByRole("dialog")).at(-1) as HTMLElement;
    expect(within(ask).getByText(/not why\. This cannot be undone/)).toBeInTheDocument();
    await user.type(within(ask).getByRole("textbox"), "Wrong client");
    listed.current = [copy({ withdrawn_at: "2026-12-24T23:00:00Z", withdrawn_reason: "Wrong client" })];
    await user.click(within(ask).getByRole("button", { name: "Withdraw" }));
    await waitFor(() => expect(withdraw).toHaveBeenCalledWith("t1", "k1", "Wrong client"));
    expect(await screen.findByText("Withdrawn")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Download" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy actions" })).toBeNull();
    expect(await axe(container.ownerDocument.body, { rules: { region: { enabled: false } } })).toHaveNoViolations();
  });
});
