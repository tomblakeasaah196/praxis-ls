/**
 * Client Queries (meeting of 26/12/2026): a question a client asked about a stage
 * from the portal is in the list with the stage's name, opens that stage's messages,
 * and is answered there, also when the stage was taken off the file since.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderScreen } from "@/test/screen-harness";

const calls = vi.hoisted(() => [] as { path: string; method?: string; body?: unknown }[]);
vi.mock("@/lib/api-client", async () => {
  const { apiClientMock } = await import("@/test/screen-harness");
  const base = await apiClientMock();
  return {
    ...base,
    tenant: (path: string, opts?: { method?: string; body?: unknown }) => {
      calls.push({ path, method: opts?.method, body: opts?.body });
      return opts?.method === "POST" ? Promise.resolve({}) : base.tenant(path);
    },
  };
});

import { QTickets } from "./q-tickets";

const ASKED = {
  q_ticket_id: null, message_id: "m1", dossier_id: "d1", dossier_ref: "PRX-1", milestone_instance_id: "s1",
  milestone_label: "Mainlevée", milestone_label_en: "Customs release", milestone_code: "CUSTOMS", stage_off: true,
  subject: "When is customs done?", status: "OPEN", raised_by: "buyer@example.test", created_at: "2026-12-26T10:00:00Z",
};
const MESSAGE = {
  message_id: "m1", direction: "CLIENT", body: "When is customs done?", created_at: ASKED.created_at,
  author: { name: "Ada Buyer", email: "buyer@example.test" }, seen: false, milestone: null, location: null, attachments: [],
};
const routes = {
  "/q-tickets/stages/d1/s1": { ...ASKED, messages: [MESSAGE], answered_elsewhere: false },
  "/q-tickets": [ASKED],
};

beforeEach(() => {
  calls.length = 0;
});

describe("a client's question on a stage", () => {
  it("is listed with its stage, opened, read and answered", async () => {
    const user = userEvent.setup();
    renderScreen(<QTickets dossierId="d1" />, { routes });
    const row = await screen.findByRole("button", { name: /When is customs done\?/ });
    expect(row).toHaveTextContent("Customs release");
    expect(row).toHaveTextContent("Waiting on Us");

    await user.click(row);
    expect(await screen.findByText("Ada Buyer")).toBeInTheDocument();
    expect(screen.getByText(/This stage was taken off the file/)).toBeInTheDocument();
    expect(calls.some((c) => c.path === "/q-tickets/stages/d1/s1/read" && c.method === "POST")).toBe(true);

    await user.type(screen.getByRole("textbox", { name: /Reply/ }), "Tomorrow morning.");
    await user.click(screen.getByRole("button", { name: "Send Reply" }));
    expect(calls.find((c) => c.path === "/q-tickets/stages/d1/s1/replies")?.body).toEqual({ body: "Tomorrow morning." });
  });
});
