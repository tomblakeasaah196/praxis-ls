/**
 * The candidate page (owner request, 1 Dec 2026).
 *
 * WHAT THESE PIN
 *
 *   - A recruiter gets the working controls: the stage, Email, Schedule
 *     Interview, and the CV beside the profile.
 *   - A colleague who arrived through an @mention (a fourteen-day view) is
 *     told so and is offered NO write control: the server would refuse them,
 *     and a button that always fails is worse than none.
 *   - A Word CV is shown in a SANDBOXED frame. The HTML is sanitised on the
 *     server; the empty sandbox is the second wall, and dropping it would put a
 *     stranger's document into the app's own origin.
 *   - The KPI band never adds the AI's number to the interviewers' stars.
 */
import { describe, it, expect, vi } from "vitest";
import { screen } from "@testing-library/react";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
vi.mock("@/app/auth/auth-context", async () => authContextMock());

import { CandidatePage } from "./candidate-page";
import type { Candidate } from "@/lib/candidate-api";

const ID = "c1";
const base: Candidate = {
  applicant_id: ID,
  vacancy_id: "v1",
  full_name: "Marie Nguema",
  email: "marie@example.cm",
  phone: "+237 6 00 00 00 00",
  status: "SHORTLISTED",
  vacancy_title: "Customs Officer",
  applied_at: "2026-11-20",
  ai_score: 82,
  ai_provisional: false,
  rating: 4,
  cv_vault_id: null,
  other_applications: 1,
  other_applications_list: [
    { applicant_id: "c0", vacancy_id: "v0", status: "REJECTED", vacancy_title: "Clerk", applied_at: "2026-01-10" },
  ],
  document_count: 0,
  note_count: 0,
  access: "module",
};

function routes(candidate: Candidate) {
  return {
    [`/candidates/${ID}`]: candidate,
    [`/candidates/${ID}/interviews`]: [],
    [`/candidates/${ID}/notes`]: [],
    [`/candidates/${ID}/followups`]: [],
    [`/candidates/${ID}/timeline`]: [],
    [`/candidates/${ID}/access`]: [],
    [`/candidates/${ID}/documents`]: { documents: [], requests: [] },
    [`/candidates/${ID}/cv/preview`]: { kind: "html", content_type: "docx", html: "<h1>Marie's CV</h1>" },
    "/candidates/people": [],
  };
}

const open = (candidate: Candidate) =>
  renderScreen(<CandidatePage />, {
    path: `/hr/candidates/${ID}`,
    pattern: "/hr/candidates/:applicantId",
    routes: routes(candidate),
  });

describe("CandidatePage", () => {
  it("gives a recruiter the stage, email and scheduling controls", async () => {
    open(base);
    expect(await screen.findByRole("heading", { level: 1, name: "Marie Nguema" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Stage" })).toHaveValue("SHORTLISTED");
    expect(screen.getAllByRole("button", { name: /Schedule Interview/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: /^Email$/ })).toBeInTheDocument();
    // Other applications by the same person are linked from the page.
    expect(screen.getByText("Clerk")).toBeInTheDocument();
  });

  it("keeps the AI match and the interviewers' rating as separate figures", async () => {
    open(base);
    await screen.findByRole("heading", { level: 1, name: "Marie Nguema" });
    expect(screen.getByText("82%")).toBeInTheDocument();
    expect(screen.getByText("4.0/5")).toBeInTheDocument();
  });

  it("reads only, for a colleague a note mentioned", async () => {
    open({ ...base, access: "grant", granted_until: "2026-12-15T00:00:00Z" });
    expect(await screen.findByText("Shared with you")).toBeInTheDocument();
    expect(screen.getByText(/You can view it until 15 Dec 2026/)).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Stage" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Schedule Interview/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Email$/ })).not.toBeInTheDocument();
  });

  it("shows a Word CV in a sandboxed frame", async () => {
    open({ ...base, cv_vault_id: "vault-1" });
    const frame = await screen.findByTitle("Marie Nguema's CV");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("sandbox")).toBe("");
    expect(frame.getAttribute("srcdoc")).toContain("Marie's CV");
  });

  it("says plainly when there is no CV", async () => {
    open(base);
    expect(await screen.findByText("No CV on this application")).toBeInTheDocument();
  });
});
