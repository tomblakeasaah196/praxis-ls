/**
 * `/workspace/tasks/new`: the "make a task from this email" page.
 *
 * Audit item 29: the page wrapped the task dialog in a shell that printed its
 * own "New Task" heading and a sentence under it, so the reader saw the title
 * twice and a paragraph on top. Now the dialog is the page's only title, and
 * where the details came from sits behind the dialog's ⓘ.
 */
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { TaskNewPage } from "@/features/comms/inbox/work/convert-pages";

const ROUTES = { "/workspace/context": { timeZone: "Africa/Douala" } };

describe("/workspace/tasks/new (item 29)", () => {
  it("titles the page once, with the dialog's own title", async () => {
    renderScreen(<TaskNewPage />, { path: "/workspace/tasks/new", routes: ROUTES });
    expect(await screen.findByRole("dialog", { name: "New Task" })).toBeInTheDocument();
    expect(screen.getAllByText("New Task")).toHaveLength(1);
  });

  it("seeds the title from the email and prints no sentence about it", async () => {
    renderScreen(<TaskNewPage />, {
      path: "/workspace/tasks/new?from_mail=1&mail_thread=th-1&subject=Clear%20the%20shipment",
      routes: ROUTES,
    });
    await screen.findByRole("dialog", { name: "New Task" });
    expect(await screen.findByDisplayValue("Clear the shipment")).toBeInTheDocument();
    // The provenance is behind the ⓘ: one copy, in its hidden text, and not
    // printed as a paragraph above the form.
    const sentence = /Creating from an email/;
    const printed = screen
      .queryAllByText(sentence)
      .filter((el) => !el.closest(".sr-only") && el.getAttribute("role") !== "tooltip");
    expect(printed).toHaveLength(0);
  });
});
