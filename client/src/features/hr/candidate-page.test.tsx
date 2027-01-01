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
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { choose } from "@/test/choose";

import { apiClientMock, authContextMock, renderScreen } from "@/test/screen-harness";

vi.mock("@/lib/api-client", async () => apiClientMock());
/* Mail (MOD-72) is a right of its own: the recruiter has it unless a test says no. */
const grants = vi.hoisted(() => ({ mail: true }));
vi.mock("@/lib/route-access", async () => {
  const actual = await vi.importActual<typeof import("@/lib/route-access")>("@/lib/route-access");
  return {
    ...actual,
    useCan: (module: string) => {
      const can = actual.useCan(module);
      return (action: Parameters<typeof can>[0]) => (module === "MOD-72" ? grants.mail : can(action));
    },
  };
});
vi.mock("@/app/auth/auth-context", async () => authContextMock());
/* The interview write is recorded; every other call is the real one, served by
   the fixtures. */
vi.mock("@/lib/candidate-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/candidate-api")>()),
  updateInterview: vi.fn(async () => ({})),
}));
/* Scoring is recorded (REC-01); everything else in hr-api is the real one. */
vi.mock("@/lib/hr-api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/hr-api")>()),
  scoreApplicant: vi.fn(async () => ({ ai_score: 77 })),
}));
/* The mail composer is its own suite; this probe stands in for it and sends. */
vi.mock("./candidate/use-composer", async () => {
  const React = await import("react");
  return {
    useComposer: (_id: string, onSent?: () => void) => {
      const [email, setEmail] = React.useState<{ subject: string; copiesHint?: string } | null>(null);
      return {
        open: (e: { subject: string }, more?: { copiesHint?: string }) => setEmail({ ...e, ...more }),
        element: email ? (
          <>
            <button type="button" onClick={() => { onSent?.(); setEmail(null); }}>
              {`Probe Send: ${email.subject}`}
            </button>
            {email.copiesHint}
          </>
        ) : null,
      };
    },
  };
});

import { CandidatePage } from "./candidate-page";
import type { Candidate } from "@/lib/candidate-api";
import * as candidateApi from "@/lib/candidate-api";
import * as hrApi from "@/lib/hr-api";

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

const open = (candidate: Candidate, extra: Record<string, unknown> = {}) =>
  renderScreen(<CandidatePage />, {
    path: `/hr/candidates/${ID}`,
    pattern: "/hr/candidates/:applicantId",
    routes: { ...routes(candidate), ...extra },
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

  /* REC-01 (review of 16/12/2026): Score with AI sat at the bottom of a long
     assessment, and was missing for open applications. It is in the header
     now, beside Email and Schedule Interview, one click away. */
  describe("Score with AI in the header", () => {
    beforeEach(() => vi.mocked(hrApi.scoreApplicant).mockClear());

    it("scores a candidate against their own role in one click", async () => {
      const user = userEvent.setup();
      open(base);
      await user.click(await screen.findByRole("button", { name: "Score with AI" }));
      expect(hrApi.scoreApplicant).toHaveBeenCalledWith("v1", ID);
      expect(await screen.findByText("Scored: 77% match.")).toBeInTheDocument();
    });

    it("asks an open application which role, then scores against it", async () => {
      const user = userEvent.setup();
      open(
        { ...base, vacancy_id: null, status: "TALENT_POOL", vacancy_title: null },
        {
          "/vacancies": [
            { vacancy_id: "v-closed", title: "Clerk", status: "CLOSED" },
            { vacancy_id: "v-open", title: "Customs Declarant", status: "OPEN" },
          ],
        },
      );
      await user.click(await screen.findByRole("button", { name: "Score with AI" }));
      const dialog = await screen.findByRole("dialog", { name: "Score Against a Role" });
      const role = await screen.findByLabelText("Role");
      // Only open roles are offered.
      expect(role).toHaveTextContent("Customs Declarant");
      expect(role).not.toHaveTextContent("Clerk");
      await user.click(within(dialog).getByRole("button", { name: "Score with AI" }));
      expect(hrApi.scoreApplicant).toHaveBeenCalledWith("v-open", ID);
    });

    it("is not offered to a colleague a note mentioned", async () => {
      open({ ...base, access: "grant", granted_until: "2026-12-15T00:00:00Z" });
      expect(await screen.findByText("Shared with you")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Score with AI" })).not.toBeInTheDocument();
    });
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

  /* B-10: an Interview Invitation opened from Email (no interview named) is
     filled by the server from the next booked interview, and sending it marks
     THAT interview "Invite Sent". Any other template marks nothing. */
  /* Seen while filming, 23/12/2026: the header and the Mail tab asked for the
     right to send mail, the interview card did not, so its button opened a
     window whose last step was refused. */
  describe("Email Invite on a booked interview", () => {
    const BOOKED = {
      candidate_interview_id: "i-next", applicant_id: ID, title: "Interview", status: "SCHEDULED", format: "VIDEO",
      starts_at: "2099-01-05T09:00:00Z", ends_at: "2099-01-05T09:45:00Z", meeting_url: null, location: null,
      panel_user_ids: [], panel_names: [], invite_sent: false, feedback: [],
    };
    const openInterviews = async () => {
      const user = userEvent.setup();
      open(base, { [`/candidates/${ID}/interviews`]: [BOOKED] });
      await user.click(await screen.findByRole("button", { name: /^Interviews/ }));
      await screen.findByRole("button", { name: "Reschedule" });
    };
    afterEach(() => {
      grants.mail = true;
    });

    it("is offered to somebody who can send mail", async () => {
      await openInterviews();
      expect(screen.getByRole("button", { name: "Email Invite" })).toBeInTheDocument();
    });

    it("is not drawn for somebody who cannot, and the rest of the card stays", async () => {
      grants.mail = false;
      await openInterviews();
      expect(screen.queryByRole("button", { name: "Email Invite" })).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Cancel Interview" })).toBeInTheDocument();
    });
  });

  /* The link exists only in the answer to the request. Somebody with no right to
     send mail was told to ask a colleague for it, and no colleague could read it. */
  describe("Request Documents", () => {
    const LINK = "https://jobs.example/careers/documents/one-time";
    const ask = async (candidate: Candidate = base) => {
      const user = userEvent.setup();
      open(candidate, {
        [`/candidates/${ID}/document-requests`]: {
          request: { upload_url: LINK },
          email: { to: candidate.email, subject: "Documents", body_html: "<p>x</p>", language: "en", interview_id: null },
        },
      });
      await user.click(await screen.findByRole("button", { name: /^Documents/ }));
      await user.click(await screen.findByRole("button", { name: "Request Documents" }));
      await user.click(within(await screen.findByRole("dialog")).getByRole("checkbox", { name: "Updated CV" }));
      return user;
    };
    afterEach(() => {
      grants.mail = true;
    });

    it("opens the email for somebody who can send mail", async () => {
      const user = await ask();
      await user.click(screen.getByRole("button", { name: "Continue to Email" }));
      expect(await screen.findByRole("button", { name: "Probe Send: Documents" })).toBeInTheDocument();
      // Whoever is added in Cc opens the candidate's own link (MAI-43).
      expect(screen.getByText("People in copy open the same link and can send papers too.")).toBeInTheDocument();
      expect(screen.queryByText("Link Ready")).not.toBeInTheDocument();
    });

    it("hands the link over to somebody who cannot, even with no email address on file", async () => {
      grants.mail = false;
      const user = await ask({ ...base, email: null });
      expect(screen.queryByRole("button", { name: "Continue to Email" })).not.toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Create Link" }));
      expect(await screen.findByRole("textbox", { name: "Link to Send by Chat" })).toHaveValue(LINK);
      expect(screen.getByRole("button", { name: "Copy" })).toBeInTheDocument();
    });
  });

  describe("emailing from the page", () => {
    const TEMPLATES = {
      fields: [],
      templates: [
        { key: "blank", label: { en: "Blank Email", fr: "Message vide" } },
        { key: "interview_invite", label: { en: "Interview Invitation", fr: "Invitation à un entretien" } },
      ],
    };
    const filled = (interviewId: string | null, subject: string) => ({
      to: base.email, subject, body_html: "<p>Dear Marie,</p>", language: "en", interview_id: interviewId,
    });
    beforeEach(() => vi.mocked(candidateApi.updateInterview).mockClear());

    it("marks the booked interview the invitation was filled from", async () => {
      const user = userEvent.setup();
      open(base, {
        "/candidates/templates": TEMPLATES,
        [`/candidates/${ID}/email`]: filled("i-next", "Interview for Customs Officer"),
      });
      await user.click(await screen.findByRole("button", { name: /^Email$/ }));
      choose(await screen.findByLabelText("Start From"), "interview_invite");
      await user.click(screen.getByRole("button", { name: "Open Composer" }));
      expect(screen.queryByText(/People in copy open the same link/)).toBeNull();
      await user.click(await screen.findByRole("button", { name: "Probe Send: Interview for Customs Officer" }));
      expect(candidateApi.updateInterview).toHaveBeenCalledWith(ID, "i-next", { invite_sent: true });
    });

    it("marks nothing for a template that is not an invitation", async () => {
      const user = userEvent.setup();
      open(base, {
        "/candidates/templates": TEMPLATES,
        [`/candidates/${ID}/email`]: filled(null, "Your application for Customs Officer"),
      });
      await user.click(await screen.findByRole("button", { name: /^Email$/ }));
      await user.click(await screen.findByRole("button", { name: "Open Composer" }));
      await user.click(await screen.findByRole("button", { name: "Probe Send: Your application for Customs Officer" }));
      expect(candidateApi.updateInterview).not.toHaveBeenCalled();
    });
  });
});
